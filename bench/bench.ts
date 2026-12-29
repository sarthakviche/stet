/**
 * Two questions, answered by running the real engine:
 *  1. When one fact was wrong, how much good work does Stet keep, compared with rolling back everything since?
 *  2. When agents forget to name a reason, does a wrong action slip through, or does it cost a person some time?
 * Every number in the README comes from this file. It uses the rule-based agents, so it says nothing about
 * how well a particular model cites its reasons.
 */
import { writeFileSync } from "node:fs";
import { compare, netState } from "../src/core/audit.ts";
import { Gateway, type Options, Refusal } from "../src/core/gateway.ts";
import { applyRepair, planRepair, reach } from "../src/core/repair.ts";
import type { Args } from "../src/core/tools.ts";
import { runRules } from "../src/agents/rules.ts";
import { HARBOUR } from "../src/agents/scenario.ts";
import { byKey, morning, otherValues, rerun, sources } from "../test/helpers.ts";

// ---- 1. Every source fact, wrong in every way we could think of, then corrected ----
let cases = 0, exact = 0, since = 0, reversed = 0, handled = 0, slowest = 0;
for (const { key, value: right } of sources(morning())) {
  for (const wrong of otherValues(byKey(morning(), key))) {
    const gw = morning({}, [[key, wrong]]);
    const fact = byKey(gw, key);
    const seq = gw.journal.entries.find((e) => e.type === "fact" && e.fact.id === fact.id)!.seq;
    since += gw.actions().filter((a) => a.seq > seq).length;
    const began = performance.now();
    const plan = await planRepair(gw, fact.id, right, rerun);
    await applyRepair(gw, plan, rerun);
    slowest = Math.max(slowest, performance.now() - began);
    reversed += plan.reverse.length;
    handled += plan.reverse.filter((s) => s.how === "person").length;
    cases++;
    if (!compare(netState(gw), netState(morning({}, [[key, right]]))).length) exact++;
  }
}

// ---- 2. Agents that forget reasons ----
/** Drops each reason with some probability. If the gateway objects, tries again with all of them, as a model would. */
class Forgetful extends Gateway {
  rate = 0;
  random = () => 1;
  forgotten = 0;
  caught = 0;
  #drop<T>(because: string[], attempt: (some: string[]) => T): T {
    const some = because.filter(() => this.random() >= this.rate);
    if (some.length === because.length) return attempt(because);
    this.forgotten++;
    try { return attempt(some); } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      this.caught++;
      return attempt(because);
    }
  }
  override derive(...[ctx, agent, input]: Parameters<Gateway["derive"]>) {
    return this.#drop(input.because, (because) => super.derive(ctx, agent, { ...input, because }));
  }
  override act(ctx: string, agent: string, name: string, args: Args, because: string[]) {
    return this.#drop(because, (some) => super.act(ctx, agent, name, args, some));
  }
}

function random(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const COST = "price-list/cost:P-40";
const label = (a: { ctx: string; sentence: string }) => `${a.ctx}|${a.sentence}`;
const truth = (() => { const gw = morning(); return new Set(reach(gw, byKey(gw, COST).id).used.map(label)); })();
const RUNS = 200;

function forget(rate: number, options: Options) {
  let affected = 0, needless = 0, traced = 0, asked = 0, missed = 0, runsWithMiss = 0, forgotten = 0, caught = 0;
  for (let seed = 1; seed <= RUNS; seed++) {
    const gw = new Forgetful(HARBOUR, options);
    gw.rate = rate;
    gw.random = random(seed);
    runRules(gw);
    const { used, shown } = reach(gw, byKey(gw, COST).id);
    const [u, s] = [new Set(used.map(label)), new Set(shown.map(label))];
    let missedHere = 0;
    for (const a of truth) {
      affected++;
      if (u.has(a)) traced++; else if (s.has(a)) asked++; else missedHere++;
    }
    needless += shown.filter((a) => !truth.has(label(a))).length;
    missed += missedHere;
    if (missedHere) runsWithMiss++;
    forgotten += gw.forgotten;
    caught += gw.caught;
  }
  const share = (n: number) => Math.round((1000 * n) / affected) / 10;
  return { rate, checks: !options.lax, traced: share(traced), person: share(asked), missed: share(missed), needlessAsksPerRun: Math.round((10 * needless) / RUNS) / 10, runsWithMiss: Math.round((1000 * runsWithMiss) / RUNS) / 10, forgotten, caught };
}

const forgetting = [0, 0.05, 0.1, 0.2].flatMap((rate) => [forget(rate, { lax: true }), forget(rate, {})]);

const result = {
  repair: {
    cases, exact, actionsSinceTheError: since, reversedByStet: reversed, kept: since - reversed,
    keptShare: Math.round((1000 * (since - reversed)) / since) / 10, handedToAPerson: handled, slowestMs: Math.round(slowest),
  },
  forgetting: { runsEach: RUNS, affectedPerRun: truth.size, rows: forgetting },
};
writeFileSync(new URL("./results.json", import.meta.url), `${JSON.stringify(result, null, 2)}\n`);
console.log(result.repair);
console.table(forgetting);
