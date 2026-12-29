/**
 * Lets you drive Stet by hand as an outside agent, over MCP, with the official client.
 *   node --experimental-strip-types scripts/agent.ts <tool> '<json arguments>'
 * Needs STET_AGENT_TOKEN. The session is kept in a file so that calls belong to the same agent.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [name, args = "{}"] = process.argv.slice(2);
const kept = join(tmpdir(), "stet-agent-session");
const session = name && existsSync(kept) ? readFileSync(kept, "utf8") : undefined;
const transport = new StreamableHTTPClientTransport(new URL(process.env.STET_URL ?? "http://127.0.0.1:4173/mcp"), {
  requestInit: { headers: { authorization: `Bearer ${process.env.STET_AGENT_TOKEN}` } }, ...(session ? { sessionId: session } : {}),
});
const client = new Client({ name: "by hand", version: "1.0.0" });
await client.connect(transport as Parameters<Client["connect"]>[0]);
if (transport.sessionId) writeFileSync(kept, transport.sessionId);
if (!name) {
  for (const t of (await client.listTools()).tools) console.log(`${t.name}: ${t.description}`);
} else {
  const result = await client.callTool({ name, arguments: JSON.parse(args) as Record<string, unknown> });
  console.log((result.content as { text: string }[]).map((c) => c.text).join("\n"));
}
