import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import type { Draft, Entry, Fact, Sealed } from "./types.ts";

const GENESIS = "0".repeat(64);

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const pairs = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${pairs.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function seal(entry: Entry, prev: string): Sealed {
  const hash = createHash("sha256").update(prev).update(canonical(entry)).digest("hex");
  return { ...entry, prev, hash } as Sealed;
}

export class JournalError extends Error {}

/**
 * Append-only list of everything the agents did. It is the only state Stet keeps:
 * the database can always be rebuilt from it (see World.replay).
 */
export class Journal {
  readonly entries: Sealed[] = [];
  readonly facts = new Map<string, Fact>();
  /** Called with each new entry before anything else sees it. If storing fails, the entry never happened. */
  store?: (entry: Sealed) => void;
  /** Called after each append, for streaming. */
  onAppend?: (entry: Sealed) => void;

  get head(): string {
    return this.entries.at(-1)?.hash ?? GENESIS;
  }

  append(draft: Draft): Sealed {
    const sealed = seal({ ...draft, seq: this.entries.length } as Entry, this.head);
    this.store?.(sealed);
    this.#take(sealed);
    this.onAppend?.(sealed);
    return sealed;
  }

  #take(entry: Sealed): void {
    this.entries.push(entry);
    if (entry.type === "fact") this.facts.set(entry.fact.id, entry.fact);
  }

  /** Rebuild from stored entries, checking every link of the chain. */
  static from(entries: Sealed[]): Journal {
    const journal = new Journal();
    entries.forEach((entry, i) => {
      if (!entry || typeof entry !== "object") throw new JournalError(`The journal was changed at entry ${i}.`);
      const { prev, hash, ...bare } = entry;
      if (bare.seq !== i || prev !== journal.head || seal(bare as Entry, prev).hash !== hash) {
        throw new JournalError(`The journal was changed at entry ${i}.`);
      }
      journal.#take(entry);
    });
    return journal;
  }

  fork(): Journal {
    const copy = new Journal();
    for (const entry of this.entries) copy.#take(entry);
    return copy;
  }

  /**
   * An Ed25519 signature over the head covers every entry, because each hash includes the one before.
   * Anyone holding the public key can check it without trusting, or running, this server.
   */
  sign(privateKey: KeyObject): string {
    return sign(null, Buffer.from(`stet:1:${this.entries.length}:${this.head}`), privateKey).toString("base64url");
  }

  verify(signature: string, publicKey: KeyObject): boolean {
    return verify(null, Buffer.from(`stet:1:${this.entries.length}:${this.head}`), publicKey, Buffer.from(signature, "base64url"));
  }
}

/** The same secret always gives the same key, so every server instance signs alike. */
export function keysFrom(secret: string): { privateKey: KeyObject; publicKey: KeyObject } {
  const seed = createHash("sha256").update(`stet journal key:${secret}`).digest();
  const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  const privateKey = createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
  return { privateKey, publicKey: createPublicKey(privateKey) };
}
