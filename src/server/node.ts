import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Gateway } from "../core/gateway.ts";
import { modelFromEnv } from "../agents/model.ts";
import { HARBOUR } from "../agents/scenario.ts";
import { createApp } from "./app.ts";
import { forNode } from "./http.ts";
import { mcpHandler } from "./mcp.ts";
import { openStore, secretsIn } from "./store.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4", ".txt": "text/plain; charset=utf-8",
};

const port = Number(process.env.PORT ?? 4173);
const host = process.env.HOST ?? "127.0.0.1";
const data = resolve(process.env.STET_DATA ?? "data");
const pages = fileURLToPath(new URL("./static", import.meta.url));

const secrets = secretsIn(data, process.env);
const gw = new Gateway(HARBOUR, { mode: "outside" }, openStore(join(data, "journal.db")));
const app = createApp({ secret: secrets.signing, model: modelFromEnv(process.env), live: { gw, personToken: secrets.person } });
const mcp = mcpHandler(() => gw, secrets.agent);

const NAMED: Record<string, string> = { "/": "/index.html", "/app": "/app.html", "/app/": "/app.html" };

async function page(pathname: string): Promise<Response> {
  const file = resolve(pages, `.${NAMED[pathname] ?? decodeURIComponent(pathname)}`);
  if (!file.startsWith(pages + sep)) return new Response("Not found", { status: 404 });
  try {
    return new Response(await readFile(file), { headers: { "content-type": TYPES[extname(file)] ?? "application/octet-stream" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

createServer(forNode(async (request) => {
  const { pathname } = new URL(request.url);
  if (pathname === "/mcp") return mcp(request);
  if (pathname.startsWith("/api/")) return app(request);
  return page(pathname);
})).listen(port, host, () => {
  console.log(`Stet is at http://${host}:${port}`);
  console.log(`Agents connect to http://${host}:${port}/mcp. Tokens for agents and for people are in ${join(data, "secrets.json")}`);
});
