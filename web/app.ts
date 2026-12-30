import type { Difference } from "../src/core/audit.ts";
import type { Plan as BasePlan } from "../src/core/repair.ts";
import { eur, type Line } from "../src/core/tools.ts";
import type { ActionEntry, Fact, Json, Sealed } from "../src/core/types.ts";

type Action = Extract<Sealed, { type: "action" }>;
type Plan = BasePlan & { since: number; billed?: number };
interface Summary { billed: number; left: string[]; person: { what: string; reason: string }[] }
interface Check { exact: boolean; compared?: number; differences?: Difference[]; broken: string[]; left: string[]; person: { what: string; reason: string }[] }
interface Held { entries: Sealed[]; signature: string }
type Documents = Record<string, { from: string; subject: string; body: string }>;

/** The mistake the walkthrough starts from. Any other value on the page can be corrected the same way. */
const ODD = { customer: "marina", product: "P-40", fact: "price-list/cost:P-40", right: "1250" };

// ---- small helpers ----------------------------------------------------------

type Child = Node | string | null | false | undefined;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}
const page = document.getElementById("page")!;
const status = document.getElementById("status")!;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const pause = (ms: number) => new Promise((r) => setTimeout(r, calm ? 0 : ms));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const token = () => sessionStorage.getItem("stet-person");
const live = location.hash === "#live";

function put(id: string, section: HTMLElement): HTMLElement {
  section.id = id;
  const old = document.getElementById(id);
  if (old) { section.style.animation = "none"; old.replaceWith(section); } else page.insertBefore(section, document.getElementById("documents"));
  return section;
}
const drop = (...ids: string[]) => ids.forEach((id) => document.getElementById(id)?.remove());
const show = (el: HTMLElement) => el.scrollIntoView({ behavior: calm ? "auto" : "smooth" });

async function call(path: string, body?: object): Promise<Response> {
  const headers: Record<string, string> = live && token() ? { authorization: `Bearer ${token()}` } : {};
  let response: Response;
  try {
    response = await fetch(path, body ? { method: "POST", body: JSON.stringify(body), headers } : { headers });
  } catch {
    throw new Error("The server cannot be reached. Check your connection and try again.");
  }
  if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? "Something went wrong. Try again.");
  return response;
}

/** Runs what a button does. While it works the button is off, and a problem is shown in words. */
const press = (work: () => Promise<void>) => async (event: Event) => {
  event.preventDefault();
  const button = event.currentTarget instanceof HTMLFormElement ? event.currentTarget.querySelector("button")! : event.currentTarget as HTMLButtonElement;
  button.disabled = true;
  status.textContent = "";
  try { await work(); } catch (error) { status.textContent = (error as Error).message; setTimeout(() => { status.textContent = ""; }, 7000); }
  button.disabled = false;
};

// ---- the journal, as this page holds it ---------------------------------------

let held: Held = { entries: [], signature: "" };
let summary: Summary;
let docs: Documents = {};
let model: string | null = null;
let workedBy: string[] = [];

const facts = () => new Map(held.entries.flatMap((e) => (e.type === "fact" ? [[e.fact.id, e.fact] as const] : [])));
const actions = () => held.entries.filter((e): e is Action => e.type === "action");
const gone = () => new Set(held.entries.flatMap((e) => (e.type === "reverse" || e.type === "person" ? [e.action] : [])));
const wrongFacts = () => new Set(held.entries.flatMap((e) => (e.type === "retract" ? [e.fact] : [])));
/** What the server needs to know which journal is meant: the journal itself, or the one it keeps. */
const mine = () => (live ? { live: true } : held);

/** Reads a streamed answer line by line, and keeps every entry as it arrives. */
async function follow(response: Response, onEntry: (entry: Sealed) => void = () => {}): Promise<void> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  let problem = "The connection dropped partway. Reload to start again.";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      const message = JSON.parse(line) as { entry?: Sealed; done?: { signature: string; summary: Summary; first?: Sealed; usage?: { models: string[] } }; failed?: { message: string; signature: string } };
      if (message.entry) { held.entries.push(message.entry); onEntry(message.entry); }
      if (message.done) {
        if (message.done.first) held.entries.unshift(message.done.first);
        if (message.done.usage) workedBy = message.done.usage.models;
        held.signature = message.done.signature;
        summary = message.done.summary;
        problem = "";
      }
      if (message.failed) { held.signature = message.failed.signature; problem = message.failed.message; }
    }
  }
  if (problem) throw new Error(problem);
}

