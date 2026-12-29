import { type Options, Gateway } from "../src/core/gateway.ts";
import { runRules } from "../src/agents/rules.ts";
import { HARBOUR } from "../src/agents/scenario.ts";
import type { Rerun } from "../src/core/repair.ts";
import type { Fact, Json } from "../src/core/types.ts";

export const rerun: Rerun = (gw) => runRules(gw, { redo: true });

export function morning(options: Options = {}, overrides: [string, Json][] = []): Gateway {
  const gw = new Gateway(HARBOUR, options);
  runRules(gw, { overrides: new Map(overrides) });
  return gw;
}

export const byKey = (gw: Gateway, key: string): Fact => {
  const bad = gw.tainted();
  const fact = [...gw.journal.facts.values()].findLast((f) => f.key === key && !bad.has(f.id));
  if (!fact) throw new Error(`No fact ${key}`);
  return fact;
};

export const sources = (gw: Gateway): Fact[] => [...gw.journal.facts.values()].filter((f) => f.kind === "source");

/** Other values each kind of fact could plausibly have had. */
export function otherValues(fact: Fact): Json[] {
  if (typeof fact.value === "string") return ["Thursday 7 January"];
  const v = Number(fact.value);
  if (/\/(qty|count):/.test(fact.key)) return [0, 1, v + 1, v * 10, 3].filter((x) => x !== v);
  if (/house-rules/.test(fact.key)) return [0.1, 0.55, 0].filter((x) => x !== v);
  return [v * 1000, v + 0.01, 0.5, 99.99].map((x) => Math.round(x * 100) / 100).filter((x) => x !== v);
}
