import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { brokenRules } from "../src/core/audit.ts";
import { Gateway } from "../src/core/gateway.ts";
import { applyRepair, planRepair } from "../src/core/repair.ts";
import { type ModelConfig, modelFromEnv, runModel } from "../src/agents/model.ts";
import { HARBOUR } from "../src/agents/scenario.ts";
import { byKey } from "./helpers.ts";

type Any = any; // eslint-disable-line -- the provider's format

/**
 * A stand-in for a model provider, on a real port. It is a script, not a model: it answers in the provider's
 * format, forgets a reason now and then, and is sometimes busy. It tests the plumbing, not how clever a model is.
 */
function think(brief: string, replies: string[]): { name: string; args: Any }[] {
  const facts = [...brief.matchAll(/^(f\d+): (.+) = (.+)$/gm)].concat(replies.flatMap((r) => [...r.matchAll(/^(f\d+): (.+) = (.+)$/gm)]))
    .map(([, id, label, value]) => ({ id: id!, label: label!, value: JSON.parse(value!) }));
  const find = (label: RegExp) => facts.findLast((f) => label.test(f.label));
  const all = (label: RegExp) => facts.filter((f) => label.test(f.label));
  const has = (sentence: string) => brief.includes(`- ${sentence}`);
  const ids = (...list: (Any)[]) => list.filter(Boolean).map((f) => f.id);
  const round = (n: number) => Math.round(n * 100) / 100;
  const forgot = replies.some((r) => r.startsWith("Refused"));
  const steps: { name: string; args: Any }[] = [];

  let m = /cost of product (\S+),/.exec(brief);
  if (m) {
    const cost = find(/the cost of/), markup = find(/markup/);
    const price = round(cost!.value * (1 + markup!.value));
    if (!has("Set the cost")) steps.push({ name: "set_cost", args: { product: m[1], cost: cost!.value, because: forgot ? ids(cost) : ids(markup) } });
    if (!has("Set the price")) steps.push({ name: "set_price", args: { product: m[1], price, because: ids(cost, markup) } });
    return forgot && replies.length === 2 ? steps.slice(0, 1) : replies.length ? [] : steps;
  }
  if (replies.length && !/look_up|Bill customer/.test(brief)) return [];
  if ((m = /after product (\S+)\./.exec(brief))) {
    const count = find(/shelf count/)!, cost = find(/the cost of/)!, orders = all(/ordered$/);
    if (!has("Recorded")) steps.push({ name: "set_stock", args: { product: m[1], on_hand: count.value, because: ids(count) } });
    for (const o of orders) {
      const customer = /Marina/.test(o.label) ? "marina" : /Alder/.test(o.label) ? "alder" : "baths";
      if (!brief.includes("- Reserved")) steps.push({ name: "reserve_stock", args: { product: m[1], customer, qty: o.value, because: ids(o) } });
    }
    const short = orders.reduce((t, o) => t + o.value, 0) - count.value;
    if (short > 0 && !has("Ordered")) steps.push({ name: "raise_purchase_order", args: { supplier: "Nordwerk GmbH", product: m[1], qty: short, total: round(short * cost.value), because: ids(count, cost, ...orders) } });
    if (short <= 0 && !has("Enough")) steps.push({ name: "no_action", args: { decision: "Enough on the shelf", because: ids(count, ...orders) } });
    return steps;
  }
  if ((m = /Bill customer (\S+)\./.exec(brief))) {
    const orders = all(/ordered$/).map((f) => ({ ...f, code: /pump/.test(f.label) ? "P-40" : /valve/.test(f.label) ? "V-12" : "H-8" }));
    const looked = replies.filter((r) => / = /.test(r)).length;
    if (!looked) return [...orders.map((o) => ({ name: "look_up", args: { table: "products", id: o.code, column: "price" } })), { name: "look_up", args: { table: "customers", id: m![1], column: "credit_limit" } }];
    const prices = orders.map((o) => find(new RegExp(`price of ${o.code}$`))!), limit = find(/credit limit/)!;
    const lines = orders.map((o, i) => ({ product: o.code, qty: o.value, price: prices[i]!.value }));
    const total = round(lines.reduce((t, l) => t + l.qty * l.price, 0));
    const because = ids(...orders, ...prices, limit);
    const quote = replies.map((r) => /Created (Q-\d+)/.exec(r)?.[1]).find(Boolean);
    if (!quote) return [{ name: "create_quote", args: { customer: m[1], lines, total, because } }];
    if (replies.some((r) => /Created (INV|HOLD)/.test(r))) return [];
    return [total > limit.value ? { name: "hold_order", args: { customer: m[1], total, reason: "over the credit limit", because } } : { name: "issue_invoice", args: { customer: m[1], quote, total, because } }];
  }
  if (/supplier deposit/.test(brief)) {
    const rate = find(/deposit rate/)!;
    return all(/^the purchase order for/).flatMap((po) => {
      const total = find(new RegExp(`total for ${/for (\S+)$/.exec(po.label)![1]}$`))!;
      const amount = round(total.value * rate.value);
      return brief.includes(`on ${po.value}`) ? [] : [{ name: "pay_deposit", args: { purchase_order: po.value, amount, because: ids(po, total, rate) } }];
    });
  }
  m = /after customer (\S+)\./.exec(brief)!;
  const total = find(/order total/)!, outcome = find(/what happened/)!, date = find(/delivery date/)!;
  if (!has("Emailed")) steps.push({ name: "send_email", args: { customer: m[1], subject: `Your order: €${total.value}`, body: `It is ${outcome.value}.`, because: ids(total, outcome) } });
  if (!has("Noted")) steps.push({ name: "add_note", args: { customer: m[1], body: `Deliver by ${date.value}`, because: ids(date) } });
  return steps;
}

