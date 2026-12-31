# Stet

The undo layer for finance agents that go wrong.

**One agent got a number wrong. Four others acted on it. Stet takes back only what rested on that number and lets the rest stand.**

[Try it](https://stet-undo.vercel.app) · [Open the app](https://stet-undo.vercel.app/app) · [Architecture](docs/architecture.md) · [Design notes](docs/design-notes.md)

![The repair plan: 10 actions have to go, 22 can stand](docs/stet.png)

*Stet* is what a proofreader writes beside a crossed-out word to say: let it stand.

## The problem

A supplier's price list says a pump costs `€ 1.250`. That is one thousand two hundred and fifty euros. One agent reads it as 1.25. Four other agents then do their jobs perfectly: they set the price, order stock, send invoices, pay a deposit and email the customers. By lunch €9,866.36 of orders has been billed as €1,125.11.

What now? Restoring a backup throws away 32 actions, 22 of which were fine. Fixing it by hand means finding every place the number went, and also every decision it prevented: one of those orders was over the customer's credit limit and should never have been invoiced.

In a survey of 1,754 senior leaders, 41% said they let agents make or approve material decisions. Only 6% said they have connected controls to monitor agents and reverse their mistakes. ([EY with Oxford Economics, reported by Fortune, December 2026](https://fortune.com/2026/12/11/ai-agents-ey-survey-near-misses-controls/))

## Where it applies

Stet is built for finance workflows, where one wrong figure turns into money. The example company covers quote to cash (prices, quotes, invoices, credit notes, customer emails), procure to pay (purchase orders, supplier deposits, bank transfers) and credit control. It is an invented business: connectors for real accounting systems are not built yet.

## What Stet does

1. **Agents give reasons.** They reach the business only through Stet. Every value they learn gets a number, and every action names the ones it rests on.
2. **You start from the symptom.** Ask why an invoice is odd, and Stet leads back to the exact words in the document that were misread.
3. **You see the plan first.** Give the right value. Stet tries the repair on a copy and shows what goes, what stays and what the agents will do instead.
4. **You approve it.** Prices and stock are restored. Invoices get a credit note, orders are cancelled, customers get a correction. A bank transfer cannot be taken back, so it is handed to you.
5. **It checks itself.** The result is compared with a run that had the right number from the start.

## Run it

Needs Node 22.13 or newer. No key, no database, no account.

```sh
npm ci
npm test
npm run dev        # http://127.0.0.1:4173
```

**With a live model.** Copy `.env.example` to `.env`, add a Gemini key, a Groq key or both, then run `npm run dev`. Gemini is asked first and Groq takes over if it fails. Any other provider that speaks the OpenAI chat format can stand in for Gemini. The page then offers to run the morning with it. `npm run model:check` does the same in the terminal.

**With your own agent.** The self-hosted server speaks MCP at `http://127.0.0.1:4173/mcp`. Use the agent token from `data/secrets.json` as a bearer token. What the agent does appears at `/app#live`, which opens with the person token.

**Check a journal.** Download it from the page, then run `node scripts/verify.mjs stet-journal.json key.pem`, with the key from `/api/key`. The script shares no code with Stet.

## What we measured

`npm run bench` runs the real engine and writes [`bench/results.json`](bench/results.json). These runs use the rule-based agents.

**Repair.** Each of the 17 values in the example's documents was made wrong in several ways and then corrected, 64 cases in all.

| | |
|---|---|
| Repaired to exactly the same business as a clean run | 64 of 64 |
| Actions done since the mistake, which restoring a backup would undo | 2,037 |
| Actions Stet took back | 347 (17%) |
| Slowest repair | under 0.1 s |

**Agents that forget their reasons.** The tracing depends on agents naming what they relied on, so we made them forget at random, 200 runs each.

| Reasons forgotten | Affected actions traced | Put to a person | Missed |
|---|---|---|---|
| 0% | 100% | 0% | 0% |
| 5% | 91.9% | 8.1% | 0% |
| 10% | 85.5% | 14.6% | 0% |
| 20% | 75.0% | 25.1% | 0% |

Nothing is missed because Stet also knows what each agent had been shown. The price is a person's time: about 6 of the 32 actions per run would also be asked about without needing it. Our first version followed reasons only and missed 4.7% of affected actions at the 5% level; this benchmark is how we found out.

**With a real language model.** We ran the whole morning and its repair twice with `gemini-3.5-flash-lite`. Both times it did the same 32 actions as the rule-based agents and named reasons that let Stet take back the right 10. Both repairs ended at the same €9,866.36, with no house rule broken. We also cut Gemini off after 12 requests in one more run, and `openai/gpt-oss-120b` on Groq finished the morning.

The first real run went badly, which is why it was worth doing. We had not told the agents the customer and product codes, so nothing was billed, and one of them emailed customers totals it had made up. Agents now get the codes, and Stet refuses an email with an amount in it that none of the given reasons holds. It recognises amounts by their currency sign or word, so a bare number in a sentence still gets through.

**What we have not measured.** How often models name their reasons well. Two runs of one small example with one model are a check, not a measurement. We also drove Stet over MCP as an outside agent, once, by hand: it priced three products and billed one customer, and a changed supplier price then took back the 5 of its 10 actions that depended on it.

## What Stet does not do

- It does not notice mistakes. A person, or a check of yours, has to say which value was wrong.
- It cannot follow what agents tell each other outside it. A test shows such a case being missed (`known limit` in [`test/gateway.test.ts`](test/gateway.test.ts)).
- One agent doing many unrelated things in a single conversation means more questions for you, because it had been shown everything.
- It cannot stop an agent that has another way into your systems. Give agents Stet's credentials and nothing else.
- The signed journal proves nothing was changed since this server signed it, not that the server told the truth.
- The example's emails and bank transfers are rows in a database. Nothing is really sent. Connecting real systems means writing their actions and opposites in [`src/core/tools.ts`](src/core/tools.ts).

## Tests

49 tests, run with `npm test`. Among them: a repair cut off after every single step and resumed, a hand-edited row that must not be overwritten, a wrongly skipped order that must appear after the correction, a tampered journal, an agent trying to approve its own repair, and an outside agent working through the official MCP client.

## Built on

The app has no runtime dependencies beyond Node itself (`node:sqlite`, `node:crypto`, `node:http`).

- [TypeScript](https://www.typescriptlang.org) (Apache 2.0) and [esbuild](https://esbuild.github.io) (MIT) to build it
- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (MIT) as the client in tests and in `scripts/agent.ts`
- [Geist and Geist Mono](https://vercel.com/font) by Vercel and Basement.studio ([OFL 1.1](web/fonts/OFL.txt))
- Hosted on Vercel
- Music in the demo video: "The Climb" by [Scott Buckley](https://www.scottbuckley.com.au), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Written with Claude Code during the hackathon.

**Work that shaped it.** Compensating actions come from the [saga pattern](https://dl.acm.org/doi/10.1145/38713.38742) (Garcia-Molina and Salem, 1987). [SagaLLM](https://arxiv.org/abs/2503.11951) brought it to agent workflows. Rubrik's Agent Rewind undoes what one agent did. Stet looks at the step after: what *other* agents did because they believed it.

## Licence

[MIT](LICENSE)
