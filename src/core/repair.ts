import { createHash } from "node:crypto";
import { type Gateway, Refusal } from "./gateway.ts";
import { RuleError, TOOLS } from "./tools.ts";
import type { ActionEntry, Contract, Fact, Json } from "./types.ts";

/** Runs the affected work again with the right value. Agents outside Stet have none, and are told to redo it themselves. */
export type Rerun = (gw: Gateway) => void | Promise<void>;

export interface PlanStep { action: string; agent: string; sentence: string; how: "undo" | "compensate" | "person" }
export interface Plan {
  id: string;
  fact: string;
  value: Json;
  /** Newest first: nothing is taken back while something still rests on it. */
  reverse: PlanStep[];
  /** Used the wrong fact, but the agents do exactly the same with the right one. */
  same: string[];
  /** The agent was shown the wrong fact, did not list it as a reason, and nothing proves it made no difference. */
  check: { action: string; agent: string; sentence: string }[];
  /** Never connected to the wrong fact, or connected and shown to be unaffected. */
  stands: string[];
  /** What the agents will do instead. Empty when that is not known in advance. */
  redo: { agent: string; sentence: string }[];
  foreseen: boolean;
  also: string[];
  undone: string[];
  kept: string[];
}

const HOW: Record<Contract, PlanStep["how"]> = { undo: "undo", none: "undo", compensate: "compensate", person: "person" };

export function rootFact(gw: Gateway, id: string): Fact {
  const fact = gw.journal.facts.get(id);
  if (!fact) throw new Refusal(`There is no fact "${id}".`);
  if (gw.tainted().has(id)) throw new Refusal("That fact was already corrected.");
  if (fact.kind !== "source" && fact.kind !== "correction") throw new Refusal("This was worked out from other facts. Correct the one it came from.");
  return fact;
}

/** What a person answered about actions that Stet could not settle by itself. */
export interface Answers { undo?: string[]; keep?: string[] }

export interface Reach {
  /** Rests on the wrong fact, by the reasons its agent gave. */
  used: ActionEntry[];
  /** Could have been influenced by it, going by what its agent had been shown, though no reason says so. */
  shown: ActionEntry[];
  also: string[];
}

/**
 * Follow the wrong fact forwards, in two ways. Reasons say what an action rests on, but an agent can forget one.
 * What an agent was shown is an upper limit: if nothing it saw came from the wrong fact, by any path through the
 * gateway, its actions cannot have been influenced. Whatever falls between the two is put to a person.
 */
export function reach(gw: Gateway, factId: string, undo: string[] = []): Reach {
  const { doubtful } = follow(gw, gw.descendants([factId]), undo);
  // If a person takes back an action, the figures its agent worked out for it go too, and so does
  // everything others built on those figures or read from the rows it wrote.
  const taken = new Set(undo);
  const authors = new Map(gw.journal.entries.flatMap((e) => (e.type === "fact" ? [[e.fact.id, e.ctx] as const] : [])));
  const also = new Set<string>();
  for (const a of gw.standing()) {
    if (taken.has(a.id)) for (const r of gw.reasons(a)) if (doubtful.has(r) && authors.get(r) === a.ctx) also.add(r);
  }
  for (const f of gw.journal.facts.values()) if (f.via?.some((id) => taken.has(id))) also.add(f.id);
  const { used, shown } = follow(gw, gw.descendants([factId, ...also]), undo);
  return { used, shown, also: [...also] };
}

function follow(gw: Gateway, bad: Set<string>, undo: string[]) {
  const standing = new Set(gw.standing().map((a) => a.id));
  const doubtful = new Set<string>();
  const exposed = new Set<string>();
  const touched = new Set<string>();
  const used: ActionEntry[] = [];
  const shown: ActionEntry[] = [];
  const suspect = (id: string) => bad.has(id) || doubtful.has(id);
  for (const e of gw.journal.entries) {
    if (e.type === "fact") {
      const { fact } = e;
      if (!bad.has(fact.id) && ((fact.kind === "derived" && exposed.has(e.ctx)) || fact.parents.some(suspect) || fact.via?.some((a) => touched.has(a)))) {
        doubtful.add(fact.id);
      }
      if (suspect(fact.id)) exposed.add(e.ctx);
    } else if (e.type === "handoff") {
      if (e.facts.some(suspect)) exposed.add(e.to);
    } else if (e.type === "action" && standing.has(e.id)) {
      if (undo.includes(e.id) || gw.reasons(e).some((r) => bad.has(r))) used.push(e);
      else if (exposed.has(e.ctx) || gw.reasons(e).some(suspect)) shown.push(e);
      else continue;
      touched.add(e.id);
    }
  }
  return { used, shown, doubtful };
}

