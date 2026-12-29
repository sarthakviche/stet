import { type Options, Gateway, Refusal } from "../core/gateway.ts";
import { Journal, JournalError, keysFrom } from "../core/journal.ts";
import { applyRepair, type Plan, planRepair, resumeRepair, type Rerun, why } from "../core/repair.ts";
import { billed, brokenRules, compare, netState, residue } from "../core/audit.ts";
import type { Json, Sealed } from "../core/types.ts";
import { runRules } from "../agents/rules.ts";
import { HARBOUR } from "../agents/scenario.ts";
import type { Handler } from "./http.ts";
import { holds } from "./tokens.ts";
import { type ModelConfig, runModel } from "../agents/model.ts";

/** A company journal kept on this server, which outside agents add to. Only a self-hosted Stet has one. */
export interface Live { gw: Gateway; personToken: string }
export interface AppOptions { secret: string; model?: ModelConfig | undefined; live?: Live }

/** A morning's work as the browser holds it. The server keeps nothing between requests. */
interface Held { entries: Sealed[]; signature: string }

const MAX_BODY = 1_500_000;
/** A public page with a model key behind it needs a ceiling. Counted per server process. */
const MODEL_RUNS_PER_HOUR = 20;
const rulesRerun: Rerun = (gw) => runRules(gw, { redo: true });

class BadRequest extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

const ids = (list: unknown): string[] => (Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);

/** Totals the page shows above the list. All of them are counted from the journal, never typed in. */
function summary(gw: Gateway) {
  const last = gw.journal.entries.findLast((e) => e.type === "retract");
  const since = last?.seq ?? Infinity;
  const count = (test: (e: Sealed) => boolean) => gw.journal.entries.filter((e) => e.seq > since && test(e)).length;
  const { left, person } = residue(gw);
  return {
    billed: billed(gw),
    actions: gw.actions().length,
    reversed: count((e) => e.type === "reverse"),
    redone: count((e) => e.type === "action"),
    left, person,
    broken: brokenRules(gw),
  };
}

