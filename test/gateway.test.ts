import assert from "node:assert/strict";
import { test } from "node:test";
import { netState } from "../src/core/audit.ts";
import { Gateway } from "../src/core/gateway.ts";
import { Journal, keysFrom } from "../src/core/journal.ts";
import { applyRepair, planRepair, reach } from "../src/core/repair.ts";
import { HARBOUR } from "../src/agents/scenario.ts";
import { byKey, morning, rerun } from "./helpers.ts";

const desk = () => {
  const gw = new Gateway(HARBOUR);
  const cost = gw.record("job", "Pricing", { document: "price-list", key: "cost:P-40", label: "the cost of a booster pump", value: 1.25, quote: "P-40 Booster pump: € 1.250" });
  const count = gw.record("job", "Pricing", { document: "stock-count", key: "count:P-40", label: "the shelf count", value: 3, quote: "P-40 Booster pump: 3 pcs" });
  return { gw, cost, count };
};
const setCost = (gw: Gateway, cost: number, because: string[], agent = "Pricing") =>
  gw.act("job", agent, "set_cost", { product: "P-40", cost }, because);

test("an agent can only use the tools it was given", () => {
  const { gw, cost } = desk();
  assert.throws(() => setCost(gw, 1.25, [cost.id], "Accounts"), /not allowed/);
  assert.throws(() => setCost(gw, 1.25, [cost.id], "Stranger"), /not allowed/);
  assert.throws(() => gw.act("job", "Pricing", "drop_tables", {}, [cost.id]), /not allowed/);
  assert.equal(gw.world.row("products", "P-40")?.cost, null);
});

test("no reason, no action", () => {
  const { gw } = desk();
  assert.throws(() => setCost(gw, 1.25, []), /Say which facts/);
  assert.throws(() => setCost(gw, 1.25, ["f99"]), /never shown/);
});

test("a fact shown to someone else cannot be used as a reason", () => {
  const { gw, cost } = desk();
  assert.throws(() => gw.act("other job", "Pricing", "set_cost", { product: "P-40", cost: 1.25 }, [cost.id]), /never shown/);
});

test("using an amount without saying where it came from is refused, and says what to add", () => {
  const { gw, cost, count } = desk();
  assert.throws(() => setCost(gw, 1.25, [count.id]), new RegExp(`Add ${cost.id} to the reasons`));
  setCost(gw, 1.25, [cost.id]);
});

test("small whole numbers do not set off the amount check", () => {
  const gw = new Gateway(HARBOUR);
  const a = gw.record("job", "Stock", { document: "order-marina", key: "qty:P-40", label: "pumps", value: 4, quote: "4 x P-40" });
  gw.record("job", "Stock", { document: "order-alder", key: "qty:H-8", label: "hoses", value: 4, quote: "6 x H-8" });
  gw.act("job", "Stock", "reserve_stock", { product: "P-40", customer: "marina", qty: 4 }, [a.id]);
});

test("a quote that is not in the document is refused", () => {
  const { gw } = desk();
  assert.throws(() => gw.record("job", "Intake", { document: "price-list", key: "x", label: "x", value: 5, quote: "P-40 Booster pump: € 5" }), /not in the document/);
});

test("a fact that turned out wrong cannot be used again", async () => {
  const { gw, cost } = desk();
  await applyRepair(gw, await planRepair(gw, cost.id, 1250));
  assert.throws(() => setCost(gw, 1.25, [cost.id]), /turned out to be wrong/);
});

test("badly formed arguments are refused before anything is written", () => {
  const { gw, cost } = desk();
  const bad: Record<string, never | unknown>[] = [{}, { product: "P-40" }, { product: "P-40", cost: "1.25" }, { product: "P-40", cost: 1.255 }, { product: "P-40", cost: -1 }, { product: "X", cost: 1 }, { product: "P-40", cost: 1, extra: 1 }];
  for (const args of bad) assert.throws(() => gw.act("job", "Pricing", "set_cost", args as never, [cost.id]));
  assert.equal(gw.actions().length, 0);
});

test("an agent cannot approve a large payment, and cannot overpay", () => {
  const gw = morning();
  const po = byKey(gw, "po:P-40");
  const pay = (amount: number) => gw.act("billing/suppliers", "Billing", "pay_deposit", { purchase_order: po.value, amount }, [po.id]);
  assert.throws(() => pay(1000.01), /need a person/);
  assert.throws(() => pay(500), /more than the order/);
});

test("a value read back from the database keeps its history", () => {
  const gw = morning();
  const read = gw.read("fresh job", "Billing", "products", "P-40", "price", "the price");
  gw.act("fresh job", "Billing", "no_action", { decision: "Looked at the pump price" }, [read.id]);
  const { used } = reach(gw, byKey(gw, "price-list/cost:P-40").id);
  assert.ok(used.some((a) => a.sentence === "Looked at the pump price"));
});

test("an agent that hides its reason is caught, because it was shown the fact", async () => {
  const { gw, cost, count } = desk();
  // It doubles the cost so that the amounts no longer match, and names an unrelated reason.
  setCost(gw, 2.5, [count.id]);
  const plan = await planRepair(gw, cost.id, 1250);
  assert.equal(plan.reverse.length, 0);
  assert.equal(plan.check.length, 1);
  await assert.rejects(applyRepair(gw, plan), /Decide on one action first/);
  await applyRepair(gw, await planRepair(gw, cost.id, 1250, undefined, { undo: [plan.check[0]!.action] }));
  assert.equal(gw.world.row("products", "P-40")?.cost, null);
});

