import { HARBOUR } from "../src/agents/scenario.ts";
import { eur, type Line } from "../src/core/tools.ts";
import type { Json, Row, Sealed } from "../src/core/types.ts";
import { h, plural, press, type Child } from "./dom.ts";
import { type Action, type FactEntry, replay, tell } from "./morning.ts";
import { app, call } from "./state.ts";
import { verify, type Verdict } from "./verify.ts";

type Pick = (item: FactEntry | Action) => void;

// ---- the company's records ------------------------------------------------------

const money = (v: Json | undefined) => (v === null || v === undefined ? "not set" : eur(Number(v)));
const named = (v: Json | undefined) => app.morning.name(String(v)) || String(v);
const plain = (v: Json | undefined) => String(v ?? "");
const asLines = (v: Json | undefined) => (JSON.parse(String(v)) as Line[]).map((l) => `${l.qty} × ${named(l.product)}`).join(", ");

type Field = [column: string, title: string, show: (v: Json | undefined) => string];
const RECORDS: [table: string, title: string, fields: Field[]][] = [
  ["products", "Products", [["name", "Product", plain], ["cost", "Cost", money], ["price", "Price", money], ["on_hand", "On the shelf", plain], ["reserved", "Reserved", plain]]],
  ["invoices", "Invoices", [["id", "Number", plain], ["customer", "Customer", named], ["status", "Status", plain], ["total", "Total", money]]],
  ["quotes", "Quotes", [["id", "Number", plain], ["customer", "Customer", named], ["lines", "For", asLines], ["total", "Total", money]]],
  ["holds", "Held for a person", [["customer", "Customer", named], ["reason", "Why", plain], ["total", "Total", money]]],
  ["purchase_orders", "Purchase orders", [["id", "Number", plain], ["product", "Product", named], ["qty", "Quantity", plain], ["status", "Status", plain], ["total", "Total", money]]],
  ["payments", "Payments", [["supplier", "Paid to", plain], ["purchase_order", "For", plain], ["amount", "Amount", money]]],
  ["credit_notes", "Credit notes", [["id", "Number", plain], ["invoice", "Against", plain], ["total", "Total", money]]],
  ["emails", "Emails", [["customer", "To", named], ["subject", "Subject", plain], ["status", "Status", plain]]],
  ["reservations", "Reservations", [["customer", "For", named], ["product", "Product", named], ["qty", "Quantity", plain]]],
  ["notes", "Notes", [["customer", "Customer", named], ["body", "Note", plain]]],
];
const FIGURES = new Set(["cost", "price", "total", "amount", "on_hand", "reserved", "qty"]);

/** The database as it stood at the chosen moment, rebuilt here from the journal. */
export function records(): HTMLElement {
  const shown = app.held.entries.slice(0, app.at);
  const tables = replay(HARBOUR.seed, shown);
  const fixed = shown.findIndex((e) => e.type === "retract");
  const touched = (entries: readonly Sealed[]) => new Set(entries.flatMap((e) => ("changes" in e ? e.changes.flatMap((c) =>
    c.op === "insert" ? [`${c.table} ${c.key}`] : c.op === "delete" ? [] : [`${c.table} ${c.key} ${c.column}`]) : [])));
  const fresh = fixed < 0 ? new Set<string>() : touched(shown.slice(fixed));
  const going = touched((app.plan?.reverse ?? []).flatMap((r) => app.morning.actions.get(r.action) ?? []));
  const look = (marks: Set<string>, table: string, row: Row, column: string) => marks.has(`${table} ${row.id} ${column}`) || marks.has(`${table} ${row.id}`);

  return h("div", { class: "records" }, ...RECORDS.flatMap(([table, title, fields]) => {
    const rows = tables[table] ?? [];
    if (!rows.length) return [];
    return h("section", {}, h("h2", {}, title), h("div", { class: "scroll" }, h("table", {},
      h("thead", {}, h("tr", {}, ...fields.map(([c, t]) => h("th", { class: FIGURES.has(c) ? "figure" : undefined }, t)))),
      h("tbody", {}, ...rows.map((row) => h("tr", {}, ...fields.map(([c, , show]) => h("td", {
        class: `${FIGURES.has(c) ? "figure" : ""} ${look(going, table, row, c) ? "going" : look(fresh, table, row, c) ? "fresh" : ""}`,
      }, h("span", {}, show(row[c]))))))))));
  }));
}

// ---- the documents ----------------------------------------------------------------

/** Everything the agents had to read. Each value they took from it can be picked and corrected. */
export function documents(pick: Pick): HTMLElement {
  const { facts, wrong } = app.morning;
  const current = [...facts.values()].filter(({ fact }) => (fact.kind === "source" || fact.kind === "correction") && !wrong.has(fact.id) && fact.quote);
  return h("div", { class: "docs" }, ...Object.entries(app.docs).map(([id, doc]) => h("article", {},
    h("h2", {}, doc.subject), h("p", {}, `From ${doc.from}`), excerpt(doc.body, current.filter((e) => e.fact.document === id), pick))));
}

