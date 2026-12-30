import { eur, moneyInWords, TOOLS } from "../src/core/tools.ts";
import type { Fact, Json, Row, Sealed } from "../src/core/types.ts";

export type Action = Extract<Sealed, { type: "action" }>;
export type FactEntry = Extract<Sealed, { type: "fact" }>;
export type Tables = Record<string, Row[]>;

/** One place on the map. It keeps what stood there before, so a repair is seen on the spot where it happened. */
export interface Slot { column: string; job: string; items: (FactEntry | Action)[] }

export const idOf = (item: FactEntry | Action): string => (item.type === "fact" ? item.fact.id : item.id);

/** The company's database at any moment, worked out from the journal alone. */
export function replay(seed: Tables, entries: readonly Sealed[]): Tables {
  const tables = structuredClone(seed);
  for (const entry of entries) {
    if (!("changes" in entry)) continue;
    for (const c of entry.changes) {
      const rows = (tables[c.table] ??= []);
      if (c.op === "insert") { rows.push({ ...c.row }); continue; }
      const at = rows.findIndex((r) => r.id === c.key);
      if (at < 0) continue;
      if (c.op === "delete") rows.splice(at, 1);
      else if (c.op === "add") rows[at]![c.column] = Number(rows[at]![c.column]) + c.by;
      else rows[at]![c.column] = c.after;
    }
  }
  return tables;
}

/** What customers are asked to pay, or will be once a person approves it. */
export const billed = (t: Tables): number =>
  [...(t.invoices ?? []).filter((i) => i.status === "open"), ...(t.holds ?? [])].reduce((sum, r) => sum + Number(r.total), 0);

export const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export const isPercent = (key: string): boolean => /markup$|\/deposit$/.test(key);

export function tell(fact: Pick<Fact, "key" | "value">, value: Json = fact.value): string {
  if (typeof value !== "number") return String(value);
  if (isPercent(fact.key)) return `${Math.round(value * 10000) / 100}%`;
  return /cost|price|total|deposit|credit/.test(fact.key.split("/").at(-1)!) ? eur(value) : String(value);
}

/** The first column holds what was read from documents. The rest are the agents, in the order they work. */
export const READING = "Intake";
const ORDER = [READING, "Pricing", "Stock", "Billing", "Accounts"];

/** Everything the map and the panel need to know about a journal, worked out once per journal. */
export class Morning {
  readonly entries: readonly Sealed[];
  readonly facts = new Map<string, FactEntry>();
  readonly actions = new Map<string, Action>();
  /** Action id to the place in the journal where it was taken back or handed to a person. */
  readonly gone = new Map<string, Extract<Sealed, { type: "reverse" | "person" }>>();
  readonly slots: Slot[] = [];
  readonly wrong = new Set<string>();
  readonly #names: Map<string, string>;

  constructor(entries: readonly Sealed[], names: Map<string, string>) {
    this.entries = entries;
    this.#names = names;
    for (const e of entries) {
      if (e.type === "fact") this.facts.set(e.fact.id, e);
      if (e.type === "action") this.actions.set(e.id, e);
      if (e.type === "reverse" || e.type === "person") this.gone.set(e.action, e);
      if (e.type === "retract") this.wrong.add(e.fact);
      if (e.type === "action" || (e.type === "fact" && (e.fact.kind === "source" || e.fact.kind === "correction"))) this.#place(e);
    }
  }

