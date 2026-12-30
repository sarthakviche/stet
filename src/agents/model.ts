import { type Gateway, Refusal } from "../core/gateway.ts";
import { type Args, type Tool, TOOLS } from "../core/tools.ts";
import type { ActionEntry, AgentName, Fact, Json } from "../core/types.ts";
import { runIntake, stale } from "./rules.ts";
import { CUSTOMERS, HARBOUR, PRODUCTS, SUPPLIER } from "./scenario.ts";

/** Any provider that speaks the OpenAI chat format with tools, and the one to turn to if it fails. */
export interface ModelConfig {
  url: string; key: string; name: string; next?: ModelConfig | undefined;
  /** Send one request at a time. On a small plan, jobs that ask at once only use up the limit for each other. */
  inTurn?: boolean;
}
/** Sent to the page, so it names the models that answered and never holds a config. */
export interface Usage { calls: number; tokens: number; refused: number; unfinished: string[]; models: string[] }

export function modelFromEnv(env: Record<string, string | undefined>): ModelConfig | undefined {
  const groq = env.GROQ_API_KEY
    ? { key: env.GROQ_API_KEY, url: "https://api.groq.com/openai/v1", name: env.GROQ_MODEL || "openai/gpt-oss-120b", inTurn: true }
    : undefined;
  const key = env.STET_MODEL_KEY || env.GEMINI_API_KEY;
  if (!key) return groq;
  return {
    key,
    url: (env.STET_MODEL_URL || "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/$/, ""),
    name: env.STET_MODEL || "gemini-3.5-flash-lite",
    next: groq,
  };
}

const MAX_TURNS = 8;
const AT_ONCE = 4;
const CALL_TIMEOUT = 45_000;

interface ToolCall { id: string; function: { name: string; arguments: string } }
type Message = Record<string, unknown> & { role: string; tool_calls?: ToolCall[] };

const SCHEMA = {
  text: { type: "string" },
  money: { type: "number" },
  count: { type: "integer" },
  lines: {
    type: "array",
    items: {
      type: "object", required: ["product", "qty", "price"],
      properties: { product: { type: "string" }, qty: { type: "integer" }, price: { type: "number" } },
    },
  },
} as const;

const BECAUSE = { type: "array", items: { type: "string" }, description: "Ids of every fact this rests on, such as [\"f3\", \"f18\"]" };

/** A tool as the model sees it. Every one of them asks for reasons. */
export function describe(name: string, tool: Tool) {
  const properties = Object.fromEntries(Object.entries(tool.args).map(([k, a]) => [k, { ...SCHEMA[a.type], description: a.about }]));
  return {
    name, description: tool.description,
    parameters: { type: "object", properties: { ...properties, because: BECAUSE }, required: [...Object.keys(tool.args), "because"] },
  };
}

const LOOK_UP = {
  name: "look_up",
  description: "Read one value from the company database. It comes back as a numbered fact.",
  parameters: {
    type: "object", required: ["table", "id", "column"],
    properties: {
      table: { type: "string", enum: ["products", "customers"] },
      id: { type: "string", description: "Product code or customer id" },
      column: { type: "string", enum: ["price", "credit_limit"] },
    },
  },
};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Which provider a run is on. Once it moves to the next one, it stays there. */
interface Line { first: ModelConfig; now: ModelConfig; queue: Promise<unknown> }

/** Only the fields every provider knows. One provider's extras, such as signatures, can make another refuse the request. */
const plain = ({ role, content, tool_calls, tool_call_id }: Message): Message => ({
  role, content,
  ...(tool_calls?.length ? { tool_calls: tool_calls.map(({ id, function: f }) => ({ id, type: "function", function: { name: f.name, arguments: f.arguments } })) } : {}),
  ...(tool_call_id ? { tool_call_id } : {}),
});

const LONGEST_WAIT = 60;

/** What a failed answer says about trying again. Groq puts the wait in a header, Gemini in the body. */
async function readFailure(response: Response): Promise<{ again: boolean; seconds: number }> {
  const body = await response.text().catch(() => "");
  const seconds = Number(response.headers.get("retry-after")) || Number(/"retryDelay":\s*"([\d.]+)s"/.exec(body)?.[1]) || 0;
  if (response.status === 429) return { again: seconds <= LONGEST_WAIT && !/PerDay/.test(body), seconds };
  // Groq answers 400 when the model wrote a tool call that does not parse. Asking again usually helps.
  return { again: response.status >= 500 || body.includes("tool_use_failed"), seconds: Math.min(seconds, LONGEST_WAIT) };
}

/** One request, sent to the next provider if this one fails for good. */
async function ask(line: Line, messages: Message[], tools: object[], usage: Usage): Promise<Message> {
  for (;;) {
    const config = line.now;
    const send = () => askOne(config, config === line.first ? messages : messages.map(plain), tools, usage);
    const sent = config.inTurn ? line.queue.then(send) : send();
    if (config.inTurn) line.queue = sent.catch(() => {});
    const answer = await sent;
    if (typeof answer !== "string") return answer;
    if (line.now !== config) continue; // Another job has moved the run on already.
    if (!config.next) throw new Refusal(`The model service failed (${answer}). What was done so far is in the journal.`);
    line.now = config.next;
  }
}

/** One request to one provider, tried again while it is busy or drops out. Returns the answer, or what went wrong. */
async function askOne(config: ModelConfig, messages: Message[], tools: object[], usage: Usage): Promise<Message | string> {
  for (let attempt = 0; ; attempt++) {
    let problem: string;
    let again = true;
    let tries = config.next ? 3 : 5;
    let wait = Math.min(1000 * 2 ** attempt, 30_000) + Math.random() * 500;
    try {
      const response = await fetch(`${config.url}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${config.key}` },
        body: JSON.stringify({
          model: config.name, messages, tools: tools.map((f) => ({ type: "function", function: f })), temperature: 0,
        }),
        signal: AbortSignal.timeout(CALL_TIMEOUT),
      });
      usage.calls++;
      if (response.ok) {
        const body = await response.json() as { choices?: { message?: Message }[]; usage?: { total_tokens?: number } };
        usage.tokens += body.usage?.total_tokens ?? 0;
        const message = body.choices?.[0]?.message;
        if (message) {
          if (!usage.models.includes(config.name)) usage.models.push(config.name);
          return message;
        }
        problem = "an empty answer";
      } else {
        problem = `status ${response.status}`;
        const failure = await readFailure(response);
        again = failure.again;
        if (failure.seconds) wait = failure.seconds * 1000;
        if (response.status === 429) tries = 8; // Long enough to wait out a limit counted per minute.
      }
    } catch (error) {
      problem = (error as Error).name === "TimeoutError" ? "no answer in time" : "no connection";
    }
    if (!again || attempt + 1 >= tries) return problem;
    await pause(wait);
  }
}