function excerpt(body: string, values: FactEntry[], pick: Pick): HTMLElement {
  const pre = h("pre");
  let rest = body;
  for (const e of values.sort((a, b) => body.indexOf(a.fact.quote!) - body.indexOf(b.fact.quote!))) {
    const at = rest.indexOf(e.fact.quote!);
    if (at < 0) continue;
    const fixed = e.fact.kind === "correction";
    pre.append(rest.slice(0, at), h("button", { class: fixed ? "was" : undefined, onclick: () => pick(e) }, e.fact.quote!), fixed ? h("ins", {}, ` ${tell(e.fact)}`) : "");
    rest = rest.slice(at + e.fact.quote!.length);
  }
  pre.append(rest);
  return pre;
}

// ---- the journal --------------------------------------------------------------------

function words(e: Sealed): [text: string, kind?: string] {
  const m = app.morning;
  const value = (id: string) => { const f = m.facts.get(id)!.fact; return `${f.label}: ${tell(f)}`; };
  switch (e.type) {
    case "start": return ["The journal begins"];
    case "fact": return [`${{ source: "Read", read: "Looked up", derived: "Worked out", correction: "Corrected" }[e.fact.kind]} ${e.fact.label}: ${tell(e.fact)}`, e.fact.kind === "correction" ? "red" : "minor"];
    case "handoff": {
      const [to = "", job = ""] = e.to.split("/");
      return [`Told ${to.charAt(0).toUpperCase()}${to.slice(1)}${m.jobName(job) ? ` (${m.jobName(job)})` : ""}: ${e.facts.map(value).join("; ")}`, "minor"];
    }
    case "action": return [e.sentence];
    case "refused": return [`Refused: ${e.reason}`, "red"];
    case "retract": return [`Took back ${value(e.fact)}`, "red"];
    case "reverse": return [e.how === "undone" ? `Undid: ${e.sentence}` : e.sentence, "red"];
    case "person": return [`Left to a person: ${m.actions.get(e.action)?.sentence}`, "red"];
    case "reaffirm": return [`Still right: ${m.actions.get(e.action)?.sentence}`, "minor"];
    case "settled": return ["The repair is complete"];
  }
}

let verdict: { text: string; bad: boolean; broken?: Sealed } | null = null;
let checkedFor = "";

/** Every entry carries the hash of the one before, so none can be changed unnoticed. The check runs in this browser. */
export function journal(again: () => void): HTMLElement {
  const { entries, signature } = app.held;
  if (checkedFor !== signature) { verdict = null; checkedFor = signature; }
  const check = async (what: readonly Sealed[]): Promise<Verdict> => verify(what, signature, await (await call("/api/key")).text());
  const honest = press(async () => {
    const v = await check(entries);
    verdict = v.good ? { text: `All ${v.entries} entries are as they were written, and the signature is good. Your browser worked this out by itself.`, bad: false } : { text: v.why, bad: true, ...(v.at !== undefined ? { broken: entries[v.at]! } : {}) };
    again();
  });
  const cheat = press(async () => {
    const copy = structuredClone(entries);
    const victim = copy.find((e): e is Action => e.type === "action" && e.tool === "issue_invoice") ?? copy.at(-1)!;
    if ("sentence" in victim) victim.sentence = victim.sentence.replace(/€[\d,.]+/, "€1.00");
    const v = await check(copy);
    verdict = v.good ? { text: "The change went unnoticed.", bad: true } : { text: `On a copy, the invoice was changed to €1.00. ${v.why}`, bad: true, ...(v.at !== undefined ? { broken: copy[v.at]! } : {}) };
    again();
    document.querySelector(".broken")?.scrollIntoView({ block: "center" });
  });
  const rows = entries.slice(0, app.at).map((e): Child => {
    const broken = verdict?.broken?.seq === e.seq;
    const [text, kind = ""] = words(broken ? verdict!.broken! : e);
    return h("tr", { class: `${kind}${broken ? " broken" : ""}` },
      h("td", { class: "figure" }, String(e.seq)), h("td", {}, e.agent), h("td", {}, text), h("td", { class: "hash" }, e.hash.slice(0, 10)));
  });
  return h("div", { class: "journal" },
    h("header", {}, h("p", { class: verdict?.bad ? "bad" : undefined }, verdict?.text ?? `${plural(entries.length, "entry", "entries")}, each sealed with the one before it. Nothing is ever erased, not even by a repair.`),
      h("button", { class: "plain", onclick: honest }, "Check it here"), h("button", { class: "plain", onclick: cheat }, "Try to change an entry")),
    h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", { class: "figure" }, "No."), h("th", {}, "Who"), h("th", {}, "What"), h("th", {}, "Seal"))), h("tbody", {}, ...rows))));
}
