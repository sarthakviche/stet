import { type Gateway, Refusal } from "../core/gateway.ts";
import { cents, eur, type Line, PAYMENT_LIMIT } from "../core/tools.ts";
import type { AgentName, Fact, Json } from "../core/types.ts";
import { CUSTOMERS, PRODUCTS, SUPPLIER } from "./scenario.ts";

/** Values a person has said are right, by fact key. Used for clean runs and for tests. */
export type Overrides = ReadonlyMap<string, Json>;

/** One agent doing one job, with only what that job was shown. */
class Desk {
  readonly gw: Gateway;
  readonly ctx: string;
  readonly agent: AgentName;
  readonly overrides: Overrides;
  constructor(gw: Gateway, ctx: string, agent: AgentName, overrides: Overrides) {
    this.gw = gw; this.ctx = ctx; this.agent = agent; this.overrides = overrides;
  }
  get inbox(): Fact[] { return this.gw.inbox(this.ctx); }
  find(key: string): Fact | undefined { return this.inbox.find((f) => f.key === key); }
  record(document: string, key: string, label: string, value: Json, quote: string): Fact {
    const right = this.overrides.get(`${document}/${key}`);
    return this.gw.record(this.ctx, this.agent, { document, key, label, value: right ?? value, quote });
  }
  read(table: string, id: string, column: string, label: string): Fact { return this.gw.read(this.ctx, this.agent, table, id, column, label); }
  derive(key: string, label: string, value: Json, because: Fact[]): Fact {
    return this.gw.derive(this.ctx, this.agent, { key, label, value, because: because.map((f) => f.id) });
  }
  act(tool: string, args: Record<string, Json>, because: Fact[]): string {
    const { created } = this.gw.act(this.ctx, this.agent, tool, args, because.map((f) => f.id));
    return created ?? "";
  }
  hand(to: string, ...facts: (Fact | undefined)[]): void {
    this.gw.handoff(this.ctx, this.agent, to, facts.filter((f): f is Fact => !!f));
  }
}

const num = (f: Fact): number => Number(f.value);
const product = (id: string): string => ({ "P-40": "booster pump", "V-12": "gate valve", "H-8": "pressure hose" })[id] ?? id;
const customer = (id: string): string => ({ marina: "Hotel Marina", alder: "Alder Farm", baths: "City Baths" })[id] ?? id;

/**
 * Reads a price such as "38,50". It knows that a comma can mark the cents, and gets "38,50" and "12,90" right.
 * It does not know that a German price list writes one thousand two hundred and fifty as "1.250".
 * The mistake is real and common, and it is left in on purpose: it is what the walkthrough repairs.
 */
export const readPrice = (text: string): number => Number(text.replace(",", "."));

type Job = [ctx: string, agent: AgentName, work: (desk: Desk) => void];

