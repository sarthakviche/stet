/**
 * Checks a downloaded journal without trusting Stet: this file imports nothing from it.
 *   node scripts/verify.mjs stet-journal.json [public-key.pem]
 * Get the key yourself from /api/key. Without it, the key inside the download is used, which proves less.
 */
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";

const [file, keyFile] = process.argv.slice(2);
if (!file) { console.error("Usage: node scripts/verify.mjs stet-journal.json [public-key.pem]"); process.exit(2); }
const { entries, signature, key } = JSON.parse(readFileSync(file, "utf8"));

const canonical = (v) => Array.isArray(v) ? `[${v.map(canonical)}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)}}` : JSON.stringify(v);

let head = "0".repeat(64);
entries.forEach(({ prev, hash, ...entry }, i) => {
  const right = createHash("sha256").update(head).update(canonical(entry)).digest("hex");
  if (prev !== head || hash !== right || entry.seq !== i) { console.error(`Entry ${i} was changed.`); process.exit(1); }
  head = hash;
});
const signed = Buffer.from(`stet:1:${entries.length}:${head}`);
if (!verify(null, signed, createPublicKey(keyFile ? readFileSync(keyFile) : key), Buffer.from(signature, "base64url"))) {
  console.error("The signature does not match."); process.exit(1);
}
const count = (type) => entries.filter((e) => e.type === type).length;
console.log(`${entries.length} entries, none changed, signature good${keyFile ? "" : " (key taken from the file itself)"}.`);
console.log(`${count("action")} actions, ${count("reverse")} reversed, ${count("person")} left to a person, ${count("refused")} refused.`);
