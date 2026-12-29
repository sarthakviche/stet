import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Gateway } from "../src/core/gateway.ts";
import { Journal } from "../src/core/journal.ts";
import type { Sealed } from "../src/core/types.ts";
import { HARBOUR } from "../src/agents/scenario.ts";
import { createApp } from "../src/server/app.ts";
import { forNode, type Handler } from "../src/server/http.ts";
import { mcpHandler } from "../src/server/mcp.ts";
import { openStore, secretsIn } from "../src/server/store.ts";

type Any = any; // eslint-disable-line -- replies are checked by the assertions

const post = (app: Handler, path: string, body: object, headers: Record<string, string> = {}) =>
  app(new Request(`http://stet.local${path}`, { method: "POST", body: JSON.stringify(body), headers }));

/** Read a streamed answer the way the page does. */
async function follow(response: Response, held: Sealed[] = []): Promise<{ entries: Sealed[]; signature: string; done?: Any; failed?: Any }> {
  assert.equal(response.status, 200, response.ok ? "" : await response.clone().text());
  const lines = (await response.text()).trim().split("\n").map((l) => JSON.parse(l) as Any);
  const last = lines.at(-1);
  const first = last.done?.first ? [last.done.first] : [];
  return { entries: [...held, ...first, ...lines.filter((l) => l.entry).map((l) => l.entry)], signature: (last.done ?? last.failed).signature, ...last };
}

const app = createApp({ secret: "test" });
const run = async () => follow(await post(app, "/api/run", {}));
const costOf = (entries: Sealed[]) => entries.flatMap((e) => (e.type === "fact" && e.fact.key === "price-list/cost:P-40" ? [e.fact.id] : [])).at(-1)!;

test("run, plan, apply and check over HTTP, with the browser holding the journal", async () => {
  const held = await run();
  assert.equal(held.done.summary.billed, 1125.11);
  const ask = { ...held, fact: costOf(held.entries), value: 1250 };
  const plan = await (await post(app, "/api/plan", ask)).json() as Any;
  assert.equal(plan.reverse.length, 10);
  const after = await follow(await post(app, "/api/apply", { ...ask, plan: plan.id }), held.entries);
  assert.equal(after.done.summary.billed, 9866.36);
  const check = await (await post(app, "/api/check", after)).json() as Any;
  assert.deepEqual(check.differences, []);
  assert.ok(check.compared > 25);
  assert.equal(check.person.length, 1);
  // A second click on an old plan does nothing.
  assert.equal((await post(app, "/api/apply", { ...after, fact: ask.fact, value: 1250, plan: plan.id })).status, 422);
});

test("a journal that was edited, cut short or signed elsewhere is refused", async () => {
  const held = await run();
  const ask = { fact: costOf(held.entries), value: 1250 };
  const edited = structuredClone(held.entries) as Any[];
  edited.find((e) => e.type === "action").sentence = "Nothing happened";
  const elsewhere = await follow(await post(createApp({ secret: "other" }), "/api/run", {}));
  for (const [entries, signature] of [[edited, held.signature], [held.entries.slice(0, -1), held.signature], [held.entries, "AAAA"], [elsewhere.entries, elsewhere.signature]]) {
    assert.equal((await post(app, "/api/plan", { entries, signature, ...ask })).status, 422);
  }
});

test("bad requests get a clear answer, not a crash", async () => {
  const held = await run();
  const status = async (path: string, body: object) => (await post(app, path, body)).status;
  assert.equal(await status("/api/plan", {}), 400);
  assert.equal(await status("/api/plan", { ...held, fact: 7 }), 400);
  assert.equal(await status("/api/plan", { ...held, fact: "f999", value: 1 }), 422);
  assert.equal(await status("/api/plan", { entries: [null], signature: "x" }), 422);
  assert.equal(await status("/api/apply", { ...held, fact: costOf(held.entries), value: 1250, plan: "old" }), 409);
  assert.equal(await status("/api/run", { agents: "model" }), 409);
  assert.equal(await status("/api/nothing", {}), 404);
  assert.equal((await app(new Request("http://stet.local/api/run", { method: "POST", body: "{" }))).status, 400);
  assert.equal((await app(new Request("http://stet.local/api/run", { method: "POST", body: "x".repeat(2_000_000) }))).status, 413);
});

/** A self-hosted Stet on a real port, with its journal in a file. */
async function selfHosted(work: (at: { url: string; file: string; gw: Gateway; app: Handler }) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "stet-"));
  const file = join(dir, "journal.db");
  const gw = new Gateway(HARBOUR, { mode: "outside" }, openStore(file));
  const live = createApp({ secret: "test", live: { gw, personToken: "person" } });
  const mcp = mcpHandler(() => gw, "agent");
  const server = createServer(forNode((r) => (new URL(r.url).pathname === "/mcp" ? mcp(r) : live(r))));
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  try {
    await work({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, file, gw, app: live });
  } finally {
    server.closeAllConnections();
    server.close();
    try { rmSync(dir, { recursive: true }); } catch { /* Windows keeps an open database file */ }
  }
}

