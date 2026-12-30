import type { Difference } from "../src/core/audit.ts";
import { eur, type Line } from "../src/core/tools.ts";
import type { Fact, Json } from "../src/core/types.ts";
import { bring, type Child, h, plural, press, s, say } from "./dom.ts";
import { type Action, type FactEntry, idOf, isPercent, tell, upper } from "./morning.ts";
import { app, call, follow, mine, type Plan } from "./state.ts";
import type { Timeline } from "./time.ts";

/** The mistake the walkthrough starts from. Any other value can be corrected the same way. */
const ODD = { customer: "marina", product: "P-40", fact: "price-list/cost:P-40", right: "1250" };

const HOW: Record<string, string> = {
  raise_purchase_order: "Cancel the order", issue_invoice: "Issue a credit note", send_email: "Send a correction", pay_deposit: "Left to you",
};
const TAKING_BACK: Record<Action["contract"], string> = {
  undo: "It can be put back exactly as it was.",
  compensate: "It has left the building, so taking it back means doing the opposite.",
  person: "It cannot be taken back by Stet. Only a person can.",
  none: "It changed nothing.",
};

interface Check { exact: boolean; compared?: number; differences?: Difference[]; broken: string[]; left: string[]; person: { what: string; reason: string }[] }

/** The right-hand side: what is wrong, why, what would change, and what came of it. */
export class Panel {
  readonly root = h("aside", { "aria-live": "off" });
  readonly #time: Timeline;
  readonly #reveal: (id: string) => void;
  readonly #begin: (agents: "rules" | "model") => Promise<void>;
  /** The step to come back to after looking at something else. */
  #step: () => void = () => {};
  #ask: { fact: Fact; value: Json } | null = null;
  #undo = new Set<string>();
  #keep = new Set<string>();

  constructor(time: Timeline, reveal: (id: string) => void, begin: (agents: "rules" | "model") => Promise<void>) {
    this.#time = time;
    this.#reveal = reveal;
    this.#begin = begin;
  }