function tell(fact: Pick<Fact, "key" | "value">, value: Json = fact.value): string {
  if (typeof value !== "number") return String(value);
  if (/markup$|\/deposit$/.test(fact.key)) return `${Math.round(value * 10000) / 100}%`;
  return /cost|price|total|deposit|credit/.test(fact.key.split("/").at(-1)!) ? eur(value) : String(value);
}
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---- 1. the symptom -----------------------------------------------------------

function symptom(): HTMLElement {
  const invoice = actions().find((a) => a.tool === "issue_invoice" && a.args.customer === ODD.customer);
  const quote = actions().find((a) => a.tool === "create_quote" && a.args.customer === ODD.customer);
  const names: Record<string, string> = { "P-40": "Booster pump", "V-12": "Gate valve", "H-8": "Pressure hose" };
  const ring = () => {
    const box = h("span");
    box.innerHTML = '<svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="M62 3C30-1 3 6 2 20s26 19 52 18 45-8 44-20S74 2 40 5"/></svg>';
    return box.firstElementChild!;
  };
  return h("section", { class: "first" },
    h("h1", {}, "One agent got a number wrong. Four others acted on it."),
    h("p", { class: "lead" }, "Stet finds everything that rested on the wrong number, takes back only that, and lets the rest stand."),
    invoice && quote && h("div", { class: "invoice" },
      h("header", {},
        h("div", {}, h("h3", {}, "Harbour Pumps"), h("p", {}, "Invoice to Hotel Marina")),
        h("p", {}, "Sent this morning by the Billing agent")),
      h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, "Item"), h("th", {}, "Quantity"), h("th", {}, "Each"), h("th", {}, "Amount"))),
        h("tbody", {}, ...(quote.args.lines as unknown as Line[]).map((l) => h("tr", {},
          h("td", {}, names[l.product] ?? l.product), h("td", {}, String(l.qty)),
          h("td", {}, l.product === ODD.product ? h("span", { class: "odd" }, eur(l.price), ring()) : eur(l.price)),
          h("td", {}, eur(l.qty * l.price))))),
        h("tfoot", {}, h("tr", {}, h("td", {}, "Total"), h("td"), h("td"), h("td", {}, eur(Number(invoice.args.total))))))),
    invoice && h("div", { class: "ask" },
      h("p", {}, "An industrial pump for €1.75?"),
      h("button", { onclick: press(async () => cause(invoice)) }, "Find out why")));
}

// ---- 2. the cause -------------------------------------------------------------

async function cause(invoice: ActionEntry): Promise<void> {
  const { facts: found } = await (await call("/api/why", { ...mine(), action: invoice.id })).json() as { facts: Fact[] };
  // Of everything behind the invoice, follow the odd price down to the words it came from.
  const byId = new Map(found.map((f) => [f.id, f]));
  const chain: Fact[] = [];
  let next = found.find((f) => f.key === `products/${ODD.product}.price`);
  while (next) {
    chain.push(next);
    next = next.parents.map((id) => byId.get(id)!).find((f) => f.key === ODD.fact || f.parents.length);
  }
  const source = chain.at(-1)!;
  const steps = chain.filter((f, i) => f.kind !== "derived" || i === chain.length - 1);
  drop("plan", "result");
  show(put("cause", h("section", {},
    h("h2", {}, "The price list says 1.250. The Intake agent read 1.25."),
    h("p", {}, "German price lists put a dot between thousands. Every action names the facts it rests on, so the invoice leads straight back to the line that was misread."),
    h("ol", { class: "trail" },
      h("li", {}, h("span", {}, "The invoice to Hotel Marina"), h("b", {}, eur(Number(invoice.args.total)))),
      ...steps.map((f, i) => h("li", { style: `animation-delay:${(i + 1) * 140}ms` },
        h("span", {}, upper(f.label), f.kind === "read" && h("small", {}, "Set by the Pricing agent: cost plus 40%"), f.kind === "source" && h("small", {}, "Recorded by the Intake agent")),
        h("b", {}, tell(f)))),
      h("li", { style: `animation-delay:${(steps.length + 1) * 140}ms` },
        h("span", {}, h("mark", {}, source.quote ?? ""), h("small", {}, `Price list from ${docs[source.document ?? ""]?.from ?? "the supplier"}`)))),
    correction(source, ODD.right))));
}