const JOBS: Job[] = [
  ["intake/house-rules", "Intake", (d) => {
    const doc = d.gw.setting.documents["house-rules"]!.body;
    const markup = /cost plus (\d+)%/.exec(doc)!;
    const deposit = /suppliers: (\d+)%/.exec(doc)!;
    const m = d.record("house-rules", "markup", "the markup on cost", Number(markup[1]) / 100, markup[0]);
    const r = d.record("house-rules", "deposit", "the supplier deposit rate", Number(deposit[1]) / 100, deposit[0]);
    for (const p of PRODUCTS) d.hand(`pricing/${p}`, m);
    d.hand("billing/suppliers", r);
  }],
  ["intake/price-list", "Intake", (d) => {
    for (const [quote, p, , price] of d.gw.setting.documents["price-list"]!.body.matchAll(/^(\S+) (.+): € ([\d.,]+)$/gm)) {
      const f = d.record("price-list", `cost:${p}`, `the cost of a ${product(p!)}`, readPrice(price!), quote);
      d.hand(`pricing/${p}`, f);
      d.hand(`stock/${p}`, f);
    }
  }],
  ["intake/stock-count", "Intake", (d) => {
    for (const [quote, p, , n] of d.gw.setting.documents["stock-count"]!.body.matchAll(/^(\S+) (.+): (\d+) pcs$/gm)) {
      d.hand(`stock/${p}`, d.record("stock-count", `count:${p}`, `the shelf count of ${product(p!)}s`, Number(n), quote));
    }
  }],
  ...CUSTOMERS.map((c): Job => [`intake/order-${c}`, "Intake", (d) => {
    const doc = `order-${c}`;
    const body = d.gw.setting.documents[doc]!.body;
    for (const [quote, n, p] of body.matchAll(/^(\d+) x (\S+)$/gm)) {
      const f = d.record(doc, `qty:${p}`, `how many ${product(p!)}s ${customer(c)} ordered`, Number(n), quote);
      d.hand(`stock/${p}`, f);
      d.hand(`billing/${c}`, f);
    }
    const date = /by (\w+ \d+ January)/.exec(body)!;
    d.hand(`accounts/${c}`, d.record(doc, "date", `the delivery date ${customer(c)} asked for`, date[1]!, date[0]));
  }]),

  ...PRODUCTS.map((p): Job => [`pricing/${p}`, "Pricing", (d) => {
    const cost = d.find(`price-list/cost:${p}`);
    const markup = d.find("house-rules/markup");
    if (!cost || !markup) return;
    d.act("set_cost", { product: p, cost: cost.value }, [cost]);
    const price = d.derive(`price:${p}`, `the price of a ${product(p)}`, cents(num(cost) * (1 + num(markup))), [cost, markup]);
    d.act("set_price", { product: p, price: price.value }, [price]);
  }]),

  ...PRODUCTS.map((p): Job => [`stock/${p}`, "Stock", (d) => {
    const count = d.find(`stock-count/count:${p}`);
    const cost = d.find(`price-list/cost:${p}`);
    const orders = d.inbox.filter((f) => f.key.endsWith(`/qty:${p}`));
    if (!count || !cost) return;
    d.act("set_stock", { product: p, on_hand: count.value }, [count]);
    for (const qty of orders.filter((f) => num(f) > 0)) {
      d.act("reserve_stock", { product: p, customer: qty.key.slice("order-".length, qty.key.indexOf("/")), qty: qty.value }, [qty]);
    }
    if (!orders.length) return;
    const wanted = d.derive(`wanted:${p}`, `${product(p)}s ordered in all`, orders.reduce((t, f) => t + num(f), 0), orders);
    const short = num(wanted) - num(count);
    if (short <= 0) {
      d.act("no_action", { decision: `No need to reorder ${product(p)}s: ${count.value} on the shelf, ${wanted.value} ordered` }, [wanted, count]);
      return;
    }
    const gap = d.derive(`short:${p}`, `${product(p)}s missing`, short, [wanted, count]);
    const total = d.derive(`po-total:${p}`, `the purchase order total for ${product(p)}s`, cents(short * num(cost)), [gap, cost]);
    const id = d.act("raise_purchase_order", { supplier: SUPPLIER, product: p, qty: gap.value, total: total.value }, [gap, total]);
    d.hand("billing/suppliers", d.derive(`po:${p}`, `the purchase order for ${product(p)}s`, id, [gap, total]), total);
  }]),

  ...CUSTOMERS.map((c): Job => [`billing/${c}`, "Billing", (d) => {
    const orders = d.inbox.filter((f) => f.key.startsWith(`order-${c}/qty:`));
    const reasons: Fact[] = [];
    const lines: Line[] = [];
    for (const qty of orders) {
      const p = qty.key.split(":")[1]!;
      if (num(qty) === 0) { reasons.push(qty); continue; } // Leaving a line out is a decision too, so it needs its reason.
      const price = d.read("products", p, "price", `the price of a ${product(p)}`);
      if (price.value === null) return;
      lines.push({ product: p, qty: num(qty), price: num(price) });
      reasons.push(qty, price);
    }
    if (!lines.length) {
      if (reasons.length) d.act("no_action", { decision: `Nothing to bill ${customer(c)} for` }, reasons);
      return;
    }
    const total = d.derive(`total:${c}`, `${customer(c)}'s order total`, cents(lines.reduce((t, l) => t + l.qty * l.price, 0)), reasons);
    const quote = d.act("create_quote", { customer: c, lines: lines as unknown as Json, total: total.value }, [...reasons, total]);
    const limit = d.read("customers", c, "credit_limit", `${customer(c)}'s credit limit`);
    if (num(total) > num(limit)) {
      d.act("hold_order", { customer: c, total: total.value, reason: `over the ${eur(num(limit))} credit limit` }, [total, limit]);
      d.hand(`accounts/${c}`, total, d.derive(`outcome:${c}`, `what happened to ${customer(c)}'s order`, "held", [total, limit]));
    } else {
      d.act("issue_invoice", { customer: c, quote, total: total.value }, [total, limit]);
      d.hand(`accounts/${c}`, total, d.derive(`outcome:${c}`, `what happened to ${customer(c)}'s order`, "invoiced", [total, limit]));
    }
  }]),

  ["billing/suppliers", "Billing", (d) => {
    const rate = d.find("house-rules/deposit");
    if (!rate) return;
    for (const p of PRODUCTS) {
      const po = d.find(`po:${p}`);
      const total = d.find(`po-total:${p}`);
      if (!po || !total) continue;
      const amount = d.derive(`deposit:${p}`, `the deposit on ${product(p)}s`, cents(num(total) * num(rate)), [total, rate]);
      if (num(amount) > PAYMENT_LIMIT) {
        d.act("no_action", { decision: `Left the ${eur(num(amount))} deposit on ${po.value} to a person: over the ${eur(PAYMENT_LIMIT)} payment limit` }, [amount, po]);
      } else if (num(amount) > 0) d.act("pay_deposit", { purchase_order: po.value, amount: amount.value }, [po, amount]);
    }
  }],

  ...CUSTOMERS.map((c): Job => [`accounts/${c}`, "Accounts", (d) => {
    const total = d.find(`total:${c}`);
    const outcome = d.find(`outcome:${c}`);
    const date = d.find(`order-${c}/date`);
    if (total && outcome) {
      d.act("send_email", outcome.value === "held"
        ? {
            customer: c, subject: "Your order is being checked",
            body: `Hello ${customer(c)},\n\nThank you for your order. It comes to ${eur(num(total))}, so a colleague will confirm it with you before we invoice.\n\nHarbour Pumps`,
          }
        : {
            customer: c, subject: `Your invoice for ${eur(num(total))}`,
            body: `Hello ${customer(c)},\n\nThank you for your order. The total is ${eur(num(total))} and the invoice is on its way.\n\nHarbour Pumps`,
          }, [total, outcome]);
    }
    if (date) d.act("add_note", { customer: c, body: `Wants delivery by ${date.value}` }, [date]);
  }]),
];