const show = (f: Fact): string => `${f.id}: ${f.label} = ${JSON.stringify(f.value)}`;

const directory = (table: string) => HARBOUR.seed[table]!.map((r) => `${r.id} = ${r.name}`).join(", ");

const RULES = `You work at Harbour Pumps, a small distributor. You act only through tools.
Every tool call needs "because": the ids of all facts the action rests on, including any behind a figure you worked out yourself.
If a call is refused, read why, fix it and try again.
If you decide that something does not need doing, record that with no_action.
Never make up a figure. If something you need is missing, record that with no_action and leave the step out.
Tools take codes, not names. Products: ${directory("products")}. Customers: ${directory("customers")}.
All money is in euros. Round it to two decimals. Do each step once. When the job is done, answer with the single word "done".`;

interface Job { ctx: string; agent: AgentName; brief: string; tools: string[]; after?: (gw: Gateway) => void }

/** Pass on what an action created, so that whoever builds on it inherits its reasons. */
function passOn(gw: Gateway, ctx: string, agent: AgentName, action: ActionEntry | undefined, to: string, facts: { key: string; label: string; value: Json }[]): void {
  if (!action) return;
  const because = gw.reasons(action);
  gw.handoff(ctx, agent, to, facts.map((f) => gw.derive(ctx, agent, { ...f, because })));
}

const done = (gw: Gateway, ctx: string, tool: string): ActionEntry | undefined => gw.standing().findLast((a) => a.ctx === ctx && a.tool === tool);
const created = (a: ActionEntry | undefined): string => a?.changes.flatMap((c) => (c.op === "insert" ? [c.key] : []))[0] ?? "";