/** A field for the right value. It says back how it reads the number, so the same mistake is not made twice. */
function correction(fact: Fact, start = ""): HTMLElement {
  const input = h("input", { type: "text", inputmode: typeof fact.value === "number" ? "decimal" : "text", value: start, autocomplete: "off", required: true });
  const echo = h("output");
  const read = (): Json | undefined => {
    const text = input.value.trim();
    if (typeof fact.value !== "number") return text || undefined;
    if (!/^\d+(\.\d+)?$/.test(text)) return undefined;
    return /markup$|\/deposit$/.test(fact.key) ? Math.round(Number(text) * 100) / 10000 : Number(text);
  };
  const percent = /markup$|\/deposit$/.test(fact.key);
  const say = () => {
    const value = read();
    echo.className = value === undefined && input.value ? "bad" : "";
    echo.textContent = !input.value ? `It was read as ${tell(fact)}.${percent ? " Give the right percentage." : ""}`
      : value === undefined ? "Write the number with digits, and a point before any cents." : `Stet will use ${tell(fact, value)} instead of ${tell(fact)}.`;
  };
  input.addEventListener("input", say);
  say();
  return h("form", {
    class: "fix", novalidate: true,
    onsubmit: press(async () => {
      const value = read();
      if (value === undefined) throw new Error("Give the right value first.");
      undo.clear(); keep.clear();
      await plan(fact, value, true);
    }),
  }, h("label", {}, "The right value", input), h("button", {}, "See what has to change"), echo);
}

// ---- 3. the plan --------------------------------------------------------------

const undo = new Set<string>();
const keep = new Set<string>();

const HOW: Record<string, string> = {
  raise_purchase_order: "Cancel the order", issue_invoice: "Issue a credit note", send_email: "Send a correction", pay_deposit: "Left to you",
};

async function plan(fact: Fact, value: Json, scroll = false): Promise<void> {
  const ask = { ...mine(), fact: fact.id, value, undo: [...undo], keep: [...keep] };
  const found = await (await call("/api/plan", ask)).json() as Plan;
  const back = new Map(found.reverse.map((s) => [s.action, s]));
  const doubt = new Set(found.check.map((c) => c.action));
  const answered = new Set([...found.kept, ...found.undone]);
  const already = gone();
  const list = actions().filter((a) => !already.has(a.id));
  const open = found.check.length;
  const decide = (id: string, to: Set<string>, from: Set<string>) => press(async () => { to.add(id); from.delete(id); await plan(fact, value); });

  const section = put("plan", h("section", {},
    h("h2", {}, `${plural(found.reverse.length, "action")} ${found.reverse.length === 1 ? "has" : "have"} to go. ${open ? `${open} need${open === 1 ? "s" : ""} a decision.` : `${found.stands.length} can stand.`}`),
    h("p", {}, `Nothing has changed yet. ${found.foreseen ? "Stet tried the repair on a copy to see what the agents will do instead." : "Once you apply this, the agents get the right value and do their part again."}`),
    h("dl", { class: "sums" },
      found.billed !== undefined && h("div", {}, h("dt", {}, "Customers are billed"), h("dd", {}, eur(summary.billed))),
      found.billed !== undefined && h("div", {}, h("dt", {}, "They should be billed"), h("dd", {}, eur(found.billed))),
      h("div", {}, h("dt", {}, "Restoring a backup would undo"), h("dd", {}, plural(found.since, "action"), !open && h("small", {}, `${Math.max(0, found.since - found.reverse.length)} of them had nothing wrong`)))),
    ledger(list, (a) => {
      const step = back.get(a.id);
      const words = step ? (step.how === "undo" ? "Undo" : HOW[a.tool] ?? "Undo") : doubt.has(a.id) || answered.has(a.id) ? "" : "stet";
      const kind = step ? "back" : doubt.has(a.id) ? "doubt" : "stands";
      const extra = (doubt.has(a.id) || answered.has(a.id)) && h("div", { class: "answer" },
        h("button", { class: "plain", "aria-pressed": keep.has(a.id), onclick: decide(a.id, keep, undo) }, "Let it stand"),
        h("button", { class: "plain", "aria-pressed": undo.has(a.id), onclick: decide(a.id, undo, keep) }, "Take it back"));
      return { kind, note: words, extra };
    }, found.redo),
    h("div", { class: "go" },
      h("p", {}, open ? `The agent knew the wrong value when it did ${open === 1 ? "this" : "these"}, but did not name it as a reason. Did it matter?` : "Nothing changes until you press this."),
      h("span", { class: "choices" },
        open > 1 && h("button", { class: "plain", onclick: press(async () => { found.check.forEach((c) => keep.add(c.action)); await plan(fact, value); }) }, `Let all ${open} stand`),
        h("button", { disabled: open > 0, onclick: press(async () => apply(ask, found, list)) }, "Make these changes")))));
  drop("result");
  if (scroll) show(section);
}

