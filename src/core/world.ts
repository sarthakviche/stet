import { DatabaseSync } from "node:sqlite";
import type { Change, Entry, Json, Row } from "./types.ts";

const SCHEMA = `
create table products (id text primary key, name text not null, cost real, price real, on_hand integer not null, reserved integer not null default 0);
create table customers (id text primary key, name text not null, email text not null, credit_limit real not null);
create table quotes (id text primary key, customer text not null references customers(id), lines text not null, total real not null);
create table invoices (id text primary key, customer text not null references customers(id), quote text not null, total real not null, status text not null);
create table credit_notes (id text primary key, invoice text not null, total real not null);
create table holds (id text primary key, customer text not null references customers(id), total real not null, reason text not null);
create table reservations (id text primary key, customer text not null references customers(id), product text not null references products(id), qty integer not null);
create table purchase_orders (id text primary key, supplier text not null, product text not null references products(id), qty integer not null, total real not null, status text not null);
create table payments (id text primary key, supplier text not null, purchase_order text not null, amount real not null);
create table emails (id text primary key, customer text not null references customers(id), subject text not null, body text not null, status text not null);
create table notes (id text primary key, customer text not null references customers(id), body text not null);
`;

export const TABLES = [
  "products", "customers", "quotes", "invoices", "credit_notes", "holds",
  "reservations", "purchase_orders", "payments", "emails", "notes",
] as const;

const same = (a: Json | undefined, b: Json): boolean =>
  typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 : a === b;

/** The business's own database. Agents never touch it; only the gateway does. */
export class World {
  readonly db: DatabaseSync;
  #counters = new Map<string, number>();

  constructor(seed: Record<string, Row[]>) {
    this.db = new DatabaseSync(":memory:");
    this.db.exec(SCHEMA);
    for (const [table, rows] of Object.entries(seed)) for (const row of rows) this.#insert(table, row);
  }

  /** Rebuild the database by applying every change in the journal, in order. */
  static replay(seed: Record<string, Row[]>, entries: readonly Entry[]): World {
    const world = new World(seed);
    for (const entry of entries) if ("changes" in entry) world.apply(entry.changes);
    return world;
  }

  #column(table: string, column?: string): void {
    if (!(TABLES as readonly string[]).includes(table) || (column && !/^[a-z_]+$/.test(column))) {
      throw new Error(`Unknown table or column: ${table}.${column ?? ""}`);
    }
  }

  #insert(table: string, row: Row): void {
    this.#column(table);
    const columns = Object.keys(row);
    columns.forEach((c) => this.#column(table, c));
    this.db.prepare(`insert into ${table} (${columns.join(",")}) values (${columns.map(() => "?").join(",")})`)
      .run(...(Object.values(row) as (string | number | null)[]));
    const n = Number(/-(\d+)$/.exec(String(row.id))?.[1] ?? 0);
    const prefix = String(row.id).replace(/-\d+$/, "");
    this.#counters.set(prefix, Math.max(this.#counters.get(prefix) ?? 0, n));
  }

  nextId(prefix: string, start = 100): string {
    const next = Math.max(this.#counters.get(prefix) ?? 0, start) + 1;
    return `${prefix}-${next}`;
  }

  row(table: string, id: string): Row | undefined {
    this.#column(table);
    const row = this.db.prepare(`select * from ${table} where id = ?`).get(id) as Row | undefined;
    return row && { ...row };
  }

  rows(table: string): Row[] {
    this.#column(table);
    return (this.db.prepare(`select * from ${table} order by rowid`).all() as Row[]).map((r) => ({ ...r }));
  }

  /** All changes of one action land together or not at all. */
  apply(changes: readonly Change[]): void {
    if (!changes.length) return;
    this.db.exec("begin");
    try {
      for (const change of changes) this.#applyOne(change);
      this.db.exec("commit");
    } catch (error) {
      this.db.exec("rollback");
      throw error;
    }
  }

  #applyOne(change: Change): void {
    if (change.op === "insert") return this.#insert(change.table, change.row);
    if (change.op === "delete") {
      this.#column(change.table);
      this.db.prepare(`delete from ${change.table} where id = ?`).run(change.key);
      return;
    }
    this.#column(change.table, change.column);
    const { table, column, key } = change;
    const result = change.op === "add"
      ? this.db.prepare(`update ${table} set ${column} = ${column} + ? where id = ?`).run(change.by, key)
      : this.db.prepare(`update ${table} set ${column} = ? where id = ?`).run(change.after as string | number | null, key);
    if (result.changes !== 1) throw new Error(`${table} ${key} does not exist.`);
  }

  /** The changes that put the rows back, or the reason that would overwrite someone else's work. */
  inverse(changes: readonly Change[]): { changes: Change[] } | { conflict: string } {
    const back: Change[] = [];
    for (const change of [...changes].reverse()) {
      const row = this.row(change.table, change.key);
      if (!row) return { conflict: `${change.key} no longer exists` };
      if (change.op === "insert") {
        const edited = Object.keys(change.row).find((c) => !same(row[c], change.row[c]!));
        if (edited) return { conflict: `${change.key} ${edited} was edited after the agent created it` };
        back.push({ op: "delete", table: change.table, key: change.key, row: change.row });
        continue;
      }
      if (change.op === "delete") return { conflict: `${change.key} was deleted` };
      if (change.op === "add") back.push({ ...change, by: -change.by });
      else if (!same(row[change.column], change.after)) {
        return { conflict: `${change.key} ${change.column} was changed to ${row[change.column]} after the agent set it to ${change.after}` };
      } else back.push({ ...change, before: change.after, after: change.before });
    }
    return { changes: back };
  }
}