const STAGES: Job[][] = [
  [
    ...PRODUCTS.map((p): Job => ({
      ctx: `pricing/${p}`, agent: "Pricing", tools: ["set_cost", "set_price", "no_action"],
      brief: `Set the cost of product ${p}, then its selling price, following the house markup.`,
    })),
    ...PRODUCTS.map((p): Job => ({
      ctx: `stock/${p}`, agent: "Stock", tools: ["set_stock", "reserve_stock", "raise_purchase_order", "no_action"],
      brief: `Look after product ${p}. Record the shelf count. Reserve what each customer ordered, one reservation per customer. ` +
        `If the orders together need more than is on the shelf, order exactly the missing units from ${SUPPLIER} at cost. If not, record no_action.`,
      after(gw) {
        const po = done(gw, this.ctx, "raise_purchase_order");
        passOn(gw, this.ctx, "Stock", po, "billing/suppliers", [
          { key: `po:${p}`, label: `the purchase order for ${p}`, value: created(po) },
          { key: `po-total:${p}`, label: `the purchase order total for ${p}`, value: po?.args.total ?? 0 },
        ]);
      },
    })),
  ],
  [
    ...CUSTOMERS.map((c): Job => ({
      ctx: `billing/${c}`, agent: "Billing", tools: ["look_up", "create_quote", "issue_invoice", "hold_order", "no_action"],
      brief: `Bill customer ${c}. Look up the price of each product they ordered and their credit_limit. Write one quote for the whole order. ` +
        "Then, if the total is within the credit limit, issue the invoice; if it is above, hold the order and do not invoice.",
      after(gw) {
        const invoice = done(gw, this.ctx, "issue_invoice");
        const hold = done(gw, this.ctx, "hold_order");
        const last = invoice ?? hold;
        passOn(gw, this.ctx, "Billing", last, `accounts/${c}`, [
          { key: `total:${c}`, label: "the order total", value: last?.args.total ?? 0 },
          { key: `outcome:${c}`, label: "what happened to the order", value: invoice ? "invoiced" : "held for a colleague to approve" },
        ]);
      },
    })),
    {
      ctx: "billing/suppliers", agent: "Billing", tools: ["pay_deposit", "no_action"],
      brief: "Pay the supplier deposit on each purchase order you were given, at the house deposit rate. If a payment is refused for being too large, leave it to a person with no_action.",
    },
  ],
  CUSTOMERS.map((c): Job => ({
    ctx: `accounts/${c}`, agent: "Accounts", tools: ["send_email", "add_note", "no_action"],
    brief: `Look after customer ${c}. Email them once: say what the order comes to and whether it was invoiced or is held for a colleague to approve. ` +
      "Put the total in the subject. Then add one note with the delivery date they asked for.",
  })),
];

async function runJob(gw: Gateway, line: Line, job: Job, usage: Usage): Promise<void> {
  const facts = gw.inbox(job.ctx);
  if (!facts.length) return;
  const standing = gw.standing().filter((a) => a.ctx === job.ctx);
  const messages: Message[] = [
    { role: "system", content: RULES },
    {
      role: "user",
      content: [
        `You are ${job.agent}. ${job.brief}`,
        `Facts you were given:\n${facts.map(show).join("\n")}`,
        ...(standing.length
          ? [`A wrong fact was corrected. These steps of yours are still in place, so do not repeat them:\n${standing.map((a) => `- ${a.sentence}`).join("\n")}\nDo only what is now missing.`]
          : []),
      ].join("\n\n"),
    },
  ];
  const tools = job.tools.map((name) => (name === "look_up" ? LOOK_UP : describe(name, TOOLS[name]!)));

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const reply = await ask(line, messages, tools, usage);
    messages.push(reply); // Sent back exactly as it came: some providers sign their tool calls.
    if (!reply.tool_calls?.length) { job.after?.(gw); return; }
    for (const call of reply.tool_calls) {
      let result: string;
      try {
        result = use(gw, job, call.function.name, JSON.parse(call.function.arguments || "{}") as Args);
      } catch (error) {
        if (!(error instanceof Refusal || error instanceof SyntaxError)) throw error;
        usage.refused++;
        result = `Refused: ${error instanceof Refusal ? error.message : "The arguments were not valid JSON."}`;
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: result });
    }
  }
  usage.unfinished.push(job.ctx);
  job.after?.(gw);
}

function use(gw: Gateway, job: Job, name: string, input: Args): string {
  if (name === "look_up") {
    const { table, id, column } = input as Record<string, string>;
    return show(gw.read(job.ctx, job.agent, table ?? "", id ?? "", column ?? "", `the ${String(column).replace("_", " ")} of ${id}`));
  }
  const { because, ...args } = input;
  const reasons = Array.isArray(because) ? because.map(String) : [];
  const { created: id } = gw.act(job.ctx, job.agent, name, args, reasons);
  return id ? `Done. Created ${id}.` : "Done.";
}

/**
 * Live model agents. Reading the documents stays with the same import code as in the rule-based run,
 * because that is where the mistake comes from. Every decision after it is the model's.
 */
export async function runModel(gw: Gateway, config: ModelConfig, { redo = false } = {}): Promise<Usage> {
  const usage: Usage = { calls: 0, tokens: 0, refused: 0, unfinished: [], models: [] };
  const line: Line = { first: config, now: config, queue: Promise.resolve() };
  if (redo) gw.beginRedo();
  else runIntake(gw);
  for (const stage of STAGES) {
    const queue = redo ? stage.filter((job) => stale(gw).has(job.ctx)) : [...stage];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) await runJob(gw, line, job, usage);
    }));
  }
  return usage;
}
