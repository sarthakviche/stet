import { randomUUID } from "node:crypto";
import { type Gateway, Refusal } from "../core/gateway.ts";
import { type Args, TOOLS } from "../core/tools.ts";
import type { Json } from "../core/types.ts";
import { describe } from "../agents/model.ts";
import type { Handler } from "./http.ts";
import { holds } from "./tokens.ts";

const AGENT = "Guest";
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

const text = (about: string) => ({ type: "string", description: about });
const object = (properties: Record<string, object>) => ({ type: "object", properties, required: Object.keys(properties) });

/** Ways to learn something. Nothing here, or in the actions, can correct a fact or approve a repair: that is for a person. */
const LEARNING = [
  { name: "list_documents", description: "List the documents in the company inbox.", inputSchema: { type: "object", properties: {} } },
  { name: "read_document", description: "Read a document. To use a value from it, record it with record_fact.", inputSchema: object({ document: text("Document name") }) },
  {
    name: "record_fact",
    description: "Lift one value out of a document, with the exact words it came from. Returns a fact id to give as a reason.",
    inputSchema: object({ document: text("Document name"), key: text("Short name for the value, such as cost:P-40"), label: text("What it is, in plain words"), value: { type: ["number", "string"] }, quote: text("The exact words in the document") }),
  },
  { name: "look_up", description: "Read one value from the company database. Returns a fact id.", inputSchema: object({ table: text("products or customers"), id: text("Row id"), column: text("Column name") }) },
  { name: "my_facts", description: "List the facts you can still rely on. Corrected facts show up here with their right value.", inputSchema: { type: "object", properties: {} } },
];

class RpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
}

/** Lets any outside agent work through the gateway, under the same rules as the built-in ones. */
export function mcpHandler(gw: () => Gateway, token: string): Handler {
  const sessions = new Set<string>();

  function call(ctx: string, name: string, input: Args): string {
    const g = gw();
    const show = (f: { id: string; label: string; value: Json }) => `${f.id}: ${f.label} = ${JSON.stringify(f.value)}`;
    const str = (k: string) => (typeof input[k] === "string" ? input[k] : "");
    switch (name) {
      case "list_documents":
        return Object.entries(g.setting.documents).map(([id, d]) => `${id}: ${d.subject} (from ${d.from})`).join("\n");
      case "read_document": {
        const doc = g.setting.documents[str("document")];
        if (!doc) throw new Refusal(`There is no document "${str("document")}".`);
        return `From: ${doc.from}\nSubject: ${doc.subject}\n\n${doc.body}`;
      }
      case "record_fact": {
        const { value = null } = input;
        if (typeof value !== "number" && typeof value !== "string") throw new Refusal("The value must be a number or text.");
        return show(g.record(ctx, AGENT, { document: str("document"), key: str("key"), label: str("label"), value, quote: str("quote") }));
      }
      case "look_up":
        if (!["products", "customers"].includes(str("table"))) throw new Refusal("You can look up products and customers.");
        return show(g.read(ctx, AGENT, str("table"), str("id"), str("column"), `the ${str("column")} of ${str("id")}`));
      case "my_facts": {
        const bad = g.tainted();
        const good = [...g.seen(ctx)].filter((id) => !bad.has(id)).map((id) => g.journal.facts.get(id)!);
        return good.length ? good.map(show).join("\n") : "You have not recorded or looked up anything yet.";
      }
      default: {
        const { because, ...args } = input;
        const { created } = g.act(ctx, AGENT, name, args, Array.isArray(because) ? because.map(String) : []);
        return created ? `Done. Created ${created}.` : "Done.";
      }
    }
  }

  return async (request) => {
    const reply = (id: unknown, body: object, headers: Record<string, string> = {}, status = 200) =>
      Response.json({ jsonrpc: "2.0", id, ...body }, { status, headers });
    if (!holds(request, token)) return new Response("An agent token is needed.", { status: 401, headers: { "www-authenticate": "Bearer" } });
    // Browsers send an Origin; agents do not. This keeps web pages from driving a local server.
    if (request.headers.has("origin")) return new Response("Not for browsers.", { status: 403 });
    const session = request.headers.get("mcp-session-id");
    if (request.method === "DELETE") {
      if (session) sessions.delete(session);
      return new Response(null, { status: 204 });
    }
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST, DELETE" } });

    let message: { id?: unknown; method?: string; params?: Record<string, unknown> };
    try {
      message = await request.json() as typeof message;
      if (!message || typeof message !== "object" || Array.isArray(message) || typeof message.method !== "string") throw new Error();
    } catch {
      return reply(null, { error: { code: -32700, message: "Send one JSON-RPC message." } }, {}, 400);
    }
    const { id, method, params = {} } = message;

    if (method === "initialize") {
      const fresh = randomUUID();
      sessions.add(fresh);
      const asked = String(params.protocolVersion);
      return reply(id, {
        result: {
          protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: "stet", version: "1.0.0" },
          instructions: "Act for Harbour Pumps through these tools. Every action needs the ids of the facts it rests on. If a fact turns out to be wrong, a person corrects it and what rested on it is taken back.",
        },
      }, { "mcp-session-id": fresh });
    }
    if (!session || !sessions.has(session)) return reply(id ?? null, { error: { code: -32001, message: "Unknown session. Initialize first." } }, {}, session ? 404 : 400);
    if (id === undefined) return new Response(null, { status: 202 });

    try {
      if (method === "ping") return reply(id, { result: {} });
      if (method === "tools/list") {
        const actions = (gw().setting.rights[AGENT] ?? []).map((name) => {
          const { parameters, ...rest } = describe(name, TOOLS[name]!);
          return { ...rest, inputSchema: parameters };
        });
        return reply(id, { result: { tools: [...LEARNING, ...actions] } });
      }
      if (method === "tools/call") {
        try {
          const out = call(`guest/${session.slice(0, 8)}`, String(params.name), (params.arguments ?? {}) as Args);
          return reply(id, { result: { content: [{ type: "text", text: out }] } });
        } catch (error) {
          if (!(error instanceof Refusal)) throw error;
          return reply(id, { result: { isError: true, content: [{ type: "text", text: `Refused: ${error.message}` }] } });
        }
      }
      throw new RpcError(-32601, `There is no method "${method}".`);
    } catch (error) {
      if (error instanceof RpcError) return reply(id, { error: { code: error.code, message: error.message } });
      console.error(error);
      return reply(id, { error: { code: -32603, message: "Something went wrong." } });
    }
  };
}
