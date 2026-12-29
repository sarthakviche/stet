import assert from "node:assert/strict";
import { test } from "node:test";
import { billed, brokenRules, compare, netState, residue } from "../src/core/audit.ts";
import { Gateway, Refusal } from "../src/core/gateway.ts";
import { Journal } from "../src/core/journal.ts";
import { applyRepair, planRepair, resumeRepair, why } from "../src/core/repair.ts";
import { HARBOUR } from "../src/agents/scenario.ts";
import { byKey, morning, otherValues, rerun, sources } from "./helpers.ts";

const COST = "price-list/cost:P-40";

test("the agents misread the pump price by themselves", () => {
  const gw = morning();
  assert.equal(byKey(gw, COST).value, 1.25);
  assert.equal(byKey(gw, "price-list/cost:V-12").value, 38.5);
  assert.equal(gw.actions().length, 32);
  assert.equal(gw.journal.entries.filter((e) => e.type === "refused").length, 0);
});

test("a wrong invoice can be traced back to the exact words in the document", () => {
  const gw = morning();
  const invoice = gw.actions().find((a) => a.tool === "issue_invoice" && a.args.customer === "marina")!;
  const root = why(gw, invoice.id).find((f) => f.key === COST);
  assert.equal(root?.quote, "P-40 Booster pump: € 1.250");
});

test("repairing the price reverses 10 actions, leaves 22, and matches a clean run", async () => {
  const gw = morning();
  const plan = await planRepair(gw, byKey(gw, COST).id, 1250, rerun);
  assert.equal(plan.reverse.length, 10);
  assert.equal(plan.stands.length, 22);
  assert.equal(plan.reverse.filter((s) => s.how === "person").length, 1);
  assert.equal(billed(gw), 1125.11);
  await applyRepair(gw, plan, rerun);
  assert.deepEqual(compare(netState(gw), netState(morning({}, [[COST, 1250]]))), []);
  assert.deepEqual(brokenRules(gw), []);
  assert.equal(billed(gw), 9866.36);
  assert.equal(residue(gw).person.length, 1);
});

test("it finds the step the wrong number had suppressed", async () => {
  const gw = morning();
  assert.equal(gw.world.rows("holds").length, 0);
  await applyRepair(gw, await planRepair(gw, byKey(gw, COST).id, 1250, rerun), rerun);
  assert.equal(gw.world.rows("holds")[0]?.customer, "marina");
});

test("a reorder that was wrongly skipped is raised", async () => {
  // The warehouse sheet says 40 valves. Suppose it should have said 4.
  const gw = morning();
  assert.equal(gw.world.rows("purchase_orders").some((o) => o.product === "V-12"), false);
  const plan = await planRepair(gw, byKey(gw, "stock-count/count:V-12").id, 4, rerun);
  assert.ok(plan.redo.some((r) => r.sentence.startsWith("Ordered 8 × Gate valve")));
  await applyRepair(gw, plan, rerun);
  assert.equal(gw.world.rows("purchase_orders").find((o) => o.product === "V-12")?.qty, 8);
});

test("work that comes out the same is not undone", async () => {
  // A hair more deposit rounds to the same €0.75 on the pumps, but not on the hoses.
  const gw = morning();
  const plan = await planRepair(gw, byKey(gw, "house-rules/deposit").id, 0.3001, rerun);
  assert.equal(plan.same.length, 1);
  assert.deepEqual(plan.reverse.map((s) => s.sentence), ["Paid Nordwerk GmbH a €42.57 deposit on PO-102"]);
});

test("a corrected date touches one note", async () => {
  const gw = morning();
  const plan = await planRepair(gw, byKey(gw, "order-marina/date").id, "Thursday 7 January", rerun);
  assert.deepEqual(plan.reverse.map((s) => s.sentence), ["Noted on Hotel Marina: Wants delivery by Friday 8 January"]);
});