interface Look { kind: "stands" | "back" | "doubt"; note: string; extra?: Child; instead?: Child[] }

/** The morning as a marked-up page. A red line down the margin joins everything the wrong fact reached. */
function ledger(list: Action[], look: (a: Action) => Look, coming: { agent: string; sentence: string }[] = []): HTMLElement {
  const looks = list.map((a) => [a, look(a)] as const);
  const marked = looks.flatMap(([, l], i) => (l.kind !== "stands" ? [i] : []));
  const [from, to] = [marked[0] ?? Infinity, marked.at(-1) ?? -1];
  const ol = h("ol", { class: "ledger" }, ...looks.map(([a, l], i) => {
    const rail = i >= from && i <= to && from !== to;
    const line = h("button", { "aria-expanded": "false", title: "Show what this rests on" }, a.sentence);
    const what = h("div", { class: "what" }, line, ...(l.instead ?? []), l.extra);
    line.addEventListener("click", () => {
      const opened = what.querySelector(".why");
      line.setAttribute("aria-expanded", String(!opened));
      if (opened) opened.remove(); else line.after(because(a));
    });
    return h("li", { class: `row-${a.id} ${l.kind}${rail ? " rail" : ""}${i === from ? " from" : ""}${i === to ? " to" : ""}` },
      h("span"), h("span", { class: "who" }, a.agent), what, h("span", { class: "note" }, l.note));
  }));
  if (coming.length) {
    ol.append(h("li", {}, h("h3", {}, "Then the agents do this instead")),
      ...coming.map((r) => h("li", {}, h("span"), h("span", { class: "who" }, r.agent), h("span", { class: "what bad" }, r.sentence))));
  }
  return ol;
}

function because(a: Action): HTMLElement {
  const known = facts();
  const wrong = wrongFacts();
  return h("div", { class: "why" }, "It rests on", h("ul", {}, ...a.because.map((id) => {
    const f = known.get(id)!;
    return h("li", {}, `${f.label}: ${tell(f)}`, f.quote ? " " : "", f.quote && h("mark", {}, f.quote), wrong.has(id) && " (corrected since)");
  })));
}

// ---- 4. the result --------------------------------------------------------------

async function apply(ask: object, agreed: Plan, list: Action[]): Promise<void> {
  const before = summary.billed;
  const arrived: Sealed[] = [];
  const response = await call("/api/apply", { ...ask, plan: agreed.id });
  await follow(response, (e) => { arrived.push(e); });
  document.querySelectorAll("#plan .go, #plan .sums").forEach((el) => el.remove());

  // Show each change on the line it belongs to, at a pace the eye can follow. The work itself is already done.
  const rows = new Map(list.map((a) => [a.id, a]));
  const taken = new Set<string>();
  const place = (e: Action): HTMLElement | null => {
    const same = list.filter((a) => a.ctx === e.ctx && !taken.has(a.id));
    const spot = same.find((a) => a.tool === e.tool && agreed.reverse.some((s) => s.action === a.id)) ?? same.findLast((a) => agreed.reverse.some((s) => s.action === a.id))
      ?? list.findLast((a) => a.ctx === e.ctx);
    if (!spot) return null;
    if (spot.tool === e.tool) taken.add(spot.id);
    return document.querySelector(`#plan .row-${spot.id} .what`);
  };
  document.querySelectorAll("#plan .ledger > li:not([class*=row-]), #plan .answer").forEach((li) => li.remove());
  if (arrived.length) show(document.querySelector<HTMLElement>("#plan .ledger")!);
  await pause(500);
  for (const e of arrived) {
    if (e.type === "reverse" || e.type === "person") {
      const note = document.querySelector(`#plan .row-${e.action} .note`);
      if (note) note.textContent = e.type === "person" ? "Left to you" : e.how === "undone" ? "Undone" : ({ issue_invoice: "Credited", send_email: "Correction sent", raise_purchase_order: "Cancelled" })[rows.get(e.action)?.tool ?? ""] ?? "Reversed";
      await pause(110);
    }
    if (e.type === "action") {
      place(e)?.append(h("span", { class: "instead new" }, e.sentence));
      await pause(170);
    }
  }
  const h2 = document.querySelector("#plan h2")!;
  h2.textContent = `${plural(agreed.reverse.length, "action")} taken back. ${agreed.stands.length} left standing.`;
  h2.nextElementSibling!.textContent = live ? "Struck lines were taken back. Click any line to see what it rests on."
    : "Struck lines were taken back. Red lines are what the agents did instead. Click any line to see what it rests on.";
  await pause(700);
  await result(before);
}

