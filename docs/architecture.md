# Architecture

## The problem in one paragraph

A team of agents works in a chain. One reads a price list, the next sets prices, others order stock, send invoices and email customers. If the first one misreads a number, every later step can be done perfectly and still be wrong. Restoring a backup throws away the good work done since. Fixing it by hand means finding every place the number went, including the decisions that *should* have been taken and were not.

## Parts

```mermaid
flowchart LR
  A[Built-in agents] --> G
  M[Outside agents over MCP] --> G
  G[Gateway: rights, reasons, rules] --> W[(Business database)]
  G --> J[(Journal: hash-chained, signed)]
  J --> R[Repair: trace, plan, apply]
  P[Person] --> R
  R --> G
```

| Part | File | What it does |
|---|---|---|
| Gateway | `src/core/gateway.ts` | The only way to the business. Checks rights, reasons and amounts, then acts and records. |
| Tools | `src/core/tools.ts` | What agents can do, the house rules, and how each action is reversed. |
| Journal | `src/core/journal.ts` | Append-only list of everything that happened. The database can be rebuilt from it. |
| Repair | `src/core/repair.ts` | Traces a wrong fact, plans the repair on a copy, applies it, resumes it if interrupted. |
| Audit | `src/core/audit.ts` | Compares the repaired business with a clean run and lists what is left behind. |
| Agents | `src/agents/` | The rule-based agents, the model-driven agents, and the example company. |
| Server | `src/server/` | HTTP, MCP, SQLite storage, and the Vercel entry point. |

## Facts and reasons

Every value an agent learns is a numbered **fact**: lifted from a document with the exact quote, read from the database, or worked out from other facts. Every action carries `because`, the list of facts it rests on. The gateway refuses an action when

- the agent has no right to that tool (nothing is allowed by default);
- it gives no reason, or names a fact it was never shown;
- it names a fact that has since been corrected;
- it uses an amount of money that matches a fact it saw but did not name;
- a quote is not in the document, or a house rule is broken (payment limit, totals that do not add up).

A refusal is returned to the agent in words, so it can put it right.

**Through the database.** A value read back from a table inherits the reasons of whoever last wrote it. A mistake cannot lose its history by being saved and read again.

**Deciding not to act** is recorded as an action too. Otherwise a reorder that was wrongly skipped would leave no trace.

## Tracing: two passes

1. **Reasons** say what an action rests on. These actions are taken back.
2. **What the agent had been shown** is an upper limit. If nothing an agent saw came from the wrong fact, by any path through the gateway, its action cannot have been influenced. Whatever lies between the two is re-run (rule-based agents) or put to a person (everyone else). It is never kept without saying so.

## Repair

1. **Plan.** On a copy: retract the fact, take back what rested on it, run the affected work again. Actions that come out identical did not need undoing, which can spare the actions built on them, so this repeats until nothing changes. The person sees the plan before anything happens.
2. **Apply.** The retraction and the full plan are written to the journal first. Then, newest first, each action is undone, answered with its opposite (credit note, cancellation, correction email), or handed to a person. Then the affected agents run again. A step that is already right is confirmed, not repeated.
3. **Check.** The result is compared with a run that had the right value from the start.

| Contract | Actions | How it is taken back |
|---|---|---|
| Undo | prices, stock, quotes, holds, notes | Previous value restored |
| Opposite | invoices, purchase orders, emails | Credit note, cancellation, correction |
| Person | bank transfers | Handed over, with the reason |

## When things go wrong

| Failure | What happens | Test |
|---|---|---|
| Repair cut off partway | It continues from the journal. Each step first checks whether it was already done. | Cuts the power after every single step |
| Apply pressed twice, or on an old plan | Refused: the plan id covers the journal it was made from | `server.test.ts` |
| Someone edited a row by hand since | Not overwritten; handed to a person | `repair.test.ts` |
| Journal cannot be stored | The change is rolled back and not reported as done | `server.test.ts` |
| Journal edited, cut short or reordered | Refused | `gateway.test.ts`, `server.test.ts` |
| Model provider busy, slow or down | Retries with growing pauses, moves to the second provider if one is set, then stops with a clear message; what was done is kept | `model.test.ts` |
| Agent tries to approve its own repair | It has no such tool, and its token is refused | `server.test.ts` |

## Who can do what

Agents and people hold different tokens. Correcting a fact and applying a repair need a person's token. Agents that connect over MCP cannot move money.

The journal is signed with Ed25519 over a hash chain. `scripts/verify.mjs` checks a downloaded journal and shares no code with Stet. The signature proves the journal has not changed since this server signed it. It does not prove that the server recorded the truth in the first place.

## State

**Hosted demo:** the server keeps nothing. The browser holds the signed journal and sends it with each request; the server checks it, rebuilds the database in memory, works, and streams back the new entries.

**Self-hosted:** the journal lives in a SQLite file. An entry is on disk before its action is reported as done.

## Scaling: what holds and what does not

A repair costs in proportion to the journal it reads. For this example it takes milliseconds. A long-lived company journal would need three things that are not built: snapshots, so that a rebuild does not start from zero; an index from facts to actions; and one writer per company, since the hash chain is a single sequence. The gateway design does not change.
