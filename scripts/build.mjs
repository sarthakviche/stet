/** Builds the page and the server into dist/. With --vercel it also writes .vercel/output, ready to deploy. */
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const server = { bundle: true, platform: "node", target: "node22", format: "esm", logLevel: "warning" };
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/static", { recursive: true });
cpSync("web/fonts", "dist/static/fonts", { recursive: true });
for (const file of ["index.html", "style.css", "favicon.svg"]) cpSync(`web/${file}`, `dist/static/${file}`);
// The app is at /app. The landing page is at /, and without it / opens the app as well.
cpSync("web/index.html", "dist/static/app.html");
const landing = "brand/landing/site";
if (existsSync(landing)) cpSync(landing, "dist/static", { recursive: true });
else console.warn(`No landing page in ${landing}, so / opens the app.`);
await Promise.all([
  build({ entryPoints: ["web/app.ts"], outfile: "dist/static/app.js", bundle: true, format: "esm", target: "es2022", minify: true, logLevel: "warning" }),
  build({ ...server, entryPoints: ["src/server/node.ts"], outfile: "dist/server.mjs" }),
]);

if (process.argv.includes("--vercel")) {
  const out = ".vercel/output";
  rmSync(out, { recursive: true, force: true });
  const fn = `${out}/functions/api.func`;
  mkdirSync(fn, { recursive: true });
  cpSync("dist/static", `${out}/static`, { recursive: true });
  await build({ ...server, entryPoints: ["src/server/vercel.ts"], outfile: `${fn}/index.mjs` });
  // The signing secret is made on this machine once, kept out of git, and given only to the function.
  const kept = ".env.signing";
  if (!existsSync(kept)) writeFileSync(kept, randomBytes(32).toString("base64url"), { mode: 0o600 });
  writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({
    runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, supportsResponseStreaming: true,
    maxDuration: 300, environment: { STET_SECRET: readFileSync(kept, "utf8") },
  }));
  const headers = {
    "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin",
  };
  writeFileSync(`${out}/config.json`, JSON.stringify({
    version: 3,
    routes: [
      { src: "/(.*)", headers, continue: true },
      { src: "/fonts/(.*)", headers: { "cache-control": "public, max-age=31536000, immutable" }, continue: true },
      { src: "/api/(.*)", dest: "/api" },
      { src: "/app/?", dest: "/app.html" },
      { handle: "filesystem" },
      { src: "/(.*)", status: 404, dest: "/index.html" },
    ],
  }));
}