  #show(...children: Child[]): void {
    this.root.replaceChildren(h("div", { class: "step" }, ...children));
    this.root.scrollTop = 0;
    if (this.root.getBoundingClientRect().top < 0) bring(this.root);
  }

  #light(lit: Map<string, number> | null, back = false): void {
    app.lit = lit;
    app.back = back;
    app.refresh();
  }

  reset(): void {
    this.#undo.clear();
    this.#keep.clear();
    app.plan = null;
    app.picked = null;
    this.#light(null);
  }

  // ---- what looks wrong ------------------------------------------------------------

  start(agents: "rules" | "model"): void {
    this.#step = () => this.start(agents);
    this.reset();
    const all = [...app.morning.actions.values()];
    const invoice = all.find((a) => a.tool === "issue_invoice" && a.args.customer === ODD.customer);
    const quote = all.find((a) => a.tool === "create_quote" && a.args.customer === ODD.customer);
    const line = (quote?.args.lines as unknown as Line[] | undefined)?.find((l) => l.product === ODD.product);
    const other = agents === "model" ? "rules" : "model";
    const about = h("p", { class: "small" },
      `Harbour Pumps is an invented company. ${agents === "model" ? `This morning was worked by ${app.workedBy.join(", then ") || app.model}` : "The agents are simple rule-based programs"}, and every action ran against a real database. `,
      app.model && h("button", { class: "plain", onclick: press(async () => {
        if (other === "model") say("Live agents are working through the morning. This takes two to five minutes.", true);
        await this.#begin(other);
      }) }, other === "model" ? "Run it with a live model" : "Back to rule-based agents"));
    if (!invoice || !line || line.price > 100) {
      this.#show(h("h1", {}, "Nothing looks wrong this time"),
        h("p", {}, "Pick any value in the first column and give it another one, to see how far it reaches."), about);
      return;
    }
    this.#show(
      h("h1", {}, `An industrial pump for ${eur(line.price)}?`),
      h("p", {}, `${upper(words(app.morning.columns.length))} agents worked through Monday morning at Harbour Pumps, and this is an invoice they sent. Stet can find where that price came from, and undo only what it caused.`),
      this.#invoice(invoice, quote!),
      h("button", { onclick: press(() => this.#cause(invoice)) }, "Find out why"), about);
  }

  #invoice(invoice: Action, quote: Action): HTMLElement {
    const ring = s("svg", { viewBox: "0 0 100 40", preserveAspectRatio: "none", "aria-hidden": "true" },
      s("path", { pathLength: 1, "vector-effect": "non-scaling-stroke", d: "M62 3C30-1 3 6 2 20s26 19 52 18 45-8 44-20S74 2 40 5" }));
    return h("div", { class: "invoice" },
      h("header", {}, h("b", {}, "Hotel Marina"), h("span", {}, "Harbour Pumps")),
      h("table", {},
        h("tbody", {}, ...(quote.args.lines as unknown as Line[]).map((l) => h("tr", {},
          h("td", {}, `${l.qty} × ${app.morning.name(l.product) || l.product}`),
          h("td", {}, l.product === ODD.product ? h("span", { class: "odd" }, eur(l.price), ring) : eur(l.price)),
          h("td", {}, eur(l.qty * l.price))))),
        h("tfoot", {}, h("tr", {}, h("td", {}, "Total"), h("td"), h("td", {}, eur(Number(invoice.args.total)))))));
  }

  // ---- where it came from ------------------------------------------------------------

  #cause(invoice: Action): void {
    this.#time.finish();
    const m = app.morning;
    // Of everything behind the invoice, follow the odd price down to the words it came from.
    const price = [...m.inputs(invoice)].map((id) => m.actions.get(id)).find((a) => a?.tool === "set_price" && a.args.product === ODD.product);
    const source = [...(price ? m.behind(price) : [])].map((id) => m.facts.get(id)!).find((e) => e.fact.key === ODD.fact);
    if (!price || !source) { this.pick(invoice); return; }
    this.#step = () => this.#cause(invoice);
    app.picked = null;
    app.plan = null;
    this.#light(new Map([[invoice.id, 0], [price.id, 1], [source.fact.id, 2]]), true);
    this.#reveal(source.fact.id);
    const step = (i: number, what: string, who: string, value: Child) => h("li", { style: `--step:${i}` }, h("span", {}, what, h("small", {}, who)), h("b", {}, value));
    this.#show(
      h("h1", {}, "The price list says 1.250.", h("br"), "An agent read 1.25."),
      h("p", {}, "German price lists put a dot between thousands. Every action has to name what it rests on, so the invoice leads straight back to the misread line."),
      h("ol", { class: "trail" },
        step(0, "The invoice", "Billing", eur(Number(invoice.args.total))),
        step(1, "rests on the pump's price", "Pricing, cost plus 40%", eur(Number(price.args.price))),
        step(2, "which rests on its cost", "Intake", tell(source.fact)),
        step(3, "which was read from this line", app.docs[source.fact.document ?? ""]?.from ?? "", h("mark", {}, source.fact.quote?.split(": ").at(-1) ?? ""))),
      h("p", {}, `${plural(m.restingOn(source.fact.id).length, "action")} rest on that one reading.`),
      this.#correction(source.fact, ODD.right));
  }

  /** A field for the right value. It says back how it reads the number, so the same mistake is not made twice. */
  #correction(fact: Fact, start = ""): HTMLElement {
    const number = typeof fact.value === "number";
    const percent = isPercent(fact.key);
    const input = h("input", { type: "text", inputmode: number ? "decimal" : "text", value: start, autocomplete: "off", required: true });
    const echo = h("output");
    const read = (): Json | undefined => {
      const text = input.value.trim();
      if (!number) return text || undefined;
      if (!/^\d+(\.\d+)?$/.test(text)) return undefined;
      return percent ? Math.round(Number(text) * 100) / 10000 : Number(text);
    };
    const reply = () => {
      const value = read();
      echo.className = value === undefined && input.value ? "bad" : "";
      echo.textContent = !input.value ? (percent ? "Give the right percentage." : number ? "Digits, and a point before any cents." : "")
        : value === undefined ? "Write the number with digits, and a point before any cents." : `Stet will use ${tell(fact, value)} instead of ${tell(fact)}.`;
    };
    input.addEventListener("input", reply);
    reply();
    return h("form", {
      class: "fix", novalidate: true,
      onsubmit: press(async () => {
        const value = read();
        if (value === undefined) throw new Error("Give the right value first.");
        this.#undo.clear();
        this.#keep.clear();
        this.#ask = { fact, value };
        await this.#plan();
      }),
    }, h("label", {}, "The right value", input), h("button", {}, "See what has to change"), echo);
  }

  // ---- what would change ---------------------------------------------------------------

  async #plan(): Promise<void> {
    const { fact, value } = this.#ask!;
    this.#time.finish();
    const found = await (await call("/api/plan", { ...mine(), fact: fact.id, value, undo: [...this.#undo], keep: [...this.#keep] })).json() as Plan;
    this.#showPlan(found);
  }

  #showPlan(found: Plan): void {
    const m = app.morning;
    this.#step = () => this.#showPlan(found);
    app.plan = found;
    app.picked = null;
    this.#light(m.forward(found.fact, found.reverse.map((r) => r.action)));
    const open = found.check.length;
    const back = found.reverse.length;
    const decide = (id: string, to: Set<string>, from: Set<string>) => press(async () => { to.add(id); from.delete(id); await this.#plan(); });
    const answered = [...new Set([...found.check.map((c) => c.action), ...found.kept, ...found.undone])].map((id) => m.actions.get(id)!);
    const looking = (id: string) => ({ onclick: () => this.pick(m.actions.get(id)!) });
    this.#show(
      h("h1", {}, `${plural(back, "action")} ${back === 1 ? "has" : "have"} to go.`, h("br"), open ? `${open} need${open === 1 ? "s" : ""} a decision.` : `${found.stands.length} can stand.`),
      h("p", {}, `Nothing has changed yet. ${found.foreseen ? "Stet tried the whole repair on a copy first." : "Once you apply this, the agents get the right value and do their part again."}`),
      h("dl", {},
        found.billed !== undefined && h("div", {}, h("dt", {}, "Billed now"), h("dd", {}, eur(app.summary.billed))),
        found.billed !== undefined && h("div", {}, h("dt", {}, "Billed after"), h("dd", {}, eur(found.billed))),
        h("div", {}, h("dt", {}, "A backup would undo"), h("dd", {}, plural(found.since, "action")))),
      answered.length > 0 && h("section", {}, h("h2", {}, "Your call"),
        h("p", {}, "The agent knew the wrong value here but did not name it as a reason. Did it matter?"),
        h("ul", { class: "lines" }, ...answered.map((a) => h("li", {}, h("button", { class: "line", ...looking(a.id) }, a.sentence),
          h("span", { class: "choices" },
            h("button", { class: "plain", "aria-pressed": this.#keep.has(a.id), onclick: decide(a.id, this.#keep, this.#undo) }, "Let it stand"),
            h("button", { class: "plain", "aria-pressed": this.#undo.has(a.id), onclick: decide(a.id, this.#undo, this.#keep) }, "Take it back"))))),
        open > 1 && h("button", { class: "plain", onclick: press(async () => { found.check.forEach((c) => this.#keep.add(c.action)); await this.#plan(); }) }, `Let all ${open} stand`)),
      h("section", {}, h("h2", {}, "Taken back"),
        h("ul", { class: "lines" }, ...found.reverse.map((r) => h("li", {}, h("button", { class: "line gone", ...looking(r.action) }, r.sentence),
          h("small", {}, `${r.agent}. ${r.how === "undo" ? "Undo" : HOW[m.actions.get(r.action)!.tool] ?? "Undo"}`))))),
      found.redo.length > 0 && h("section", {}, h("h2", {}, "Done instead"),
        h("ul", { class: "lines" }, ...found.redo.map((r) => h("li", {}, h("span", { class: "red" }, r.sentence), h("small", {}, r.agent))))),
      h("div", { class: "go" }, h("button", { disabled: open > 0, onclick: press(() => this.#apply(found)) }, "Make these changes"),
        h("small", {}, open ? "Decide on the open ones first." : "Nothing changes until you press this.")));
  }

  // ---- what came of it --------------------------------------------------------------------

  async #apply(agreed: Plan): Promise<void> {
    const before = app.summary.billed;
    const from = app.held.entries.length;
    const { fact, value } = this.#ask!;
    try {
      await follow(await call("/api/apply", { ...mine(), fact: fact.id, value, undo: [...this.#undo], keep: [...this.#keep], plan: agreed.id }));
    } finally {
      app.rebuild();
    }
    app.plan = null;
    app.lit = null;
    app.picked = null;
    app.view = "pipeline";
    const steps = h("ul", { class: "lines" });
    this.#show(h("h1", {}, "Taking it back, step by step"), h("p", {}, "Newest first, so nothing is undone while something else still rests on it. Then the agents do their part again with the right number."), steps);
    bring(document.querySelector("main")!);
    this.#step = () => {};
    const check = call("/api/check", mine()).then((r) => r.json() as Promise<Check>);
    await Promise.all([this.#time.play(from, 1.7, (e) => {
      if (e.type === "reverse" || e.type === "person") steps.append(h("li", {}, h("s", {}, app.morning.actions.get(e.action)!.sentence)));
      if (e.type === "action") steps.append(h("li", { class: "red" }, e.sentence));
      this.root.scrollTop = this.root.scrollHeight;
    }), check]);
    this.#result(before, agreed, await check);
  }

  #result(before: number, agreed: Plan, check: Check): void {
    this.#step = () => this.#result(before, agreed, check);
    app.picked = null;
    this.#light(null);
    const wrong = check.differences ?? [];
    this.#show(
      h("h1", {}, check.exact ? (wrong.length ? `${plural(wrong.length, "value")} still differ${wrong.length === 1 ? "s" : ""}.` : "As if the number had been right all along.")
        : check.broken.length ? "Something still does not add up." : "The repair is done and the books add up."),
      h("p", {}, check.exact
        ? `Stet ran the morning again from the start with the right value, then compared ${check.compared} prices, stock levels, orders, invoices and messages.`
        : "These agents do not work the same way twice, so there is no perfect copy to compare with. Stet checked that stock, quotes, invoices and credit limits agree."),
      h("dl", {},
        h("div", {}, h("dt", {}, "Billed before"), h("dd", {}, eur(before))),
        h("div", {}, h("dt", {}, "Billed now"), h("dd", {}, eur(app.summary.billed))),
        h("div", {}, h("dt", {}, check.exact ? "Differences" : "Rules broken"), h("dd", {}, String(check.exact ? wrong.length : check.broken.length)))),
      h("p", { class: "tally" }, h("s", {}, `${agreed.reverse.length} taken back`), h("span", {}, `${agreed.stands.length} left standing`)),
      (wrong.length > 0 || check.broken.length > 0) && h("ul", { class: "lines" },
        ...wrong.map((d) => h("li", {}, `${d.what}: ${d.here ?? "missing"}, should be ${d.clean ?? "gone"}`)), ...check.broken.map((b) => h("li", {}, b))),
      app.live && h("p", {}, "Tell your agent to carry on. It has the right value, and the old one is refused."),
      check.person.length > 0 && h("section", {}, h("h2", {}, "What you need to do"),
        h("ul", { class: "lines" }, ...check.person.map((p) => h("li", {}, p.what, h("small", {}, p.reason))))),
      check.left.length > 0 && h("section", {}, h("h2", {}, "What stays on record"), h("ul", { class: "lines" }, ...check.left.map((l) => h("li", {}, l)))),
      h("div", { class: "go" },
        !app.live && h("button", { onclick: press(() => this.#begin("rules")) }, "Start the morning again"),
        h("button", { class: "plain", onclick: press(download) }, "Download the signed journal")));
  }

  // ---- anything else on the map --------------------------------------------------------------

  pick(item: FactEntry | Action): void {
    const m = app.morning;
    const id = idOf(item);
    app.picked = id;
    const leave = h("button", { class: "plain leave", onclick: () => { app.picked = null; this.#step(); } }, "Back");
    if (item.type === "fact") {
      const { fact } = item;
      const resting = m.restingOn(fact.id);
      if (!app.plan) this.#light(m.forward(fact.id, resting.map((a) => a.id))); else app.refresh();
      const doc = app.docs[fact.document ?? ""];
      this.#show(leave, h("h1", {}, `${upper(fact.label)}: ${tell(fact)}`),
        h("p", {}, fact.kind === "correction" ? "Corrected by you." : `Read by the ${item.agent} agent${doc ? ` in a document from ${doc.from}` : ""}.`),
        fact.quote && h("p", { class: "quote" }, h("mark", {}, fact.quote)),
        h("p", {}, resting.length ? `${plural(resting.length, "action")} ${resting.length === 1 ? "rests" : "rest"} on it.` : "Nothing rests on it."),
        !m.wrong.has(fact.id) && h("section", {}, h("h2", {}, "Was it something else?"), this.#correction(fact)));
      return;
    }
    if (!app.plan) this.#light(m.back(id), true); else app.refresh();
    const sources = [...m.behind(item)].map((f) => m.facts.get(f)!).filter((e) => e.fact.kind === "source" || e.fact.kind === "correction").sort((a, b) => a.seq - b.seq);
    const gone = m.gone.get(id);
    const later = [...m.actions.values()].filter((a) => a.id !== id && !m.gone.has(a.id) && m.inputs(a).has(id));
    this.#show(leave, h("h1", {}, item.sentence),
      h("p", {}, `Done by the ${item.agent} agent. ${gone ? (gone.type === "person" ? gone.reason : gone.how === "undone" ? "It has since been undone." : `Since then: ${gone.sentence}.`) : TAKING_BACK[item.contract]}`),
      item.tool === "send_email" && h("pre", {}, String(item.args.body)),
      h("section", {}, h("h2", {}, "Its reasons"),
        h("ul", { class: "lines" }, ...item.because.map((f) => { const { fact } = m.facts.get(f)!; return h("li", { class: "pair" }, h("span", {}, upper(fact.label)), h("b", {}, tell(fact))); }))),
      h("section", {}, h("h2", {}, "Where they come from"),
        h("ul", { class: "lines" }, ...sources.map((e) => h("li", {}, h("button", { class: "line", onclick: () => this.pick(e) }, h("mark", {}, e.fact.quote ?? e.fact.label)), h("small", {}, m.jobName(e.fact.document ?? "")))))),
      later.length > 0 && h("section", {}, h("h2", {}, "What was built on it"),
        h("ul", { class: "lines" }, ...later.map((a) => h("li", {}, h("button", { class: "line", onclick: () => this.pick(a) }, a.sentence), h("small", {}, a.agent))))));
  }

  /** The journal of a self-hosted Stet, which outside agents write to. */
  watching(): void {
    this.#step = () => this.watching();
    this.reset();
    this.#show(h("h1", {}, "What your agents have done"),
      h("p", {}, app.morning.actions.size ? "If something they relied on was wrong, pick it in the first column and give the right value." : "Nothing yet. Connect an agent to /mcp and reload."));
  }

  tell(title: string, text: string, ...more: Child[]): void { this.#show(h("h1", {}, title), h("p", {}, text), ...more); }
}

const words = (n: number) => ["no", "one", "two", "three", "four", "five", "six"][n] ?? String(n);

async function download(): Promise<void> {
  const key = await (await call("/api/key")).text();
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...app.held, key }, null, 1)], { type: "application/json" }));
  h("a", { href: url, download: "stet-journal.json" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