test("taking back an action also takes back what others built on it", async () => {
  const { gw, cost, count } = desk();
  // Works out a price from the cost, but names the wrong reason. A second agent invoices on that price.
  const price = gw.derive("job", "Pricing", { key: "price", label: "the price", value: 2.5, because: [count.id] });
  setCost(gw, 2.5, [price.id]);
  gw.handoff("job", "Pricing", "next job", [price]);
  gw.act("next job", "Accounts", "add_note", { customer: "marina", body: "Pumps are €2.50" }, [price.id]);

  const first = await planRepair(gw, cost.id, 1250);
  assert.deepEqual(first.check.map((c) => c.agent), ["Pricing", "Accounts"], "the second agent never saw the wrong fact, but built on someone who had");
  const second = await planRepair(gw, cost.id, 1250, undefined, { undo: [first.check[0]!.action] });
  assert.deepEqual(second.reverse.map((s) => s.agent), ["Accounts", "Pricing"]);
  await applyRepair(gw, second);
  assert.equal(gw.world.rows("notes").length, 0);
  assert.throws(() => gw.act("next job", "Accounts", "add_note", { customer: "marina", body: "Again" }, [price.id]), /turned out to be wrong/);
});

test("a hidden reason is still followed through the database", async () => {
  const { gw, cost, count } = desk();
  setCost(gw, 2.5, [count.id]); // 2 x 1.25, blamed on the stock count
  const read = gw.read("next job", "Billing", "products", "P-40", "cost", "the cost");
  gw.act("next job", "Billing", "no_action", { decision: "Looked at the cost" }, [read.id]);
  const { used, shown } = reach(gw, cost.id);
  assert.deepEqual([used.length, shown.length], [0, 2]);
});

test("known limit: a fact passed on outside the gateway is missed", async () => {
  // Two agents talk where Stet cannot listen. The second never saw the fact, so nothing links its action to it.
  const { gw, cost } = desk();
  const other = gw.record("back room", "Pricing", { document: "house-rules", key: "markup", label: "the markup", value: 0.4, quote: "cost plus 40%" });
  gw.act("back room", "Pricing", "set_price", { product: "P-40", price: 1.75 }, [other.id]);
  const plan = await planRepair(gw, cost.id, 1250);
  assert.deepEqual([plan.reverse.length, plan.check.length, plan.stands.length], [0, 0, 1]);
});

test("the database is exactly what the journal says", async () => {
  const gw = morning();
  await applyRepair(gw, await planRepair(gw, byKey(gw, "price-list/cost:P-40").id, 1250, rerun), rerun);
  const rebuilt = new Gateway(HARBOUR, {}, Journal.from(gw.journal.entries));
  assert.deepEqual(netState(rebuilt), netState(gw));
  for (const table of ["invoices", "emails", "purchase_orders", "credit_notes"]) assert.deepEqual(rebuilt.world.rows(table), gw.world.rows(table));
});

test("a changed, removed or reordered entry breaks the journal", () => {
  const entries = morning().journal.entries;
  const forged = structuredClone(entries);
  const action = forged.find((e) => e.type === "action")!;
  if (action.type === "action") action.sentence = "Nothing to see here";
  assert.throws(() => Journal.from(forged), /changed at entry/);
  assert.throws(() => Journal.from(entries.toSpliced(5, 1)), /changed at entry 5/);
  assert.throws(() => Journal.from([entries[1]!, entries[0]!]), /changed at entry 0/);
});

test("only the server's key can sign, and a shortened journal does not pass", () => {
  const { journal } = morning();
  const ours = keysFrom("ours");
  const signature = journal.sign(ours.privateKey);
  assert.ok(journal.verify(signature, ours.publicKey));
  assert.ok(!journal.verify(journal.sign(keysFrom("theirs").privateKey), ours.publicKey));
  assert.ok(!Journal.from(journal.entries.slice(0, -1)).verify(signature, ours.publicKey));
  assert.ok(!journal.verify("", ours.publicKey));
});

test("an amount in an email needs a reason, however it is written", () => {
  const { gw } = desk();
  const total = gw.record("mail", "Accounts", { document: "price-list", key: "total", label: "the order total", value: 1250, quote: "P-40 Booster pump: € 1.250" });
  const date = gw.record("mail", "Accounts", { document: "order-marina", key: "date", label: "the delivery date", value: "Friday 8 January", quote: "by Friday 8 January" });
  const mail = (subject: string, because: string[]) => gw.act("mail", "Accounts", "send_email", { customer: "marina", subject, body: "Delivery by Friday 8 January, 4 pumps." }, because);
  for (const made of ["Order total: $1,500.00", "Your total is 1500 euros", "Total EUR 1.500,00"]) assert.throws(() => mail(made, [date.id]), /none of the reasons you gave/, made);
  assert.throws(() => mail("Total: €1,250.00", [date.id]), /none of the reasons you gave/, "the right amount still needs its reason");
  assert.equal(gw.world.rows("emails").length, 0);
  for (const right of ["Total: €1,250.00", "Total: € 1.250,00", "It comes to 1250 EUR.", "Your order is being checked"]) mail(right, [total.id, date.id]);
  assert.equal(gw.world.rows("emails").length, 4);
});
