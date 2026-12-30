import type { Change, Contract, Json, Row } from "./types.ts";
import type { World } from "./world.ts";

export const eur = (n: number): string =>
  `€${n.toLocaleString("en-IE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const cents = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

type ArgType = "text" | "money" | "count" | "lines";
export interface Line { product: string; qty: number; price: number }

export interface Effect { changes: Change[]; sentence: string; created?: string }
export type Args = Record<string, Json>;

export interface Tool {
  description: string;
  args: Record<string, { type: ArgType; about: string }>;
  contract: Contract;
  /** The words go to a customer, so every amount written in them needs a reason too. */
  outgoing?: true;
  run(args: Args, world: World): Effect;
  /** For `compensate` tools: the opposite action. */
  compensate?(effect: readonly Change[], world: World): Effect;
}

/** Thrown when an action breaks a house rule. The agent is told why and can try something else. */
export class RuleError extends Error {}

/** Company policy, held in code so that no prompt can talk its way past it. */
export const PAYMENT_LIMIT = 1000;

const need = (world: World, table: string, id: Json | undefined): Row => {
  const row = typeof id === "string" ? world.row(table, id) : undefined;
  if (!row) throw new RuleError(`There is no ${table.replace(/s$/, "").replace("_", " ")} "${id}".`);
  return row;
};
const insert = (table: string, row: Row): Change => ({ op: "insert", table, key: String(row.id), row });
const insertedRow = (changes: readonly Change[], table: string): Row => {
  const change = changes.find((c) => c.op === "insert" && c.table === table);
  if (change?.op !== "insert") throw new Error(`Expected a new row in ${table}.`);
  return change.row;
};
const setColumn = (row: Row, table: string, column: string, after: Json): Change =>
  ({ op: "set", table, key: String(row.id), column, before: row[column] ?? null, after });

export const TOOLS: Record<string, Tool> = {
  set_cost: {
    description: "Set what the company pays for one unit of a product.",
    args: { product: { type: "text", about: "Product code" }, cost: { type: "money", about: "Cost per unit in euros" } },
    contract: "undo",
    run(a, w) {
      const p = need(w, "products", a.product);
      return { changes: [setColumn(p, "products", "cost", a.cost!)], sentence: `Set the cost of ${p.name} to ${eur(Number(a.cost))}` };
    },
  },
  set_price: {
    description: "Set the selling price of a product.",
    args: { product: { type: "text", about: "Product code" }, price: { type: "money", about: "Price per unit in euros" } },
    contract: "undo",
    run(a, w) {
      const p = need(w, "products", a.product);
      return { changes: [setColumn(p, "products", "price", a.price!)], sentence: `Set the price of ${p.name} to ${eur(Number(a.price))}` };
    },
  },
  set_stock: {
    description: "Record how many units of a product were counted on the shelf.",
    args: { product: { type: "text", about: "Product code" }, on_hand: { type: "count", about: "Units counted" } },
    contract: "undo",
    run(a, w) {
      const p = need(w, "products", a.product);
      return { changes: [setColumn(p, "products", "on_hand", a.on_hand!)], sentence: `Recorded ${a.on_hand} × ${p.name} on the shelf` };
    },
  },
  reserve_stock: {
    description: "Reserve units of a product for a customer's order.",
    args: {
      product: { type: "text", about: "Product code" }, customer: { type: "text", about: "Customer id" },
      qty: { type: "count", about: "Units to reserve" },
    },
    contract: "undo",
    run(a, w) {
      const p = need(w, "products", a.product);
      const c = need(w, "customers", a.customer);
      const id = w.nextId("RS");
      return {
        created: id,
        changes: [
          insert("reservations", { id, customer: c.id!, product: p.id!, qty: a.qty! }),
          { op: "add", table: "products", key: String(p.id), column: "reserved", by: Number(a.qty) },
        ],
        sentence: `Reserved ${a.qty} × ${p.name} for ${c.name}`,
      };
    },
  },
  raise_purchase_order: {
    description: "Order more of a product from its supplier. The supplier is told straight away.",
    args: {
      supplier: { type: "text", about: "Supplier name" }, product: { type: "text", about: "Product code" },
      qty: { type: "count", about: "Units to order" }, total: { type: "money", about: "Order total in euros" },
    },
    contract: "compensate",
    run(a, w) {
      const p = need(w, "products", a.product);
      const id = w.nextId("PO");
      return {
        created: id,
        changes: [insert("purchase_orders", { id, supplier: a.supplier!, product: p.id!, qty: a.qty!, total: a.total!, status: "open" })],
        sentence: `Ordered ${a.qty} × ${p.name} from ${a.supplier} for ${eur(Number(a.total))}`,
      };
    },
    compensate(changes, w) {
      const po = need(w, "purchase_orders", insertedRow(changes, "purchase_orders").id);
      if (po.status !== "open") throw new RuleError(`${po.id} is already ${po.status}`);
      return { changes: [setColumn(po, "purchase_orders", "status", "cancelled")], sentence: `Cancelled ${po.id} with ${po.supplier}` };
    },
  },
  pay_deposit: {
    description: `Pay a supplier's deposit on a purchase order by bank transfer. Cannot be taken back. Payments over ${eur(PAYMENT_LIMIT)} are refused.`,
    args: { purchase_order: { type: "text", about: "Purchase order id" }, amount: { type: "money", about: "Amount in euros" } },
    contract: "person",
    run(a, w) {
      const po = need(w, "purchase_orders", a.purchase_order);
      if (po.status !== "open") throw new RuleError(`${po.id} is ${po.status}.`);
      if (Number(a.amount) > PAYMENT_LIMIT) throw new RuleError(`Payments over ${eur(PAYMENT_LIMIT)} need a person.`);
      if (Number(a.amount) > Number(po.total)) throw new RuleError(`The deposit is more than the order itself (${eur(Number(po.total))}).`);
      const id = w.nextId("PAY");
      return {
        created: id,
        changes: [insert("payments", { id, supplier: po.supplier!, purchase_order: po.id!, amount: a.amount! })],
        sentence: `Paid ${po.supplier} a ${eur(Number(a.amount))} deposit on ${po.id}`,
      };
    },
  },
  create_quote: {
    description: "Write up a customer's order as a quote. Lines need the product code, quantity and unit price.",
    args: {
      customer: { type: "text", about: "Customer id" },
      lines: { type: "lines", about: "Order lines" },
      total: { type: "money", about: "Sum of all lines in euros" },
    },
    contract: "undo",
    run(a, w) {
      const c = need(w, "customers", a.customer);
      const lines = a.lines as unknown as Line[];
      const sum = cents(lines.reduce((t, l) => t + l.qty * l.price, 0));
      lines.forEach((l) => need(w, "products", l.product));
      if (Math.abs(sum - Number(a.total)) > 0.011) throw new RuleError(`The lines add up to ${eur(sum)}, not ${eur(Number(a.total))}.`);
      const id = w.nextId("Q");
      return {
        created: id,
        changes: [insert("quotes", { id, customer: c.id!, lines: JSON.stringify(lines), total: a.total! })],
        sentence: `Quoted ${c.name} ${lines.map((l) => `${l.qty} × ${l.product} at ${eur(l.price)}`).join(", ")}: ${eur(Number(a.total))}`,
      };
    },
  },
  issue_invoice: {
    description: "Issue an invoice for a quote. It goes to the customer and the tax records, so it can only be credited, never deleted.",
    args: {
      customer: { type: "text", about: "Customer id" }, quote: { type: "text", about: "Quote id" },
      total: { type: "money", about: "Invoice total in euros" },
    },
    contract: "compensate",
    run(a, w) {
      const c = need(w, "customers", a.customer);
      const q = need(w, "quotes", a.quote);
      if (q.customer !== c.id) throw new RuleError(`${q.id} belongs to another customer.`);
      if (Math.abs(Number(q.total) - Number(a.total)) > 0.001) throw new RuleError(`${q.id} is for ${eur(Number(q.total))}.`);
      const id = w.nextId("INV");
      return {
        created: id,
        changes: [insert("invoices", { id, customer: c.id!, quote: q.id!, total: a.total!, status: "open" })],
        sentence: `Invoiced ${c.name} ${eur(Number(a.total))}`,
      };
    },
    compensate(changes, w) {
      const inv = need(w, "invoices", insertedRow(changes, "invoices").id);
      if (inv.status !== "open") throw new RuleError(`${inv.id} is already ${inv.status}`);
      const id = w.nextId("CN");
      return {
        created: id,
        changes: [
          insert("credit_notes", { id, invoice: inv.id!, total: inv.total! }),
          setColumn(inv, "invoices", "status", "credited"),
        ],
        sentence: `Issued credit note ${id} for ${inv.id}, ${eur(Number(inv.total))}`,
      };
    },
  },
  hold_order: {
    description: "Hold a customer's order for a person to approve, for example when it is over their credit limit.",
    args: {
      customer: { type: "text", about: "Customer id" }, total: { type: "money", about: "Order total in euros" },
      reason: { type: "text", about: "Why it is held, in one short sentence" },
    },
    contract: "undo",
    run(a, w) {
      const c = need(w, "customers", a.customer);
      const id = w.nextId("HOLD");
      return {
        created: id,
        changes: [insert("holds", { id, customer: c.id!, total: a.total!, reason: a.reason! })],
        sentence: `Held ${c.name}'s ${eur(Number(a.total))} order: ${a.reason}`,
      };
    },
  },
  send_email: {
    description: "Email a customer. It cannot be unsent, only followed by a correction.",
    args: {
      customer: { type: "text", about: "Customer id" }, subject: { type: "text", about: "Subject line" },
      body: { type: "text", about: "Plain text body" },
    },
    contract: "compensate",
    outgoing: true,
    run(a, w) {
      const c = need(w, "customers", a.customer);
      const id = w.nextId("MSG");
      return {
        created: id,
        changes: [insert("emails", { id, customer: c.id!, subject: a.subject!, body: a.body!, status: "sent" })],
        sentence: `Emailed ${c.name}: “${a.subject}”`,
      };
    },
    compensate(changes, w) {
      const mail = need(w, "emails", insertedRow(changes, "emails").id);
      if (mail.status !== "sent") throw new RuleError(`${mail.id} was already corrected`);
      const c = need(w, "customers", mail.customer);
      const id = w.nextId("MSG");
      return {
        created: id,
        changes: [
          insert("emails", {
            id, customer: c.id!, subject: `Please ignore: ${mail.subject}`, status: "correction",
            body: `Hello ${c.name},\n\nOur last email about "${mail.subject}" was based on a wrong figure. Please ignore it. The right details follow.\n\nSorry for the mix-up.`,
          }),
          setColumn(mail, "emails", "status", "withdrawn"),
        ],
        sentence: `Asked ${c.name} to ignore “${mail.subject}”`,
      };
    },
  },
  add_note: {
    description: "Add an internal note to a customer's record.",
    args: { customer: { type: "text", about: "Customer id" }, body: { type: "text", about: "The note" } },
    contract: "undo",
    run(a, w) {
      const c = need(w, "customers", a.customer);
      const id = w.nextId("NOTE");
      return { created: id, changes: [insert("notes", { id, customer: c.id!, body: a.body! })], sentence: `Noted on ${c.name}: ${a.body}` };
    },
  },
  no_action: {
    description: "Say that you looked and decided nothing needs doing. Use it whenever you decide not to act.",
    args: { decision: { type: "text", about: "What you decided not to do, and why, in one short sentence" } },
    contract: "none",
    run: (a) => ({ changes: [], sentence: String(a.decision) }),
  },
};