export function createApp({ secret, model, live }: AppOptions): Handler {
  const keys = keysFrom(secret);
  const modelRuns: number[] = [];
  const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();

  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

  /** Sends each entry as it happens, then the signature and totals. One JSON object per line. */
  function stream(gw: Gateway, work: () => Promise<object | void>): Response {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      async start(controller) {
        const send = (line: object) => controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        gw.journal.onAppend = (entry) => send({ entry });
        try {
          const extra = await work();
          delete gw.journal.onAppend;
          send({ done: { signature: gw.journal.sign(keys.privateKey), summary: summary(gw), ...extra } });
        } catch (error) {
          // What was already done is signed too, so the browser can hand it back and carry on.
          if (!(error instanceof Refusal)) console.error(error);
          send({ failed: { message: error instanceof Refusal ? error.message : "Something went wrong on our side. Your journal is safe; try again.", signature: gw.journal.sign(keys.privateKey) } });
        }
        delete gw.journal.onAppend;
        controller.close();
      },
    });
    return new Response(body, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
  }

  async function read(request: Request): Promise<Record<string, unknown>> {
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) throw new BadRequest("That is too large.", 413);
    const text = await request.text();
    if (text.length > MAX_BODY) throw new BadRequest("That is too large.", 413);
    try {
      const body: unknown = JSON.parse(text || "{}");
      if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
    } catch { /* handled below */ }
    throw new BadRequest("Send a JSON object.");
  }

  function countModelRun(): void {
    const now = Date.now();
    while (modelRuns.length && modelRuns[0]! < now - 3_600_000) modelRuns.shift();
    if (modelRuns.length >= MODEL_RUNS_PER_HOUR) throw new BadRequest("The live model is busy. Try again within the hour, or use the rule-based agents.", 429);
    modelRuns.push(now);
  }

  /** The company journal answers only to a person's token. An agent's token does not open it. */
  function openLive(request: Request): Gateway {
    if (!live) throw new BadRequest("This server keeps no journal of its own.", 404);
    if (!holds(request, live.personToken)) throw new BadRequest("Only a person can do this. Use the person's token.", 403);
    return live.gw;
  }

  /** Rebuild a morning from what the browser sent, refusing anything this server did not sign. */
  function open(request: Request, body: Record<string, unknown>, options: Options = {}): Gateway {
    if (body.live === true) return openLive(request);
    const { entries, signature } = body as Partial<Held>;
    if (!Array.isArray(entries) || typeof signature !== "string" || !entries.length) throw new BadRequest("Send the journal and its signature.");
    const journal = Journal.from(entries);
    if (!journal.verify(signature, keys.publicKey)) throw new JournalError("This journal was not signed by this server, or was changed since.");
    const start = journal.entries[0]!;
    return new Gateway(HARBOUR, { ...options, mode: start.type === "start" ? start.mode : "rules" }, journal);
  }

  /** Rule-based agents can be tried out on a copy first. Model agents cost money and vary, so their redo is not previewed. */
  const byModel = (gw: Gateway) => gw.options.mode === "model";
  const byRules = (gw: Gateway) => gw.options.mode === "rules";
  const redoFor = (gw: Gateway): Rerun | undefined => {
    if (gw.options.mode === "outside") return undefined;
    if (!byModel(gw)) return rulesRerun;
    if (!model) throw new BadRequest("This run used model agents, and no model key is set here.", 409);
    return async (g) => { countModelRun(); await runModel(g, model, { redo: true }); };
  };

  async function plan(gw: Gateway, body: Record<string, unknown>): Promise<Plan> {
    if (typeof body.fact !== "string") throw new BadRequest("Name the fact that was wrong.");
    return planRepair(gw, body.fact, body.value as Json, byRules(gw) ? rulesRerun : undefined, { undo: ids(body.undo), keep: ids(body.keep) });
  }

  /** The same morning with every correction known from the start. */
  function cleanRun(gw: Gateway): Gateway {
    const right = new Map([...gw.journal.facts.values()].filter((f) => f.kind === "correction").map((f) => [f.key, f.value]));
    const clean = new Gateway(HARBOUR);
    runRules(clean, { overrides: right });
    return clean;
  }

  const routes: Record<string, (request: Request) => Promise<Response> | Response> = {
    "GET /api/health": () => json({ ok: true, model: model?.name ?? null, live: !!live }),
    "GET /api/live": (request) => {
      const gw = openLive(request);
      return json({ entries: gw.journal.entries, signature: gw.journal.sign(keys.privateKey), summary: summary(gw) });
    },
    "GET /api/key": () => new Response(publicKey, { headers: { "content-type": "application/x-pem-file" } }),
    "GET /api/documents": () => json(HARBOUR.documents),

    "POST /api/run": async (request) => {
      const { agents = "rules" } = await read(request);
      if (agents !== "rules" && agents !== "model") throw new BadRequest('"agents" must be "rules" or "model".');
      if (agents === "model" && !model) throw new BadRequest("No model key is set on this server.", 409);
      if (agents === "model") countModelRun();
      const gw = new Gateway(HARBOUR, { mode: agents });
      const first = gw.journal.entries[0]!;
      return stream(gw, async () => {
        const began = performance.now();
        const usage = agents === "model" ? await runModel(gw, model!, {}) : runRules(gw);
        return { first, took: Math.round(performance.now() - began), ...(usage ? { usage } : {}) };
      });
    },

    "POST /api/why": async (request) => {
      const body = await read(request);
      const gw = open(request, body);
      return json({ facts: why(gw, String(body.action)) });
    },

    "POST /api/plan": async (request) => {
      const body = await read(request);
      const gw = open(request, body);
      const found = await plan(gw, body);
      const seq = gw.journal.entries.find((e) => e.type === "fact" && e.fact.id === found.fact)!.seq;
      // What a restore to the moment before the mistake would have thrown away, for comparison.
      const since = gw.standing().filter((a) => a.seq > seq).length;
      if (!byRules(gw) || found.check.length) return json({ ...found, since });
      const copy = gw.fork();
      await applyRepair(copy, found, rulesRerun);
      return json({ ...found, since, billed: billed(copy) });
    },

    "POST /api/apply": async (request) => {
      const body = await read(request);
      const gw = open(request, body);
      const rerun = redoFor(gw);
      const agreed = await plan(gw, body);
      if (agreed.id !== body.plan) throw new BadRequest("The plan changed since you looked at it. Look again before applying.", 409);
      return stream(gw, () => applyRepair(gw, agreed, rerun));
    },

    "POST /api/resume": async (request) => {
      const gw = open(request, await read(request));
      return stream(gw, async () => ({ resumed: await resumeRepair(gw, redoFor(gw)) }));
    },

    "POST /api/check": async (request) => {
      const gw = open(request, await read(request));
      if (!byRules(gw)) return json({ exact: false, broken: brokenRules(gw), ...residue(gw) });
      const clean = cleanRun(gw);
      const here = netState(gw);
      return json({ exact: true, compared: here.length, differences: compare(here, netState(clean)), broken: brokenRules(gw), ...residue(gw) });
    },
  };

  return async (request) => {
    const { pathname } = new URL(request.url);
    const route = routes[`${request.method} ${pathname}`];
    try {
      if (!route) return json({ error: "There is nothing here." }, 404);
      return await route(request);
    } catch (error) {
      if (error instanceof BadRequest) return json({ error: error.message }, error.status);
      if (error instanceof JournalError || error instanceof Refusal) return json({ error: error.message }, 422);
      console.error(error);
      return json({ error: "Something went wrong on our side." }, 500);
    }
  };
}