async function result(before: number): Promise<void> {
  const check = await (await call("/api/check", mine())).json() as Check;
  const clean = check.exact && !check.differences!.length;
  const title = check.exact
    ? (clean ? "The same as if the number had been right all along." : `${plural(check.differences!.length, "value")} still differ${check.differences!.length === 1 ? "s" : ""}.`)
    : check.broken.length ? "Something still does not add up." : "The repair is done and the books add up.";
  show(put("result", h("section", {},
    h("h2", {}, title),
    h("p", {}, check.exact
      ? `Stet ran the morning again from the start with the right value and compared ${check.compared} prices, stock levels, orders, invoices and messages.`
      : "These agents do not work the same way twice, so there is no perfect copy to compare with. Stet checked that stock, quotes, invoices and credit limits agree with each other."),
    h("dl", { class: "sums" },
      h("div", {}, h("dt", {}, "Billed before"), h("dd", {}, eur(before))),
      h("div", {}, h("dt", {}, "Billed now"), h("dd", {}, eur(summary.billed))),
      h("div", {}, h("dt", {}, check.exact ? "Differences from a clean run" : "Rules broken"), h("dd", {}, String(check.exact ? check.differences!.length : check.broken.length)))),
    check.differences?.length || check.broken.length
      ? h("ul", {}, ...(check.differences ?? []).map((d) => h("li", {}, `${d.what}: ${d.here ?? "missing"}, should be ${d.clean ?? "gone"}`)), ...check.broken.map((b) => h("li", {}, b)))
      : null,
    h("div", { class: "after" },
      h("div", {}, h("h3", {}, "What you need to do"),
        live && h("p", {}, "Tell your agent to carry on. It has the right value, and the old one is refused."),
        check.person.length
          ? h("ul", {}, ...check.person.map((p) => h("li", {}, p.what, h("small", {}, p.reason))))
          : !live && h("p", {}, "Nothing. Every change could be taken back.")),
      h("div", {}, h("h3", {}, "What stays on record"),
        check.left.length ? h("ul", {}, ...check.left.map((l) => h("li", {}, l))) : h("p", {}, "Nothing left the building."))),
    h("div", { class: "more" },
      h("button", { class: "plain", onclick: press(download) }, "Download the signed journal"),
      !live && h("button", { class: "plain", onclick: press(async () => { await start(); scrollTo({ top: 0 }); }) }, "Start the morning again")))));
  documents();
  if (live) history();
}