async function connect(url: string, token = "agent") {
  const client = new Client({ name: "test agent", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }) as Any);
  const use = async (name: string, args: object = {}) => {
    const result = await client.callTool({ name, arguments: args as Any }) as Any;
    return { ok: !result.isError, text: result.content[0].text as string };
  };
  return { client, use };
}

test("an outside agent works through MCP, and a person repairs what it did", async () => {
  await selfHosted(async ({ url, app: live, file }) => {
    const { client, use } = await connect(url);
    const { tools } = await client.listTools();
    assert.ok(tools.some((t) => t.name === "set_cost"));
    assert.ok(!tools.some((t) => /deposit|apply|correct|repair/.test(t.name)), "no money transfers, no approving its own repair");

    const fact = await use("record_fact", { document: "price-list", key: "cost:P-40", label: "the cost of a booster pump", value: 1.25, quote: "P-40 Booster pump: € 1.250" });
    const id = fact.text.split(":")[0]!;
    assert.match((await use("set_cost", { product: "P-40", cost: 1.25, because: [] })).text, /Say which facts/);
    assert.ok((await use("set_cost", { product: "P-40", cost: 1.25, because: [id] })).ok);
    assert.match((await use("pay_deposit", { purchase_order: "PO-101", amount: 1, because: [id] })).text, /not allowed/);

    const person = { authorization: "Bearer person" };
    const ask = { live: true, fact: id, value: 1250 };
    const plan = await (await post(live, "/api/plan", ask, person)).json() as Any;
    assert.equal(plan.foreseen, false);
    await follow(await post(live, "/api/apply", { ...ask, plan: plan.id }, person));

    assert.match((await use("set_cost", { product: "P-40", cost: 1.25, because: [id] })).text, /turned out to be wrong/);
    const facts = (await use("my_facts")).text;
    assert.match(facts, /= 1250$/m);
    assert.ok((await use("set_cost", { product: "P-40", cost: 1250, because: [facts.split(":")[0]] })).ok);

    const reopened = new Gateway(HARBOUR, { mode: "outside" }, openStore(file));
    assert.equal(reopened.world.row("products", "P-40")?.cost, 1250, "all of it is on disk");
    await client.close();
  });
});

test("an agent's token cannot plan or apply a repair, and a person's cannot act as an agent", async () => {
  await selfHosted(async ({ url, app: live }) => {
    for (const path of ["/api/plan", "/api/apply", "/api/resume", "/api/check"]) {
      assert.equal((await post(live, path, { live: true, fact: "f1", value: 1 }, { authorization: "Bearer agent" })).status, 403);
      assert.equal((await post(live, path, { live: true, fact: "f1", value: 1 })).status, 403);
    }
    await assert.rejects(connect(url, "person"));
    assert.equal((await fetch(`${url}/mcp`, { method: "POST", body: "{}", headers: { authorization: "Bearer agent", origin: "http://evil.example" } })).status, 403);
  });
});

test("if an entry cannot be stored, the action is not reported as done", () => {
  const journal = new Journal();
  const gw = new Gateway(HARBOUR, {}, journal);
  const length = journal.entries.length;
  const full = () => { throw new Error("disk full"); };
  journal.store = full;
  assert.throws(() => gw.record("job", "Intake", { document: "price-list", key: "x", label: "x", value: 1, quote: "P-40" }), /disk full/);
  assert.equal(journal.entries.length, length);
  delete journal.store;
  const fact = gw.record("job", "Pricing", { document: "price-list", key: "x", label: "x", value: 1, quote: "P-40" });
  journal.store = full;
  assert.throws(() => gw.act("job", "Pricing", "set_cost", { product: "P-40", cost: 1 }, [fact.id]), /disk full/);
  assert.equal(gw.world.row("products", "P-40")?.cost, null, "and the change is rolled back");
});

test("secrets are made once and kept", () => {
  const dir = mkdtempSync(join(tmpdir(), "stet-"));
  const first = secretsIn(dir, {});
  assert.deepEqual(secretsIn(dir, {}), first);
  assert.notEqual(first.person, first.agent);
  assert.equal(secretsIn(dir, { STET_AGENT_TOKEN: "mine" }).agent, "mine");
  rmSync(dir, { recursive: true });
});

test("a downloaded journal can be checked by a script that shares no code with Stet", async () => {
  const dir = mkdtempSync(join(tmpdir(), "stet-"));
  const held = await run();
  const key = await (await app(new Request("http://stet.local/api/key"))).text();
  const check = (journal: object) => {
    writeFileSync(join(dir, "j.json"), JSON.stringify(journal));
    writeFileSync(join(dir, "k.pem"), key);
    return spawnSync(process.execPath, ["scripts/verify.mjs", join(dir, "j.json"), join(dir, "k.pem")], { encoding: "utf8" });
  };
  const good = { entries: held.entries, signature: held.signature };
  assert.match(check(good).stdout, /none changed, signature good/);
  const edited = structuredClone(good) as Any;
  edited.entries[40].agent = "Someone else";
  assert.match(check(edited).stderr, /Entry 40 was changed/);
  assert.match(check({ ...good, entries: good.entries.slice(0, -1) }).stderr, /signature does not match/);
  rmSync(dir, { recursive: true });
});
