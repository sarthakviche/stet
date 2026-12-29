import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Journal } from "../core/journal.ts";
import type { Sealed } from "../core/types.ts";

/** Keeps a journal in a SQLite file. An entry is on disk before the action it describes is reported as done. */
export function openStore(file: string): Journal {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; CREATE TABLE IF NOT EXISTS journal (seq INTEGER PRIMARY KEY, entry TEXT NOT NULL) STRICT");
  const rows = db.prepare("SELECT entry FROM journal ORDER BY seq").all() as { entry: string }[];
  const journal = Journal.from(rows.map((r) => JSON.parse(r.entry) as Sealed));
  // Prepared on each use, which also keeps the connection referenced: a statement alone does not stop Node closing it.
  journal.store = (entry) => { db.prepare("INSERT INTO journal (seq, entry) VALUES (?, ?)").run(entry.seq, JSON.stringify(entry)); };
  return journal;
}

/** Secrets for a self-hosted server: taken from the environment, or made once and kept beside the journal. */
export function secretsIn(dir: string, env: Record<string, string | undefined>) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "secrets.json");
  const kept = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Record<string, string> : {};
  const get = (name: string) => env[name] || (kept[name] ??= randomBytes(24).toString("base64url"));
  const secrets = { signing: get("STET_SECRET"), person: get("STET_PERSON_TOKEN"), agent: get("STET_AGENT_TOKEN") };
  writeFileSync(file, JSON.stringify(kept, null, 2), { mode: 0o600 });
  return secrets;
}