test("any source fact, given any other value, repairs to exactly a clean run", async () => {
  let cases = 0;
  for (const { key } of sources(morning())) {
    for (const value of otherValues(byKey(morning(), key))) {
      const gw = morning();
      const plan = await planRepair(gw, byKey(gw, key).id, value, rerun);
      await applyRepair(gw, plan, rerun);
      assert.deepEqual(compare(netState(gw), netState(morning({}, [[key, value]]))), [], `${key} = ${value}`);
      assert.deepEqual(brokenRules(gw), [], `${key} = ${value}`);
      cases++;
    }
  }
  assert.ok(cases > 50, `${cases} cases`);
});

test("two corrections in a row, in either order", async () => {
  const fixes: [string, number][] = [[COST, 1250], ["order-marina/qty:P-40", 1]];
  for (const order of [fixes, [...fixes].reverse()]) {
    const gw = morning();
    for (const [key, value] of order) await applyRepair(gw, await planRepair(gw, byKey(gw, key).id, value, rerun), rerun);
    assert.deepEqual(compare(netState(gw), netState(morning({}, fixes))), []);
  }
});

test("a correction can itself be corrected", async () => {
  const gw = morning();
  for (const value of [125, 1250]) await applyRepair(gw, await planRepair(gw, byKey(gw, COST).id, value, rerun), rerun);
  assert.deepEqual(compare(netState(gw), netState(morning({}, [[COST, 1250]]))), []);
});

test("cut off after any step, a repair picks up and finishes once", async () => {
  const whole = morning();
  const fact = byKey(whole, COST).id;
  const start = whole.journal.entries.length;
  await applyRepair(whole, await planRepair(whole, fact, 1250, rerun), rerun);
  const steps = whole.journal.entries.length - start;
  const expected = netState(whole);

  for (let cut = 1; cut < steps; cut++) {
    const gw = morning();
    const plan = await planRepair(gw, fact, 1250, rerun);
    let left = cut;
    gw.journal.onAppend = () => { if (--left < 0) throw new Error("power cut"); };
    await assert.rejects(applyRepair(gw, plan, rerun), /power cut/);
    // The entry was stored before the power went. Everything in memory is lost.
    const back = new Gateway(HARBOUR, {}, Journal.from(gw.journal.entries));
    await resumeRepair(back, rerun);
    assert.deepEqual(compare(netState(back), expected), [], `cut after ${cut}`);
    assert.equal(back.world.rows("credit_notes").length, 2, `credit notes, cut after ${cut}`);
    assert.equal(await resumeRepair(back, rerun), false);
  }
});

test("a row someone changed by hand is left to a person", async () => {
  const gw = morning();
  const edit = { op: "set" as const, table: "products", key: "P-40", column: "price", before: 1.75, after: 1699 };
  gw.world.apply([edit]);
  gw.log({ type: "action", ctx: "person", agent: "You", id: "a33", tool: "set_price", args: {}, because: [], changes: [edit], contract: "undo", sentence: "Changed the price by hand" });
  const fact = byKey(gw, COST).id;
  const keep = (await planRepair(gw, fact, 1250)).check.map((c) => c.action);
  await applyRepair(gw, await planRepair(gw, fact, 1250, undefined, { keep }));
  assert.equal(gw.world.row("products", "P-40")?.price, 1699);
  assert.match(residue(gw).person.map((p) => p.reason).join(), /changed to 1699 after the agent set it to 1.75/);
});

test("a plan needs a sensible value and a fact that can be corrected", async () => {
  const gw = morning();
  const cost = byKey(gw, COST).id;
  for (const bad of [1.25, "1250", -1, NaN, 1e12]) await assert.rejects(planRepair(gw, cost, bad, rerun), Refusal);
  await assert.rejects(planRepair(gw, byKey(gw, "order-marina/qty:P-40").id, 1.5, rerun), /whole number/);
  await assert.rejects(planRepair(gw, byKey(gw, "price:P-40").id, 9, rerun), /Correct the one it came from/);
  await assert.rejects(planRepair(gw, "f999", 9, rerun), Refusal);
});

test("planning changes nothing", async () => {
  const gw = morning();
  const head = gw.journal.head;
  await planRepair(gw, byKey(gw, COST).id, 1250, rerun);
  assert.equal(gw.journal.head, head);
  assert.equal(gw.world.row("products", "P-40")?.price, 1.75);
});
