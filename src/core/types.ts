export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type Row = Record<string, Json>;

export type AgentName = "Intake" | "Pricing" | "Stock" | "Billing" | "Accounts" | (string & {});

/** How a tool's effect can be taken back. Written by hand for every tool. */
export type Contract =
  /** The rows go back to exactly what they were. */
  | "undo"
  /** The effect has left the building, so a second, opposite action is taken. */
  | "compensate"
  /** Only a person can fix it. */
  | "person"
  /** Nothing was changed. */
  | "none";

/** One value an agent can rely on, with where it came from. */
export interface Fact {
  id: string;
  /** Stable name that survives a re-run, for example `price-list/cost:P-40`. */
  key: string;
  label: string;
  value: Json;
  kind: "source" | "read" | "derived" | "correction";
  /** Facts this one was worked out from. */
  parents: string[];
  /** For values lifted from a document: which one, and the exact words. */
  /** For a value read from the database: the actions that last wrote it. */
  via?: string[];
  document?: string;
  quote?: string;
}

/** A change to one row. Counters are recorded as a difference so that two agents can touch the same counter. */
export type Change =
  | { op: "insert"; table: string; key: string; row: Row }
  | { op: "delete"; table: string; key: string; row: Row }
  | { op: "set"; table: string; key: string; column: string; before: Json; after: Json }
  | { op: "add"; table: string; key: string; column: string; by: number };

interface Base {
  seq: number;
  /** The piece of work this belongs to. One context is one agent's working memory for one job. */
  ctx: string;
  agent: AgentName;
}

export interface StartEntry extends Base { type: "start"; scenario: string; mode: "rules" | "model" | "outside"; at: string }
export interface FactEntry extends Base { type: "fact"; fact: Fact }
export interface HandoffEntry extends Base { type: "handoff"; to: string; facts: string[] }
export interface ActionEntry extends Base {
  type: "action";
  id: string;
  tool: string;
  args: Record<string, Json>;
  /** The facts the agent says it used. Checked by the gateway. */
  because: string[];
  changes: Change[];
  contract: Contract;
  sentence: string;
  /** True when the agent gave no reason and the gateway was told to let it through. */
  uncited?: boolean;
  redo?: boolean;
}
export interface RefusedEntry extends Base { type: "refused"; tool: string; args: Record<string, Json>; reason: string }
/** A person said a fact was wrong. Carries the agreed plan, so an interrupted repair can pick up where it stopped. */
export interface RetractEntry extends Base {
  type: "retract";
  fact: string;
  replacement: string;
  plan: string;
  reverse: string[];
  /** Facts that go with it: an agent worked them out after seeing the wrong fact, and a person took back what it did with them. */
  also: string[];
  /** Actions a person looked at and decided about. */
  undone: string[];
  kept: string[];
}
export interface ReverseEntry extends Base {
  type: "reverse";
  action: string;
  how: "undone" | "compensated";
  changes: Change[];
  sentence: string;
}
export interface PersonEntry extends Base { type: "person"; action: string; reason: string }
/** An action that rested on the wrong fact, but comes out the same with the right one. */
export interface ReaffirmEntry extends Base { type: "reaffirm"; action: string; because: string[] }
export interface SettledEntry extends Base { type: "settled"; plan: string }

export type Entry =
  | StartEntry | FactEntry | HandoffEntry | ActionEntry | RefusedEntry | RetractEntry
  | ReverseEntry | PersonEntry | ReaffirmEntry | SettledEntry;

/** An entry as stored: each carries the hash of the one before it. */
export type Sealed = Entry & { prev: string; hash: string };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type Draft = DistributiveOmit<Entry, "seq">;