  #place(item: FactEntry | Action): void {
    if (item.type === "fact") {
      const same = this.slots.find((s) => s.items[0]!.type === "fact" && s.items[0]!.fact.key === item.fact.key);
      if (same) same.items.push(item);
      else this.slots.push({ column: READING, job: item.fact.document ?? item.ctx, items: [item] });
      return;
    }
    // Work done again goes where the work it replaces was.
    const about = (a: Action) => a.args.product ?? a.args.customer ?? "";
    const free = this.slots.filter((s) => {
      const last = s.items.at(-1)!;
      return last.type === "action" && last.ctx === item.ctx && last.tool === item.tool && (this.gone.get(last.id)?.seq ?? Infinity) < item.seq;
    });
    const spot = free.find((s) => about(s.items.at(-1) as Action) === about(item)) ?? free[0];
    if (spot) spot.items.push(item);
    else this.slots.push({ column: item.agent, job: item.ctx, items: [item] });
  }

  get columns(): string[] {
    const found = [...new Set(this.slots.map((s) => s.column))];
    return [...ORDER.filter((c) => found.includes(c)), ...found.filter((c) => !ORDER.includes(c))];
  }

  name(id: string): string { return this.#names.get(id) ?? ""; }

  jobName(job: string): string {
    const tail = job.split("/").at(-1)!;
    return this.name(tail) || (tail === "suppliers" ? "Supplier deposits" : "");
  }

  /** What an action was directly handed: values from documents, and earlier actions by any agent. */
  inputs(action: Action): Set<string> {
    const out = new Set<string>();
    const seen = new Set<string>();
    const follow = (id: string) => {
      const e = this.facts.get(id);
      if (!e || seen.has(id)) return;
      seen.add(id);
      const { fact } = e;
      if (fact.kind === "source" || fact.kind === "correction") { out.add(id); return; }
      if (fact.via?.length) { fact.via.forEach((a) => out.add(a)); return; }
      if (fact.kind === "derived" && e.ctx !== action.ctx) {
        const there = [...this.actions.values()].filter((a) => a.ctx === e.ctx && a.seq < action.seq);
        const carrier = there.find((a) => a.because.includes(id)) ?? there.findLast((a) => a.seq < e.seq);
        if (carrier) { out.add(carrier.id); return; }
      }
      fact.parents.forEach(follow);
    };
    action.because.forEach(follow);
    out.delete(action.id);
    return out;
  }

  /** Every value behind an action, by the reasons it gave, down to the documents. */
  behind(action: Action): Set<string> {
    const seen = new Set<string>();
    const queue = [...action.because];
    while (queue.length) {
      const id = queue.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(...(this.facts.get(id)?.fact.parents ?? []));
    }
    return seen;
  }

  /** The actions still standing that rest on a value. */
  restingOn(fact: string): Action[] {
    return [...this.actions.values()].filter((a) => !this.gone.has(a.id) && this.behind(a).has(fact));
  }

  /** Walks back from an action. The number is how many steps away each thing is. */
  back(from: string): Map<string, number> {
    const out = new Map([[from, 0]]);
    for (const [id, depth] of out) {
      const action = this.actions.get(id);
      if (action) for (const next of this.inputs(action)) if (!out.has(next)) out.set(next, depth + 1);
    }
    return out;
  }

  /** Walks forward from a value through the given actions, in the order the mistake travelled. */
  forward(from: string, among: Iterable<string>): Map<string, number> {
    const out = new Map([[from, 0]]);
    const left = [...among].map((id) => this.actions.get(id)!).sort((a, b) => a.seq - b.seq);
    for (const a of left) out.set(a.id, 1 + Math.max(0, ...[...this.inputs(a)].flatMap((id) => (out.has(id) ? [out.get(id)!] : []))));
    return out;
  }

  /** A few words and a figure, short enough for the map. The whole sentence is in the panel. */
  words(item: FactEntry | Action): [string, string] {
    if (item.type === "fact") {
      const { key, label } = item.fact;
      const [, thing = ""] = key.split(":");
      return [this.name(thing) || (/markup$/.test(key) ? "Markup" : /deposit$/.test(key) ? "Deposit" : /date$/.test(key) ? "Wanted by" : upper(label)), tell(item.fact)];
    }
    const a = item.args;
    const money = (v: Json | undefined) => eur(Number(v));
    switch (item.tool) {
      case "set_cost": return ["Cost", money(a.cost)];
      case "set_price": return ["Price", money(a.price)];
      case "set_stock": return ["On the shelf", String(a.on_hand)];
      case "reserve_stock": return [`For ${this.name(String(a.customer)) || a.customer}`, String(a.qty)];
      case "raise_purchase_order": return [`Order ${a.qty}`, money(a.total)];
      case "pay_deposit": return [String(a.purchase_order), money(a.amount)];
      case "create_quote": return ["Quote", money(a.total)];
      case "issue_invoice": return ["Invoice", money(a.total)];
      case "hold_order": return ["Held for you", money(a.total)];
      case "send_email": {
        const amount = moneyInWords(TOOLS.send_email!, a)[0];
        return ["Email", amount ? eur(amount.values[0]!) : "sent"];
      }
      case "add_note": return [String(a.body), ""];
      default: return [item.sentence.split(":")[0]!, ""];
    }
  }
}