async function standIn(work: (config: ModelConfig, seen: { busy: number; keys: Set<string>; asked: Any[]; atOnce: number }) => Promise<void>, fail?: (n: number) => { status: number; body: object } | undefined) {
  const seen = { busy: 0, keys: new Set<string>(), asked: [] as Any[], atOnce: 0 };
  let n = 0, open = 0;
  const server = createServer(async (req, res) => {
    seen.atOnce = Math.max(seen.atOnce, ++open);
    res.on("finish", () => open--);
    let raw = "";
    for await (const part of req) raw += part;
    await new Promise((done) => setTimeout(done, 5)); // Long enough for requests to overlap.
    seen.keys.add(req.headers.authorization ?? "");
    const send = (status: number, body: object, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
    n++;
    const failure = fail?.(n);
    if (failure) return send(failure.status, failure.body);
    if (n === 3) { seen.busy++; return send(429, {}, { "retry-after": "0.01" }); }
    const { messages } = JSON.parse(raw) as Any;
    seen.asked.push(...messages);
    const calls = think(messages[1].content, messages.filter((x: Any) => x.role === "tool").map((x: Any) => x.content));
    send(200, { usage: { total_tokens: 10 }, choices: [{ message: { role: "assistant", content: calls.length ? null : "done", ...(calls.length ? { tool_calls: calls.map((c, i) => ({ id: `c${n}-${i}`, type: "function", extra_content: { signature: "s" }, function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) } }] });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  try {
    await work({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, key: "k", name: "stand-in" }, seen);
  } finally { server.closeAllConnections(); server.close(); }
}

test("model agents: run, get refused, retry, and redo only what a correction reaches", async () => {
  await standIn(async (config, seen) => {
    const gw = new Gateway(HARBOUR, { mode: "model" });
    const usage = await runModel(gw, config);
    assert.deepEqual(usage.unfinished, []);
    assert.ok(usage.refused >= 3, "forgotten reasons are refused");
    assert.equal(seen.busy, 1, "a busy provider is asked again");
    assert.deepEqual([...seen.keys], ["Bearer k"]);
    assert.equal(gw.world.row("products", "P-40")?.price, 1.75);
    assert.equal(gw.world.rows("invoices").length, 3);

    const fact = byKey(gw, "price-list/cost:P-40").id;
    const plan = await planRepair(gw, fact, 1250);
    assert.equal(plan.foreseen, false);
    assert.equal(plan.reverse.length, 10);
    assert.ok(plan.check.length > 0, "work done next to the wrong fact goes to a person");
    const before = gw.actions().length;
    await applyRepair(gw, await planRepair(gw, fact, 1250, undefined, { keep: plan.check.map((c) => c.action) }), async (g) => { await runModel(g, config, { redo: true }); });
    assert.equal(gw.world.row("products", "P-40")?.price, 1750);
    assert.equal(gw.world.rows("holds")[0]?.customer, "marina");
    assert.equal(gw.actions().length - before, 10, "nothing that still stands is done twice");
    assert.deepEqual(brokenRules(gw), []);
  });
});

test("a provider that rejects the key stops the run with a clear message", async () => {
  await standIn(async (config) => {
    await assert.rejects(runModel(new Gateway(HARBOUR, { mode: "model" }), config), /model service failed \(status 401\)/);
  }, () => ({ status: 401, body: { error: "bad key" } }));
});

const signed = (messages: Any[]) => messages.some((m) => m.tool_calls?.some((c: Any) => c.extra_content));

test("when the first provider runs out partway, the second finishes the run", async () => {
  await standIn(async (second, seenBySecond) => {
    await standIn(async (first, seenByFirst) => {
      const gw = new Gateway(HARBOUR, { mode: "model" });
      const usage = await runModel(gw, { ...first, key: "secret-1", name: "first", next: { ...second, key: "secret-2", name: "second", inTurn: true } });
      assert.deepEqual(usage.models, ["first", "second"]);
      assert.deepEqual([...seenBySecond.keys], ["Bearer secret-2"]);
      assert.deepEqual(usage.unfinished, []);
      assert.ok(seenByFirst.atOnce > 1);
      assert.equal(seenBySecond.atOnce, 1, "jobs take turns on a provider with a small limit");
      assert.equal(gw.world.rows("invoices").length, 3);
      assert.deepEqual(brokenRules(gw), []);
      assert.ok(signed(seenByFirst.asked), "the first provider gets its own answers back untouched");
      assert.ok(seenBySecond.asked.some((m) => m.tool_calls), "a job moved over partway");
      assert.ok(!signed(seenBySecond.asked), "the second is not sent the first one's extras");
      assert.ok(!JSON.stringify(usage).includes("secret"), "usage goes to the page, so it holds no key");
    }, (n) => (n > 6 ? { status: 429, body: [{ error: { details: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] } }] } : undefined));
  });
});

test("a limit counted per minute is waited out, not passed on", async () => {
  await standIn(async (config) => {
    const usage = await runModel(new Gateway(HARBOUR, { mode: "model" }), { ...config, name: "first", next: { ...config, url: "http://127.0.0.1:9", name: "second" } });
    assert.deepEqual(usage.models, ["first"]);
  }, (n) => (n > 4 && n < 9 ? { status: 429, body: [{ error: { details: [{ quotaId: "GenerateRequestsPerMinute", retryDelay: "0.01s" }] } }] } : undefined));
});

test("keys in the environment decide who is asked first", () => {
  assert.equal(modelFromEnv({ GEMINI_API_KEY: "", GROQ_API_KEY: "" }), undefined);
  assert.equal(modelFromEnv({ GEMINI_API_KEY: "a" })?.next, undefined);
  assert.equal(modelFromEnv({ GROQ_API_KEY: "b" })?.name, "openai/gpt-oss-120b");
  const both = modelFromEnv({ GEMINI_API_KEY: "a", GROQ_API_KEY: "b" });
  assert.deepEqual([both?.key, both?.next?.key], ["a", "b"]);
});
