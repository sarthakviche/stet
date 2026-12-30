/** Runs the morning with live model agents, repairs it, and prints what happened. Needs GEMINI_API_KEY, GROQ_API_KEY or STET_MODEL_KEY. */
import { billed, brokenRules, residue } from "../src/core/audit.ts";
import { Gateway } from "../src/core/gateway.ts";
import { applyRepair, planRepair } from "../src/core/repair.ts";
import { modelFromEnv, runModel } from "../src/agents/model.ts";
import { HARBOUR } from "../src/agents/scenario.ts";

const config = modelFromEnv(process.env);
if (!config) { console.error("Add GEMINI_API_KEY or GROQ_API_KEY to .env first."); process.exit(1); }
const gw = new Gateway(HARBOUR, { mode: "model" });
let began = performance.now();
const took = () => `${((performance.now() - began) / 1000).toFixed(1)} s`;
const list = (from = 0) => gw.actions().filter((a) => a.seq >= from).forEach((a) => console.log(`  ${a.id} ${a.agent}: ${a.sentence}  <- ${a.because.join(" ")}`));
console.log("Asking", config.name, config.next ? `(fallback: ${config.next.name})` : "(no fallback)");
console.log(await runModel(gw, config), took());
list();
const wrong = [...gw.journal.facts.values()].find((f) => f.key === "price-list/cost:P-40")!;
const plan = await planRepair(gw, wrong.id, 1250);
console.log("\nTake back:", plan.reverse.map((s) => s.sentence));
console.log("Ask a person:", plan.check.map((s) => s.sentence));
const from = gw.journal.entries.length;
began = performance.now();
await applyRepair(gw, await planRepair(gw, wrong.id, 1250, undefined, { keep: plan.check.map((c) => c.action) }), async (g) => { console.log("\nRedo", await runModel(g, config, { redo: true }), took()); });
list(from);
console.log("\nBilled:", billed(gw), "Broken rules:", brokenRules(gw), residue(gw));
console.log("Refusals:", gw.journal.entries.flatMap((e) => (e.type === "refused" ? [`${e.agent} ${e.tool}: ${e.reason}`] : [])));
