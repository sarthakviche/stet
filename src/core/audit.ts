import type { Gateway } from "./gateway.ts";
import { eur, type Line } from "./tools.ts";
import type { Json } from "./types.ts";

/** One line of what is true for the business right now, named so that two databases can be compared. */
export interface Standing { what: string; value: string }
export interface Difference { what: string; here: string | null; clean: string | null }

const money = (v: Json | undefined): string => (v === null || v === undefined ? "not set" : eur(Number(v)));

/**
 * What the business is left with: prices, stock, open orders and invoices, what customers last heard.
 * Ids are left out, because a repaired morning has used up more of them than a clean one.
 */
export function netState(gw: Gateway): Standing[] {
  const w = gw.world;
  const out: Standing[] = [];
  const seen = new Map<string, number>();
  const add = (what: string, value: string) => {
    const n = (seen.get(what) ?? 0) + 1;
    seen.set(what, n);
    out.push({ what: n > 1 ? `${what} (${n})` : what, value });
  };
  const handed = new Set(gw.journal.entries.flatMap((e) => (e.type === "person" ? [e.action] : [])));
  const leftOver = new Set(gw.actions().filter((a) => handed.has(a.id)).flatMap((a) => a.changes.flatMap((c) => (c.op === "insert" ? [c.key] : []))));
  const name = (id: Json | undefined) => String(w.row("customers", String(id))?.name ?? id);
  const goods = (id: Json | undefined) => String(w.row("products", String(id))?.name ?? id);
  const mine = (table: string) => w.rows(table).filter((r) => !leftOver.has(String(r.id)));

  for (const p of w.rows("products")) {
    add(`${p.name}, cost`, money(p.cost));
    add(`${p.name}, price`, money(p.price));
    add(`${p.name}, on the shelf`, String(p.on_hand));
    add(`${p.name}, reserved`, String(p.reserved));
  }
  for (const q of mine("quotes")) {
    const lines = JSON.parse(String(q.lines)) as Line[];
    add(`${name(q.customer)}, quote`, `${lines.map((l) => `${l.qty} × ${l.product} at ${eur(l.price)}`).join(", ")} = ${money(q.total)}`);
  }
  for (const i of mine("invoices")) if (i.status === "open") add(`${name(i.customer)}, open invoice`, money(i.total));
  for (const h of mine("holds")) add(`${name(h.customer)}, held for approval`, money(h.total));
  for (const r of mine("reservations")) add(`${name(r.customer)}, reserved ${goods(r.product)}`, String(r.qty));
  for (const o of mine("purchase_orders")) if (o.status === "open") add(`${goods(o.product)}, on order`, `${o.qty} for ${money(o.total)}`);
  for (const p of mine("payments")) add(`${p.supplier}, deposit paid for ${goods(w.row("purchase_orders", String(p.purchase_order))?.product)}`, money(p.amount));
  for (const m of mine("emails")) if (m.status === "sent") add(`${name(m.customer)}, last email`, String(m.subject));
  for (const n of mine("notes")) add(`${name(n.customer)}, note`, String(n.body));
  return out;
}

export function compare(here: Standing[], clean: Standing[]): Difference[] {
  const a = new Map(here.map((s) => [s.what, s.value]));
  const b = new Map(clean.map((s) => [s.what, s.value]));
  return [...new Set([...a.keys(), ...b.keys()])]
    .filter((what) => a.get(what) !== b.get(what))
    .map((what) => ({ what, here: a.get(what) ?? null, clean: b.get(what) ?? null }));
}

/** Traces a repair leaves behind. A clean run has none of these, so they are listed rather than hidden. */
export function residue(gw: Gateway): { left: string[]; person: { what: string; reason: string }[] } {
  const w = gw.world;
  const customer = (id: Json | undefined) => String(w.row("customers", String(id))?.name ?? id);
  const left = [
    ...w.rows("credit_notes").map((c) => `Credit note ${c.id} for ${money(c.total)} against ${c.invoice}`),
    ...w.rows("purchase_orders").filter((o) => o.status === "cancelled").map((o) => `${o.id} with ${o.supplier} was placed and cancelled`),
    ...w.rows("emails").filter((m) => m.status === "withdrawn").map((m) => `${customer(m.customer)} saw “${m.subject}” before the correction`),
  ];
  const byId = new Map(gw.actions().map((a) => [a.id, a]));
  const person = gw.journal.entries.flatMap((e) => (e.type === "person" ? [{ what: byId.get(e.action)!.sentence, reason: e.reason }] : []));
  return { left, person };
}

/** Rules that must hold whichever agents did the work. Returns the ones that are broken. */
export function brokenRules(gw: Gateway): string[] {
  const w = gw.world;
  const out: string[] = [];
  for (const p of w.rows("products")) {
    const reserved = w.rows("reservations").filter((r) => r.product === p.id).reduce((t, r) => t + Number(r.qty), 0);
    if (reserved !== p.reserved) out.push(`${p.name}: ${p.reserved} marked reserved, ${reserved} actually are.`);
  }
  for (const i of w.rows("invoices").filter((r) => r.status === "open")) {
    const quote = w.row("quotes", String(i.quote));
    if (!quote) out.push(`${i.id} is for a quote that no longer exists.`);
    else if (quote.total !== i.total) out.push(`${i.id} does not match ${quote.id}.`);
    const limit = Number(w.row("customers", String(i.customer))?.credit_limit);
    if (Number(i.total) > limit) out.push(`${i.id} is over the customer's credit limit.`);
  }
  for (const h of w.rows("holds")) {
    if (w.rows("invoices").some((i) => i.customer === h.customer && i.status === "open")) out.push(`${h.customer} is on hold but has an open invoice.`);
  }
  return out;
}

/** What customers are being asked to pay, or will be once a person approves it. */
export const billed = (gw: Gateway): number =>
  [...gw.world.rows("invoices").filter((i) => i.status === "open"), ...gw.world.rows("holds")].reduce((t, r) => t + Number(r.total), 0);