/** Follow the reasons, backwards: every fact an action rests on, nearest first, down to the documents. */
export function why(gw: Gateway, actionId: string): Fact[] {
  const action = gw.actions().find((a) => a.id === actionId);
  if (!action) throw new Refusal(`There is no action "${actionId}".`);
  const out = new Map<string, Fact>();
  const queue = [...gw.reasons(action)];
  while (queue.length) {
    const fact = gw.journal.facts.get(queue.shift()!);
    if (!fact || out.has(fact.id)) continue;
    out.set(fact.id, fact);
    queue.push(...fact.parents);
  }
  return [...out.values()];
}

const step = (a: ActionEntry): PlanStep => ({ action: a.id, agent: a.agent, sentence: a.sentence, how: HOW[a.contract] });

/** Work out the whole repair on a copy. Nothing real changes until a person applies it. */
export async function planRepair(gw: Gateway, factId: string, value: Json, rerun?: Rerun, answers: Answers = {}): Promise<Plan> {
  const fact = rootFact(gw, factId);
  if (typeof value !== typeof fact.value) throw new Refusal(`The right value must be a ${typeof fact.value}.`);
  if (value === fact.value) throw new Refusal("That is the value it already has.");
  if (typeof value === "number" && (!Number.isFinite(value) || value < 0 || value > 1e7)) throw new Refusal("That value is out of range.");
  if (typeof value === "string" && (!value.trim() || value.length > 200)) throw new Refusal("Give a short text value.");
  const whole = /\/(qty|count):/.test(fact.key);
  if (whole && !Number.isInteger(value)) throw new Refusal("That must be a whole number.");

  const { undo = [], keep = [] } = answers;
  const { used, shown: all, also } = reach(gw, factId, undo);
  const shown = all.filter((a) => !keep.includes(a.id));
  const byId = new Map(gw.actions().map((a) => [a.id, a]));
  const base = { id: planId(gw, factId, value, answers), fact: factId, value, also, undone: undo.filter((id) => used.some((a) => a.id === id)), kept: all.filter((a) => keep.includes(a.id)).map((a) => a.id) };
  const newestFirst = (list: ActionEntry[]) => list.sort((a, b) => b.seq - a.seq);

  if (!rerun) {
    const touched = new Set([...used, ...shown].map((a) => a.id));
    return {
      ...base, foreseen: false, same: [], redo: [],
      reverse: newestFirst([...used]).map(step),
      check: shown.map((a) => ({ action: a.id, agent: a.agent, sentence: a.sentence })),
      stands: gw.standing().filter((a) => !touched.has(a.id)).map((a) => a.id),
    };
  }

  // Try the repair on a copy. Whatever the agents do again in the same way did not need undoing,
  // which can in turn spare the actions that rest on it, so repeat until nothing new is spared.
  let spared = new Set<string>();
  for (;;) {
    const copy = gw.fork();
    const plan = { ...base, reverse: newestFirst(used.filter((a) => !spared.has(a.id))).map(step) };
    await applySteps(copy, plan, rerun);
    const redone = copy.actions().filter((a) => !byId.has(a.id));
    const signature = (a: ActionEntry) => JSON.stringify([a.ctx, a.tool, a.args]);
    const again = new Set(redone.map(signature));
    const next = new Set([...spared, ...used.filter((a) => !undo.includes(a.id) && again.has(signature(a))).map((a) => a.id)]);
    if (next.size === spared.size) {
      const confirmed = new Set(copy.journal.entries.flatMap((e) => (e.type === "reaffirm" ? [e.action] : [])));
      const rechecked = new Set(shown.filter((a) => copy.confirmed.has(a.id) || confirmed.has(a.id)).map((a) => a.id));
      const check = shown.filter((a) => !rechecked.has(a.id));
      const gone = new Set([...plan.reverse.map((s) => s.action), ...check.map((a) => a.id)]);
      return {
        ...plan, foreseen: true, same: [...spared],
        check: check.map((a) => ({ action: a.id, agent: a.agent, sentence: a.sentence })),
        stands: gw.standing().filter((a) => !gone.has(a.id)).map((a) => a.id),
        redo: redone.map((a) => ({ agent: a.agent, sentence: a.sentence })),
      };
    }
    spared = next;
  }
}