async function download(): Promise<void> {
  const key = await (await call("/api/key")).text();
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...held, key }, null, 1)], { type: "application/json" }));
  h("a", { href: url, download: "stet-journal.json" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- 5. any other mistake --------------------------------------------------------

function documents(): void {
  const wrong = wrongFacts();
  const current = [...facts().values()].filter((f) => (f.kind === "source" || f.kind === "correction") && !wrong.has(f.id) && f.quote);
  const old = document.getElementById("documents");
  const section = h("section", {},
    h("h2", {}, "Any of these could have been the mistake"),
    h("p", {}, "This is what the agents had to go on. Pick a line, give it another value, and see how far it reached."),
    h("div", { class: "docs" }, ...Object.entries(docs).map(([id, doc]) => {
      const pre = h("pre");
      let rest = doc.body;
      for (const f of current.filter((x) => x.document === id).sort((a, b) => doc.body.indexOf(a.quote!) - doc.body.indexOf(b.quote!))) {
        const at = rest.indexOf(f.quote!);
        if (at < 0) continue;
        const pick = h("button", { "aria-expanded": "false" }, f.quote!);
        pick.addEventListener("click", () => {
          const was = pick.nextElementSibling?.classList.contains("fix");
          document.querySelectorAll(".docs .fix").forEach((x) => { x.previousElementSibling?.setAttribute("aria-expanded", "false"); x.remove(); });
          if (was) return;
          const form = correction(f);
          pick.after(form);
          pick.setAttribute("aria-expanded", "true");
          form.querySelector("input")!.focus();
        });
        pre.append(rest.slice(0, at), pick);
        if (f.kind === "correction") {
          pick.classList.add("was");
          pre.append(h("span", { class: "bad" }, `  ${tell(f)}`));
        }
        rest = rest.slice(at + f.quote!.length);
      }
      pre.append(rest);
      return h("article", {}, h("h3", {}, doc.subject), h("p", {}, `From ${doc.from}`), pre);
    })));
  section.id = "documents";
  if (old) old.remove();
  page.append(section);
}

// ---- starting -------------------------------------------------------------------

async function start(agents: "rules" | "model" = "rules"): Promise<void> {
  held = { entries: [], signature: "" };
  await follow(await call("/api/run", { agents }));
  page.replaceChildren();
  put("symptom", symptom());
  documents();
  about(agents);
}

function about(agents: string): void {
  const box = document.getElementById("about")!;
  box.replaceChildren(
    agents === "model" ? `This morning was worked by ${workedBy.join(", then ") || model}. ` : "This morning was worked by simple rule-based agents when you opened the page. ",
    "The company is invented. Every action ran against a real database.");
  if (model) {
    const other = agents === "model" ? "rules" : "model";
    box.append(" ", h("button", {
      class: "plain", onclick: press(async () => { status.textContent = other === "model" ? "Live agents are working through the morning. This takes two to five minutes." : ""; await start(other); status.textContent = ""; scrollTo({ top: 0 }); }),
    }, other === "model" ? "Run it with a live model" : "Back to rule-based agents"));
  }
}

/** The journal of a self-hosted Stet, which outside agents write to. A person's token opens it. */
async function watch(): Promise<void> {
  if (!token()) {
    const input = h("input", { type: "password", autocomplete: "off" });
    put("symptom", h("section", { class: "first" }, h("h1", {}, "What your agents have done"),
      h("p", { class: "lead" }, "This journal is kept on your server. Your token is in data/secrets.json, under STET_PERSON_TOKEN."),
      h("form", { class: "fix", onsubmit: press(async () => { sessionStorage.setItem("stet-person", input.value); await watch(); }) }, h("label", {}, "Your token", input), h("button", {}, "Open"))));
    return;
  }
  try {
    const got = await (await call("/api/live")).json() as Held & { summary: Summary };
    held = got;
    summary = got.summary;
  } catch (error) { sessionStorage.removeItem("stet-person"); throw error; }
  history();
  documents();
}

function history(): void {
  const reversed = gone();
  put("symptom", h("section", { class: "first" }, h("h1", {}, "What your agents have done"),
    h("p", { class: "lead" }, actions().length ? "If something they relied on was wrong, correct it in the documents below." : "Nothing yet. Connect an agent to /mcp and reload."),
    ledger(actions(), (a) => ({ kind: reversed.has(a.id) ? "back" : "stands", note: reversed.has(a.id) ? "Taken back" : "stet" }))));
}

try {
  const [health, documentsFound] = await Promise.all([call("/api/health").then((r) => r.json()), call("/api/documents").then((r) => r.json())]);
  model = (health as { model: string | null }).model;
  docs = documentsFound as Documents;
  if (live) await watch(); else await start();
} catch (error) {
  page.replaceChildren(h("section", { class: "first" }, h("h1", {}, "Stet could not start"), h("p", { class: "lead" }, (error as Error).message), h("button", { onclick: () => location.reload() }, "Try again")));
}
addEventListener("hashchange", () => { if (location.hash === "#live" || live) location.reload(); });
