import { HARBOUR } from "../src/agents/scenario.ts";
import type { Plan as BasePlan } from "../src/core/repair.ts";
import type { Sealed } from "../src/core/types.ts";
import { Morning } from "./morning.ts";

export type Plan = BasePlan & { since: number; billed?: number };
export interface Summary { billed: number; left: string[]; person: { what: string; reason: string }[] }
export interface Held { entries: Sealed[]; signature: string }
export type Documents = Record<string, { from: string; subject: string; body: string }>;
export type View = "pipeline" | "records" | "documents" | "journal";

const names = new Map<string, string>([
  ...Object.values(HARBOUR.seed).flat().map((r) => [String(r.id), String(r.name)] as const),
  ...Object.entries(HARBOUR.documents).map(([id, d]) =>
    [id, id.startsWith("order-") ? `Order from ${d.from}` : (id.charAt(0).toUpperCase() + id.slice(1)).replaceAll("-", " ")] as const),
]);

/** All the page knows. The journal is the whole of it: what is on screen is always worked out from `held`. */
export const app = {
  /** A journal kept on a self-hosted server, instead of one this page holds. */
  live: location.hash === "#live",
  model: null as string | null,
  workedBy: [] as string[],
  docs: {} as Documents,
  held: { entries: [], signature: "" } as Held,
  summary: { billed: 0, left: [], person: [] } as Summary,
  morning: new Morning([], names),
  /** How much of the journal is being shown. Dragging the timeline changes this and nothing else. */
  at: 0,
  view: "pipeline" as View,
  lit: null as Map<string, number> | null,
  back: false,
  picked: null as string | null,
  plan: null as Plan | null,
  refresh: (): void => {},
  /** Called when the journal itself has changed, so everything drawn from it is made again. */
  rebuild: (): void => {},
};

export const token = () => sessionStorage.getItem("stet-person");
/** What the server needs to know which journal is meant: the journal itself, or the one it keeps. */
export const mine = () => (app.live ? { live: true } : app.held);
export const readAgain = () => { app.morning = new Morning(app.held.entries, names); };

export async function call(path: string, body?: object): Promise<Response> {
  const headers: Record<string, string> = app.live && token() ? { authorization: `Bearer ${token()}` } : {};
  let response: Response;
  try {
    response = await fetch(path, body ? { method: "POST", body: JSON.stringify(body), headers } : { headers });
  } catch {
    throw new Error("The server cannot be reached. Check your connection and try again.");
  }
  if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? "Something went wrong. Try again.");
  return response;
}

/** Reads a streamed answer line by line, and keeps every entry as it arrives. */
export async function follow(response: Response, onEntry: (entry: Sealed) => void = () => {}): Promise<void> {
  const { held } = app;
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
        if (message.done.usage) app.workedBy = message.done.usage.models;
        held.signature = message.done.signature;
        app.summary = message.done.summary;
        problem = "";
      }
      if (message.failed) { held.signature = message.failed.signature; problem = message.failed.message; }
    }
  }
  if (problem) throw new Error(problem);
}