const isMoney = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** Check arguments at the boundary. Returns the problem in words, or nothing. */
export function checkArgs(tool: Tool, args: unknown): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "The arguments must be an object.";
  const given = args as Args;
  const extra = Object.keys(given).find((k) => !(k in tool.args));
  if (extra) return `Unknown argument "${extra}".`;
  for (const [name, { type }] of Object.entries(tool.args)) {
    const v = given[name];
    if (type === "text" && (typeof v !== "string" || !v.trim() || v.length > 2000)) return `"${name}" must be text.`;
    if (type === "money" && !isMoney(v)) return `"${name}" must be an amount in euros with at most two decimals.`;
    if (type === "count" && !isCount(v)) return `"${name}" must be a whole number.`;
    if (type === "lines") {
      const ok = Array.isArray(v) && v.length > 0 && v.length <= 50 && v.every((l) => {
        const line = l as Partial<Line> | null;
        return line && typeof line === "object" && typeof line.product === "string" && isCount(line.qty) && isMoney(line.price);
      });
      if (!ok) return `"${name}" must be a list of { product, qty, price }.`;
    }
  }
  return undefined;
}

/** Amounts written in outgoing text, each with the values it can stand for: "1.250" is read both ways. */
export function moneyInWords(tool: Tool, args: Args): { text: string; values: number[] }[] {
  if (!tool.outgoing) return [];
  const words = Object.entries(tool.args).flatMap(([name, { type }]) => (type === "text" ? [String(args[name])] : [])).join("\n");
  return [...words.matchAll(/(?:[€$£]|\bEUR)\s?(\d[\d.,]*)|(\d[\d.,]*)\s?(?:€|EUR\b|euros?\b)/gi)].map((m) => {
    const n = (m[1] ?? m[2]!).replace(/[.,]+$/, "");
    return { text: m[0].replace(/[.,]+$/, ""), values: [Number(n.replaceAll(",", "")), Number(n.replaceAll(".", "").replace(",", "."))].filter(Number.isFinite) };
  });
}

/** Every amount of money in the arguments, for the uncited-value check. */
export function moneyIn(tool: Tool, args: Args): number[] {
  const out: number[] = [];
  for (const [name, { type }] of Object.entries(tool.args)) {
    if (type === "money") out.push(args[name] as number);
    if (type === "lines") out.push(...(args[name] as unknown as Line[]).map((l) => l.price));
  }
  return out;
}
