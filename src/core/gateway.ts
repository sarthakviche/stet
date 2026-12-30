import { Journal } from "./journal.ts";
import { checkArgs, eur, moneyIn, moneyInWords, RuleError, TOOLS, type Args } from "./tools.ts";
import type { ActionEntry, AgentName, Change, Draft, Fact, Json, Row } from "./types.ts";
import { World } from "./world.ts";

export interface Setting {
  scenario: string;
  seed: Record<string, Row[]>;
  documents: Record<string, { from: string; subject: string; body: string }>;
  /** Which tools each agent may use. An agent that is not listed may use none. */
  rights: Record<string, readonly string[]>;
}

export interface Options {
  mode?: "rules" | "model" | "outside";
  /** Test switch: let actions through without reasons, to measure what the citation rule is worth. */
  lax?: boolean;
}

/** An action or fact the gateway would not accept. The message is written for the agent. */
export class Refusal extends Error {}

const key = (value: unknown): string => JSON.stringify(value, (_, v) =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);

/**
 * The one door between agents and the business. Agents have no other way to change anything:
 * every value they learn comes back as a numbered fact, and every change must name the facts behind it.
 */
export class Gateway {
  readonly journal: Journal;
  readonly world: World;
  readonly setting: Setting;
  options: Options;
  /** Actions matched during a redo, so one standing action never answers for two. */
  readonly confirmed = new Set<string>();
  #redoing = false;

  constructor(setting: Setting, options: Options = {}, journal = new Journal()) {
    this.setting = setting;
    this.options = options;
    this.journal = journal;
    this.world = World.replay(setting.seed, journal.entries);
    if (!journal.entries.length) {
      this.log({ type: "start", ctx: "stet", agent: "Stet", scenario: setting.scenario, mode: options.mode ?? "rules", at: new Date().toISOString() });
    }
  }

  fork(): Gateway {
    return new Gateway(this.setting, this.options, this.journal.fork());
  }

  log(draft: Draft) {
    return this.journal.append(draft);
  }

  /** Change the database and write it down as one step. If it cannot be written down, it did not happen. */
  commit(changes: Change[], draft: Draft): void {
    const length = this.journal.entries.length;
    this.world.apply(changes);
    try {
      this.log(draft);
    } catch (error) {
      const back = this.world.inverse(changes);
      if (this.journal.entries.length === length && "changes" in back) this.world.apply(back.changes);
      throw error;
    }
  }

  beginRedo(): void {
    this.#redoing = true;
    this.confirmed.clear();
  }

  // ---- what is still true -------------------------------------------------

  /** Facts that were retracted, and everything worked out from them. */
  tainted(): Set<string> {
    const roots = this.journal.entries.flatMap((e) => (e.type === "retract" ? [e.fact, ...e.also] : []));
    return this.descendants(roots);
  }

  descendants(roots: Iterable<string>): Set<string> {
    const out = new Set(roots);
    // A fact can only be worked out from earlier facts, so one pass in order is enough.
    for (const fact of this.journal.facts.values()) if (fact.parents.some((p) => out.has(p))) out.add(fact.id);
    return out;
  }

  actions(): ActionEntry[] {
    return this.journal.entries.filter((e) => e.type === "action");
  }

  /** The facts behind an action, as last confirmed. */
  reasons(action: ActionEntry): string[] {
    const latest = this.journal.entries.findLast((e) => e.type === "reaffirm" && e.action === action.id);
    return latest?.type === "reaffirm" ? latest.because : action.because;
  }

  /** Actions still in effect, leaving out those waiting for a person. */
  standing(): ActionEntry[] {
    const gone = new Set(this.journal.entries.flatMap((e) => (e.type === "reverse" || e.type === "person" ? [e.action] : [])));
    return this.actions().filter((a) => !gone.has(a.id));
  }

  /** What a piece of work has been shown: facts it recorded, read or worked out, and facts handed to it. */
  seen(ctx: string, before = Infinity): Set<string> {
    const out = new Set<string>();
    for (const e of this.journal.entries) {
      if (e.seq >= before) break;
      if (e.type === "fact" && e.ctx === ctx) out.add(e.fact.id);
      if (e.type === "handoff" && e.to === ctx) e.facts.forEach((f) => out.add(f));
    }
    return out;
  }