/** Which jobs were shown a retracted fact, or handed something new since the last correction. */
export function stale(gw: Gateway): Set<string> {
  const bad = gw.tainted();
  const since = gw.journal.entries.findLast((e) => e.type === "retract")?.seq ?? Infinity;
  const out = new Set<string>();
  for (const [ctx] of JOBS) {
    if ([...gw.seen(ctx)].some((f) => bad.has(f))) out.add(ctx);
    if (gw.journal.entries.some((e) => e.seq > since && e.type === "handoff" && e.to === ctx)) out.add(ctx);
  }
  return out;
}

/** Read the documents. Both the rule-based and the model agents start from what this finds. */
export function runIntake(gw: Gateway): void {
  for (const [ctx, agent, work] of JOBS) if (agent === "Intake") work(new Desk(gw, ctx, agent, new Map()));
}

/** Run the whole morning, or on a redo only the jobs that a correction reaches. */
export function runRules(gw: Gateway, options: { redo?: boolean; overrides?: Overrides } = {}): void {
  if (options.redo) gw.beginRedo();
  for (const [ctx, agent, work] of JOBS) {
    // Reading the documents again would repeat the mistake. The person's correction stands in for it.
    if (options.redo && (agent === "Intake" || !stale(gw).has(ctx))) continue;
    try {
      work(new Desk(gw, ctx, agent, options.overrides ?? new Map()));
    } catch (error) {
      if (!(error instanceof Refusal)) throw error; // The refusal is in the journal; the next job goes on.
    }
  }
}
