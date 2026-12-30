import type { Sealed } from "../src/core/types.ts";

/** Checks a journal in the browser, with the browser's own cryptography. It shares no code with the server that signed it. */

const canonical = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object"
    ? `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(",")}}`
    : JSON.stringify(v);

const hex = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const bytes = (base64: string) => Uint8Array.from(atob(base64.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

export type Verdict = { good: true; entries: number } | { good: false; at?: number; why: string };

export async function verify(entries: readonly Sealed[], signature: string, pem: string): Promise<Verdict> {
  const text = new TextEncoder();
  let head = "0".repeat(64);
  for (const [i, { prev, hash, ...entry }] of entries.entries()) {
    const right = hex(await crypto.subtle.digest("SHA-256", text.encode(head + canonical(entry))));
    if (prev !== head || hash !== right || entry.seq !== i) return { good: false, at: i, why: `Entry ${i} was changed after it was written.` };
    head = hash;
  }
  const key = await crypto.subtle.importKey("spki", bytes(pem.replace(/-----[^-]+-----|\s/g, "")), "Ed25519", false, ["verify"]);
  const good = await crypto.subtle.verify("Ed25519", key, bytes(signature), text.encode(`stet:1:${entries.length}:${head}`));
  return good ? { good: true, entries: entries.length } : { good: false, why: "The entries fit together, but the signature is not this server's." };
}