  /** The facts a piece of work was handed and can still trust: the newest version of each, in the order they first came up. */
  inbox(ctx: string): Fact[] {
    const bad = this.tainted();
    const latest = new Map<string, Fact | undefined>();
    for (const e of this.journal.entries) {
      if (e.type !== "handoff" || e.to !== ctx) continue;
      for (const id of e.facts) {
        const fact = this.journal.facts.get(id);
        if (fact) latest.set(fact.key, bad.has(id) ? latest.get(fact.key) : fact);
      }
    }
    return [...latest.values()].filter((f) => f !== undefined);
  }

  // ---- learning things ----------------------------------------------------

  #newFact(ctx: string, agent: AgentName, fact: Omit<Fact, "id">): Fact {
    if (this.#redoing) {
      const bad = this.tainted();
      const known = [...this.seen(ctx)].map((id) => this.journal.facts.get(id)!)
        .find((f) => !bad.has(f.id) && f.key === fact.key && key(f.value) === key(fact.value) && key(f.parents) === key(fact.parents));
      if (known) return known;
    }
    const full: Fact = { id: `f${this.journal.facts.size + 1}`, ...fact };
    this.log({ type: "fact", ctx, agent, fact: full });
    return full;
  }

  /** Lift a value out of a document. The quoted words must really be in it. */
  record(ctx: string, agent: AgentName, input: { key: string; label: string; value: Json; document: string; quote: string }): Fact {
    const doc = this.setting.documents[input.document];
    if (!doc) throw new Refusal(`There is no document "${input.document}".`);
    const flat = (s: string) => s.replace(/\s+/g, " ").trim();
    if (!flat(input.quote) || !flat(`${doc.subject}\n${doc.body}`).includes(flat(input.quote))) {
      throw new Refusal("The quote is not in the document. Copy the exact words.");
    }
    return this.#newFact(ctx, agent, {
      key: `${input.document}/${input.key}`, label: input.label, value: input.value,
      kind: "source", parents: [], document: input.document, quote: flat(input.quote),
    });
  }

  /** Read one value from the database. The fact inherits the reasons of whoever last wrote it. */
  read(ctx: string, agent: AgentName, table: string, id: string, column: string, label: string): Fact {
    const row = this.world.row(table, id);
    if (!row || !(column in row)) throw new Refusal(`There is no ${column} for ${id}.`);
    const writers = this.#writers(table, id, column);
    return this.#newFact(ctx, agent, {
      key: `${table}/${id}.${column}`, label, value: row[column]!, kind: "read",
      parents: [...new Set(writers.flatMap((a) => this.reasons(a)))], via: writers.map((a) => a.id),
    });
  }

  /** Whoever last set this value, and everyone who has added to it since. */
  #writers(table: string, id: string, column: string): ActionEntry[] {
    let writers: ActionEntry[] = [];
    const touches = (c: Change) => c.table === table && c.key === id && (c.op === "insert" || (c.op !== "delete" && c.column === column));
    for (const action of this.standing()) {
      for (const change of action.changes.filter(touches)) {
        if (change.op !== "add") writers = [];
        writers.push(action);
      }
    }
    return writers;
  }

  derive(ctx: string, agent: AgentName, input: { key: string; label: string; value: Json; because: string[] }): Fact {
    this.#checkReasons(ctx, input.because);
    return this.#newFact(ctx, agent, { key: input.key, label: input.label, value: input.value, kind: "derived", parents: [...new Set(input.because)] });
  }

  handoff(ctx: string, agent: AgentName, to: string, facts: Fact[]): void {
    const ids = facts.map((f) => f.id);
    const already = this.journal.entries.some((e) => e.type === "handoff" && e.ctx === ctx && e.to === to && key(e.facts) === key(ids));
    if (!already && ids.length) this.log({ type: "handoff", ctx, agent, to, facts: ids });
  }

  // ---- changing things ----------------------------------------------------

  #checkReasons(ctx: string, because: string[]): void {
    if (!because.length) throw new Refusal("Say which facts this is based on.");
    const seen = this.seen(ctx);
    const bad = this.tainted();
    for (const id of because) {
      if (!this.journal.facts.has(id) || !seen.has(id)) throw new Refusal(`You were never shown a fact "${id}".`);
      if (bad.has(id)) throw new Refusal(`${id} turned out to be wrong and can no longer be used.`);
    }
  }

  /** An amount that matches something the agent saw, but did not mention, is a missing reason. */
  #checkSilentUse(ctx: string, tool: string, args: Args, because: string[]): void {
    const cited = new Set(because.map((id) => this.journal.facts.get(id)!.value));
    const seen = [...this.seen(ctx)].map((id) => this.journal.facts.get(id)!);
    for (const amount of moneyIn(TOOLS[tool]!, args)) {
      if (amount === 0 || cited.has(amount)) continue;
      const match = seen.findLast((f) => f.value === amount && !because.includes(f.id));
      if (match) throw new Refusal(`You used ${eur(amount)}, which is ${match.label} (${match.id}). Add ${match.id} to the reasons.`);
    }
  }

  /** An amount told to a customer must be one of the reasons given. Otherwise it was made up, or a reason is missing. */
  #checkWords(tool: string, args: Args, because: string[]): void {
    const cited = new Set(because.map((id) => this.journal.facts.get(id)!.value));
    const odd = moneyInWords(TOOLS[tool]!, args).find(({ values }) => !values.some((v) => cited.has(v)));
    if (odd) throw new Refusal(`The text says ${odd.text}, and none of the reasons you gave is that amount. Add the fact it comes from, or leave the amount out.`);
  }

  /**
   * Do something. Returns the action, or throws a Refusal the agent can learn from.
   * During a redo, an identical action that still stands is confirmed, not repeated.
   */
  act(ctx: string, agent: AgentName, name: string, args: Args, because: string[]): { id: string; created?: string } {
    const reasons = [...new Set(because)];
    try {
      const tool = TOOLS[name];
      if (!tool || !(this.setting.rights[agent] ?? []).includes(name)) throw new Refusal(`${agent} is not allowed to use "${name}".`);
      const problem = checkArgs(tool, args);
      if (problem) throw new Refusal(problem);
      if (!this.options.lax) {
        this.#checkReasons(ctx, reasons);
        this.#checkSilentUse(ctx, name, args, reasons);
        this.#checkWords(name, args, reasons);
      }
      if (this.#redoing) {
        const same = this.standing().find((a) =>
          !this.confirmed.has(a.id) && a.ctx === ctx && a.tool === name && key(a.args) === key(args));
        if (same) {
          this.confirmed.add(same.id);
          if (key(this.reasons(same)) !== key(reasons)) this.log({ type: "reaffirm", ctx, agent, action: same.id, because: reasons });
          return { id: same.id, ...createdBy(same) };
        }
        const undone = new Set(this.journal.entries.flatMap((e) => (e.type === "retract" ? e.undone : [])));
        const dropped = this.actions().some((a) => undone.has(a.id) && a.ctx === ctx && a.tool === name && key(a.args) === key(args));
        if (dropped) throw new Refusal("A person took this back. Do not repeat it.");
      }
      const effect = tool.run(args, this.world);
      const id = `a${this.actions().length + 1}`;
      this.commit(effect.changes, {
        type: "action", ctx, agent, id, tool: name, args, because: reasons, changes: effect.changes, contract: tool.contract,
        sentence: effect.sentence, ...(reasons.length ? {} : { uncited: true }), ...(this.#redoing ? { redo: true } : {}),
      });
      this.confirmed.add(id);
      return { id, ...(effect.created ? { created: effect.created } : {}) };
    } catch (error) {
      if (!(error instanceof Refusal || error instanceof RuleError)) throw error;
      this.log({ type: "refused", ctx, agent, tool: name, args, reason: error.message });
      throw new Refusal(error.message);
    }
  }
}

export function createdBy(action: ActionEntry): { created?: string } {
  const row = action.changes.find((c) => c.op === "insert");
  return row ? { created: row.key } : {};
}
