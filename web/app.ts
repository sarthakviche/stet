import { HARBOUR } from "../src/agents/scenario.ts";
import { eur } from "../src/core/tools.ts";
import { bring, h, narrow, plural, press } from "./dom.ts";
import { PipelineMap } from "./map.ts";
import { billed, replay } from "./morning.ts";
import { Panel } from "./panel.ts";
import { app, call, type Documents, follow, type Held, readAgain, type Summary, token, type View } from "./state.ts";
import { Timeline } from "./time.ts";
import { documents, journal, records } from "./views.ts";

const VIEWS: View[] = ["pipeline", "records", "documents", "journal"];
const stage = document.getElementById("stage")!;
const tabs = document.getElementById("tabs")!;
const sums = document.getElementById("sums")!;

const time = new Timeline();
const map = new PipelineMap((item) => { time.finish(); panel.pick(item); });
const panel: Panel = new Panel(time, (id) => map.reveal(id), start);

app.refresh = () => {
  for (const tab of tabs.children) tab.setAttribute("aria-current", String(tab.getAttribute("data-view") === app.view));
  if (app.view === "pipeline") {
    if (map.root.parentElement !== stage) stage.replaceChildren(map.root);
  } else {
    const scroll = stage.scrollTop;
    stage.replaceChildren(app.view === "records" ? records() : app.view === "documents" ? documents((item) => panel.pick(item)) : journal(app.refresh));
    stage.scrollTop = scroll;
  }
  const repaired = app.held.entries.some((e) => e.type === "retract" && e.seq < app.at);
  map.paint({
    at: app.at, lit: app.lit, back: app.back, picked: app.picked,
    struck: new Set(app.plan?.reverse.map((r) => r.action)), doubt: new Set(app.plan?.check.map((c) => c.action)),
    dots: !!app.plan || (repaired && !app.lit),
  });
  time.paint();
  const shown = app.held.entries.slice(0, app.at);
  const actions = shown.filter((e) => e.type === "action").length;
  const back = shown.filter((e) => e.type === "reverse" || e.type === "person").length;
  sums.replaceChildren(
    h("span", {}, plural(actions - back, "action"), back > 0 && " standing", back > 0 && h("i", {}, `, ${back} taken back`)),
    h("span", {}, h("b", {}, eur(billed(replay(HARBOUR.seed, shown)))), " billed"));
};

app.rebuild = () => {
  readAgain();
  time.build();
  map.build(app.morning);
};

tabs.append(...VIEWS.map((view) => h("button", {
  "data-view": view, onclick: () => { app.view = view; stage.scrollTop = 0; app.refresh(); if (narrow.matches && stage.getBoundingClientRect().top > innerHeight / 2) bring(tabs); },
}, view.charAt(0).toUpperCase() + view.slice(1))));
// The views' tabs sit in the top bar, or right above the views where the panel comes first.
const seat = () => { if (narrow.matches) stage.before(tabs); else sums.before(tabs); };
narrow.addEventListener("change", seat);
seat();
document.getElementById("time")!.replaceWith(time.root);
document.getElementById("panel")!.replaceWith(panel.root);
const how = document.getElementById("how") as HTMLDialogElement;
document.getElementById("ask")!.addEventListener("click", () => how.showModal());
how.addEventListener("click", (e) => { if (e.target === how) how.close(); });

/** Works a fresh morning, then plays it back at a pace the eye can follow. */
async function start(agents: "rules" | "model" = "rules"): Promise<void> {
  const before = app.held;
  app.held = { entries: [], signature: "" };
  try { await follow(await call("/api/run", { agents })); } catch (error) { app.held = before; throw error; }
  app.rebuild();
  app.view = "pipeline";
  app.at = 1;
  panel.start(agents);
  await time.play(1);
}

/** The journal of a self-hosted Stet. A person's token opens it. */
async function watch(): Promise<void> {
  if (!token()) {
    const input = h("input", { type: "password", autocomplete: "off" });
    panel.tell("What your agents have done", "This journal is kept on your server. Your token is in data/secrets.json, under STET_PERSON_TOKEN.",
      h("form", { class: "fix", onsubmit: press(async () => { sessionStorage.setItem("stet-person", input.value); await watch(); }) }, h("label", {}, "Your token", input), h("button", {}, "Open")));
    return;
  }
  try {
    const got = await (await call("/api/live")).json() as Held & { summary: Summary };
    app.held = { entries: got.entries, signature: got.signature };
    app.summary = got.summary;
  } catch (error) { sessionStorage.removeItem("stet-person"); throw error; }
  app.rebuild();
  time.finish();
  panel.watching();
}

try {
  const [health, docs] = await Promise.all([call("/api/health").then((r) => r.json()), call("/api/documents").then((r) => r.json())]);
  app.model = (health as { model: string | null }).model;
  app.docs = docs as Documents;
  if (app.live) await watch(); else await start();
} catch (error) {
  panel.tell("Stet could not start", (error as Error).message, h("button", { onclick: () => location.reload() }, "Try again"));
}
addEventListener("hashchange", () => { if (location.hash === "#live" || app.live) location.reload(); });
