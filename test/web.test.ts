import assert from "node:assert/strict";
import { test } from "node:test";
import { applyRepair, planRepair } from "../src/core/repair.ts";
import { billed as billedByEngine } from "../src/core/audit.ts";
import { Gateway } from "../src/core/gateway.ts";
import { Journal, keysFrom } from "../src/core/journal.ts";
import { TABLES } from "../src/core/world.ts";
import { runRules } from "../src/agents/rules.ts";
import { HARBOUR } from "../src/agents/scenario.ts";
import type { Sealed } from "../src/core/types.ts";
import { billed, Morning, replay } from "../web/morning.ts";
import { verify } from "../web/verify.ts";

const names = new Map(Object.values(HARBOUR.seed).flat().map((r) => [String(r.id), String(r.name)]));
const factOf = (gw: Gateway, key: string) => [...gw.journal.facts.values()].find((f) => f.key === key)!.id;

async function repaired(key: string, value: number) {
  const gw = new Gateway(HARBOUR);
  runRules(gw);
  const plan = await planRepair(gw, factOf(gw, key), value, (g) => runRules(g, { redo: true }));
  const before = [...gw.journal.entries];
  await applyRepair(gw, plan, (g) => runRules(g, { redo: true }));
  return { gw, plan, before };
}

test("the records on screen are the engine's own, at every moment of the journal", async () => {
  const { gw } = await repaired("price-list/cost:P-40", 1250);
  const { entries } = gw.journal;
  for (let at = 1; at <= entries.length; at++) {
    const engine = new Gateway(HARBOUR, {}, Journal.from(entries.slice(0, at)));
    const page = replay(HARBOUR.seed, entries.slice(0, at));
    for (const table of TABLES) assert.deepEqual(page[table] ?? [], engine.world.rows(table), `${table} after ${at} entries`);
    assert.equal(billed(page), billedByEngine(engine));
  }
});

test("what the page says rests on a value is what the engine takes back or finds unchanged", async () => {
  for (const [key, value] of [["price-list/cost:P-40", 1250], ["stock-count/count:H-8", 30], ["order-alder/qty:V-12", 3], ["house-rules/markup", 0.5]] as const) {
    const { plan, before } = await repaired(key, value);
    const morning = new Morning(before, names);
    const page = morning.restingOn(plan.fact).map((a) => a.id).sort();
    assert.deepEqual(page, [...plan.reverse.map((s) => s.action), ...plan.same].sort(), key);
    // Every one of them is joined to the value by wires on the map.
    const lit = morning.forward(plan.fact, page);
    for (const id of page) assert.ok([...morning.inputs(morning.actions.get(id)!)].some((from) => lit.has(from)), `${key}: ${id} hangs loose`);
  }
});

test("a repair is drawn where the mistake was", async () => {
  const { gw } = await repaired("price-list/cost:P-40", 1250);
  const morning = new Morning(gw.journal.entries, names);
  const price = morning.slots.find((s) => s.job === "pricing/P-40" && morning.words(s.items[0]!)[0] === "Price")!;
  assert.deepEqual(price.items.map((i) => morning.words(i)[1]), ["€1.75", "€1,750.00"]);
  assert.equal(morning.slots.flatMap((s) => s.items).filter((i) => i.type === "action").length, gw.actions().length);
});

test("the browser's own check passes an honest journal and names the entry that was changed", async () => {
  const gw = new Gateway(HARBOUR);
  runRules(gw);
  const keys = keysFrom("test");
  const pem = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
  const signature = gw.journal.sign(keys.privateKey);
  assert.deepEqual(await verify(gw.journal.entries, signature, pem), { good: true, entries: gw.journal.entries.length });
  const changed = structuredClone(gw.journal.entries) as Sealed[];
  const victim = changed.findIndex((e) => e.type === "action");
  (changed[victim] as { sentence: string }).sentence = "Nothing happened";
  const caught = await verify(changed, signature, pem);
  assert.equal(caught.good, false);
  assert.equal(!caught.good && caught.at, victim);
  const other = keysFrom("another server").publicKey.export({ format: "pem", type: "spki" }).toString();
  assert.equal((await verify(gw.journal.entries, signature, other)).good, false);
});