function planId(gw: Gateway, fact: string, value: Json, { undo = [], keep = [] }: Answers): string {
  return createHash("sha256").update(JSON.stringify([gw.journal.head, fact, value, [...undo].sort(), [...keep].sort()])).digest("hex").slice(0, 16);
}

type Agreed = Pick<Plan, "id" | "fact" | "value" | "reverse" | "also" | "undone" | "kept">;

/**
 * Carry out an agreed plan. Safe to call again: every step first looks at what the journal says is done,
 * so a repair that was cut off halfway continues, and one that finished does nothing.
 */
async function applySteps(gw: Gateway, plan: Agreed, rerun?: Rerun): Promise<void> {
  const { journal } = gw;
  if (journal.entries.some((e) => e.type === "settled" && e.plan === plan.id)) return;
  const wrong = journal.facts.get(plan.fact)!;
  const person = { ctx: "person", agent: "You" };

  let begun = journal.entries.find((e) => e.type === "retract" && e.plan === plan.id);
  if (!begun) {
    const right: Fact = {
      id: `f${journal.facts.size + 1}`, key: wrong.key, label: wrong.label, value: plan.value, kind: "correction", parents: [],
      ...(wrong.document ? { document: wrong.document } : {}), ...(wrong.quote ? { quote: wrong.quote } : {}),
    };
    gw.log({ type: "fact", ...person, fact: right });
    begun = gw.log({ type: "retract", ...person, fact: wrong.id, replacement: right.id, plan: plan.id, reverse: plan.reverse.map((s) => s.action), also: plan.also, undone: plan.undone, kept: plan.kept });
  }
  if (begun.type !== "retract") return;

  // Whoever was shown the wrong value is given the right one.
  const right = journal.facts.get(begun.replacement)!;
  const told = new Set(journal.entries.flatMap((e) =>
    e.type === "handoff" && e.facts.includes(wrong.id) ? [e.to] : e.type === "fact" && e.fact.id === wrong.id ? [e.ctx] : []));
  told.delete("person");
  for (const to of told) gw.handoff("person", "You", to, [right]);

  const byId = new Map(gw.actions().map((a) => [a.id, a]));
  for (const id of begun.reverse) {
    const done = journal.entries.some((e) => (e.type === "reverse" || e.type === "person") && e.action === id);
    if (!done) takeBack(gw, byId.get(id)!);
  }
  if (rerun) await rerun(gw);
  gw.log({ type: "settled", ...person, plan: plan.id });
}

function takeBack(gw: Gateway, action: ActionEntry): void {
  const tool = TOOLS[action.tool]!;
  const who = { ctx: action.ctx, agent: action.agent, action: action.id };
  if (action.contract === "person") {
    gw.log({ type: "person", ...who, reason: "A bank transfer cannot be taken back. Ask the supplier to return it or set it against the next order." });
    return;
  }
  if (action.contract === "compensate") {
    try {
      const effect = tool.compensate!(action.changes, gw.world);
      gw.commit(effect.changes, { type: "reverse", ...who, how: "compensated", changes: effect.changes, sentence: effect.sentence });
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      gw.log({ type: "person", ...who, reason: `${error.message}. Stet left it alone.` });
    }
    return;
  }
  const back = gw.world.inverse(action.changes);
  if ("conflict" in back) {
    gw.log({ type: "person", ...who, reason: `${back.conflict}. Stet will not overwrite that.` });
    return;
  }
  gw.commit(back.changes, { type: "reverse", ...who, how: "undone", changes: back.changes, sentence: action.sentence });
}

/** Apply a plan a person has seen. Everything it could not settle by itself must have been answered. */
export async function applyRepair(gw: Gateway, plan: Plan, rerun?: Rerun): Promise<void> {
  const open = plan.check.length;
  if (open) throw new Refusal(`Decide on ${open === 1 ? "one action" : `${open} actions`} first.`);
  await applySteps(gw, plan, rerun);
}

/** Finish a repair that stopped partway, using the plan kept in the journal. */
export async function resumeRepair(gw: Gateway, rerun?: Rerun): Promise<boolean> {
  const done = new Set(gw.journal.entries.flatMap((e) => (e.type === "settled" ? [e.plan] : [])));
  const open = gw.journal.entries.find((e) => e.type === "retract" && !done.has(e.plan));
  if (open?.type !== "retract") return false;
  await applySteps(gw, { id: open.plan, fact: open.fact, value: gw.journal.facts.get(open.replacement)!.value, reverse: [], also: open.also, undone: open.undone, kept: open.kept }, rerun);
  return true;
}
