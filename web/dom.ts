export type Child = Node | string | null | false | undefined;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

export function s(tag: string, props: Record<string, string | number> = {}, ...children: Node[]): SVGElement {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}

export const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const narrow = matchMedia("(max-width: 860px)");
/** On a phone the panel and the views are one long page, so whatever just changed is brought into sight. */
export const bring = (el: Element) => { if (narrow.matches) el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" }); };
export const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const status = document.getElementById("status")!;
let fading = 0;
/** One line at the foot of the screen. It goes by itself unless it is told to stay. */
export function say(text: string, stay = false): void {
  clearTimeout(fading);
  status.textContent = text;
  if (text && !stay) fading = window.setTimeout(() => { status.textContent = ""; }, 7000);
}

/** Runs what a button does. While it works the button is off, and a problem is shown in words. */
export const press = (work: () => Promise<void> | void) => async (event: Event) => {
  event.preventDefault();
  const button = event.currentTarget instanceof HTMLFormElement ? event.currentTarget.querySelector("button")! : event.currentTarget as HTMLButtonElement;
  button.disabled = true;
  say("");
  try { await work(); } catch (error) { say((error as Error).message); }
  button.disabled = false;
};

/** Drawn on a grid of 12 by 12, one character per pixel. */
const ICONS: Record<string, string> = {
  Intake: "############|#..........#|#.######...#|#..........#|#.########.#|#..........#|#.#####....#|#..........#|#.########.#|#..........#|#..........#|############",
  Pricing: "##........##|##.......##.|........##..|.......##...|......##....|.....##.....|....##......|...##.......|..##........|.##.......##|##........##|............",
  Stock: "############|#....##....#|#....##....#|#....##....#|#..........#|#..........#|#..........#|#..........#|#......###.#|#......###.#|#..........#|############",
  Billing: ".##########.|.#........#.|.#.######.#.|.#........#.|.#.###..#.#.|.#........#.|.#.###..#.#.|.#........#.|.#.....##.#.|.#........#.|.##.##.##.#.|.#.##.##.##.",
  Accounts: "............|############|##........##|#.##....##.#|#...#..#...#|#....##....#|#..........#|#..........#|#..........#|#..........#|############|............",
  Other: "....####....|...######...|...##..##...|...##..##...|...######...|....####....|............|..########..|.##########.|.##......##.|.##......##.|.##......##.",
};
export function icon(name: string): SVGElement {
  const d = (ICONS[name] ?? ICONS.Other!).split("|").flatMap((row, y) => [...row].flatMap((c, x) => (c === "#" ? [`M${x} ${y}h1v1h-1z`] : []))).join("");
  return s("svg", { viewBox: "0 0 12 12", "aria-hidden": "true", "shape-rendering": "crispEdges" }, s("path", { d, fill: "currentColor" }));
}
