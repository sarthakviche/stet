import { h, icon, plural, s } from "./dom.ts";
import { type Action, type FactEntry, idOf, type Morning, READING, type Slot } from "./morning.ts";

export interface Look {
  /** How many journal entries have happened yet. */
  at: number;
  /** What to light up, with the number of steps each thing is from where the trail starts. */
  lit: Map<string, number> | null;
  /** True when the trail runs from an action back to its source. */
  back: boolean;
  struck: Set<string>;
  doubt: Set<string>;
  /** Mark everything that stays with the proofreader's dots. */
  dots: boolean;
  picked: string | null;
}

type Point = [x: number, y: number];

/** A line through the points, with its corners rounded. */
function rounded(all: Point[]): string {
  const points = all.filter((p, i) => !i || p[0] !== all[i - 1]![0] || p[1] !== all[i - 1]![1]);
  return points.map(([x, y], i) => {
    const before = points[i - 1];
    const after = points[i + 1];
    if (!before) return `M${x} ${y}`;
    if (!after) return `L${x} ${y}`;
    const near = ([px, py]: Point): string => {
      const far = Math.hypot(px - x, py - y);
      const k = Math.min(7, far / 2) / far;
      return `${x + (px - x) * k} ${y + (py - y) * k}`;
    };
    return `L${near(before)}Q${x} ${y} ${near(after)}`;
  }).join("");
}

interface Place { slot: Slot; card: HTMLButtonElement; shown: string }
interface Wire { from: number; to: number; item: Action; source: string; path: SVGElement }
interface Column { name: string; tile: HTMLElement; count: HTMLElement; places: number[] }

/** The agents, what each of them did, and what every action was built on. Drawn from the journal, never by hand. */
export class PipelineMap {
  readonly root = h("div", { class: "map", tabindex: "-1" });
  #board = h("div", { class: "board" });
  #wires = s("svg", { class: "wires", "aria-hidden": "true" });
  #places: Place[] = [];
  #paths: Wire[] = [];
  #columns: Column[] = [];
  #where = new Map<string, number>();
  #morning!: Morning;
  #look!: Look;
  /** Where the first repair begins in the journal. What agents do after it is new. */
  #mended = Infinity;
  #pick: (item: FactEntry | Action) => void;

  constructor(pick: (item: FactEntry | Action) => void) {
    this.#pick = pick;
    this.root.append(this.#board);
    new ResizeObserver(() => { if (this.#look) this.#route(); }).observe(this.#board);
    document.fonts.ready.then(() => { if (this.#look) this.#route(); });
  }

  build(morning: Morning): void {
    this.#morning = morning;
    this.#mended = morning.entries.find((e) => e.type === "retract")?.seq ?? Infinity;
    this.#places = [];
    this.#paths = [];
    this.#where.clear();
    this.#columns = morning.columns.map((name) => {
      const count = h("span");
      return { name, count, tile: h("div", { class: "tile" }, h("h2", {}, name), count, icon(name)), places: [] };
    });
    this.#wires.replaceChildren();
    this.#board.replaceChildren(this.#wires, ...this.#columns.map((column) => {
      const jobs = new Map<string, HTMLElement>();
      morning.slots.forEach((slot, i) => {
        if (slot.column !== column.name) return;
        const card = h("button", { class: "card", onclick: () => { const now = this.#now(slot); if (now) this.#pick(now); } });
        this.#places[i] = { slot, card, shown: "" };
        slot.items.forEach((item) => this.#where.set(idOf(item), i));
        column.places.push(i);
        if (!jobs.has(slot.job)) {
          const title = morning.jobName(slot.job);
          jobs.set(slot.job, h("div", { class: "job" }, title && h("h3", {}, title)));
        }
        jobs.get(slot.job)!.append(card);
      });
      return h("section", { class: "column" }, column.tile, ...jobs.values());
    }));
    this.#board.style.setProperty("--columns", String(this.#columns.length));
    morning.slots.forEach((slot, to) => slot.items.forEach((item) => {
      if (item.type !== "action") return;
      for (const source of morning.inputs(item)) {
        const from = this.#where.get(source);
        if (from === undefined || from === to) continue;
        const path = s("path", { pathLength: 1 });
        this.#paths.push({ from, to, item, source, path });
        this.#wires.append(path);
      }
    }));
  }

  /** What stands in a slot at the moment being shown. */
  #now(slot: Slot): FactEntry | Action | undefined {
    return slot.items.findLast((i) => i.seq < this.#look.at);
  }

  paint(look: Look): void {
    this.#look = look;
    const { gone, wrong } = this.#morning;
    const isGone = (id: string) => (gone.get(id)?.seq ?? Infinity) < look.at;
    let moved = false;
    for (const place of this.#places) {
      const past = place.slot.items.filter((i) => i.seq < look.at);
      const now = past.at(-1);
      const state = past.map(idOf).join();
      if (state !== place.shown) { this.#fill(place, past); place.shown = state; moved = true; }
      const id = now ? idOf(now) : "";
      const struck = !!now && (look.struck.has(id) || isGone(id));
      const changed = past.length > 1 || (now?.type === "action" && now.seq > this.#mended);
      const c = place.card.classList;
      c.toggle("later", !now);
      c.toggle("struck", struck);
      c.toggle("changed", changed && !struck);
      c.toggle("doubt", look.doubt.has(id));
      c.toggle("stands", look.dots && !!now && now.type === "action" && !struck && !changed && !look.doubt.has(id));
      c.toggle("lit", !!look.lit?.has(id));
      c.toggle("dim", !!look.lit && !look.dots && !look.lit.has(id));
      c.toggle("wrong", !!look.lit && look.lit.get(id) === 0 && !look.back || wrong.has(id));
      c.toggle("picked", look.picked === id && !!id);
      place.card.disabled = !now;
      place.card.style.setProperty("--step", String(look.lit?.get(id) ?? 0));
    }
    for (const column of this.#columns) {
      const shown = column.places.flatMap((i) => this.#now(this.#places[i]!.slot) ?? []).filter((i) => !isGone(idOf(i)));
      const bad = shown.filter((i) => look.struck.has(idOf(i)));
      // One red tile at most: the one where the mistake came in.
      column.tile.classList.toggle("bad", !!look.lit && shown.some((i) => i.type === "fact" && look.lit!.has(idOf(i))) && (look.back ? look.lit.size === 3 : true));
      column.tile.classList.toggle("hit", bad.length > 0);
      column.tile.classList.toggle("idle", !shown.length);
      const what = column.name === READING ? plural(shown.length, "value") : plural(shown.length, "action");
      column.count.textContent = bad.length && column.name !== READING ? `${bad.length} of ${shown.length} to go` : what;
    }
    const depth = [...(look.lit?.values() ?? [])].reduce((a, b) => Math.max(a, b), 0);
    for (const wire of this.#paths) {
      const { item, source, path } = wire;
      const lit = !!look.lit?.has(item.id) && look.lit.has(source);
      const live = item.seq < look.at && !isGone(item.id) && (!isGone(source) || lit);
      path.setAttribute("class", !live && !lit ? "off" : lit ? `lit${look.back ? " back" : ""}` : look.lit ? "quiet" : "");
      if (lit) {
        const step = look.back ? look.lit!.get(item.id)! : Math.min(look.lit!.get(source)!, depth);
        (path as SVGPathElement).style.setProperty("--step", String(step));
        this.#wires.append(path);
      }
    }
    if (moved) this.#route();
  }

  #fill(place: Place, past: (FactEntry | Action)[]): void {
    const m = this.#morning;
    const now = past.at(-1) ?? place.slot.items[0]!;
    const [label, value] = m.words(now);
    const before = past.slice(0, -1).at(-1);
    place.card.replaceChildren(h("span", { class: "label" }, label), ...(before ? [h("s", {}, m.words(before)[1])] : []), h("b", {}, value));
    place.card.title = now.type === "action" ? now.sentence : `${m.jobName(now.fact.document ?? "")}: ${now.fact.quote ?? now.fact.label}`;
  }

  /** Wires turn only in the gutters. A column in between is crossed where it has a gap, so no wire touches a card it is not about. */
  #route(): void {
    const box = this.#board.getBoundingClientRect();
    if (!box.width) return;
    this.#wires.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
    const spot = (el: Element) => { const r = el.getBoundingClientRect(); return { l: r.left - box.left, r: r.right - box.left, y: r.top - box.top + r.height / 2, t: r.top - box.top }; };
    const columnOf = new Map(this.#columns.flatMap((c, i) => c.places.map((p) => [p, i] as const)));
    const gaps = this.#columns.map((c) => {
      const jobs = [...c.tile.parentElement!.querySelectorAll(".job")].map((j) => j.getBoundingClientRect());
      return { l: spot(c.tile).l, ys: [...jobs.map((j) => j.top - box.top - 7), (jobs.at(-1)?.bottom ?? 0) - box.top + 10] };
    });
    for (const { from, to, path } of this.#paths) {
      const a = spot(this.#places[from]!.card);
      const b = spot(this.#places[to]!.card);
      const same = columnOf.get(from) === columnOf.get(to);
      const points: Point[] = [[same ? a.l : a.r, a.y]];
      const turn = (x: number, y: number) => { const [, was] = points.at(-1)!; points.push([x, was], [x, y]); };
      const [first, last] = [columnOf.get(from)!, columnOf.get(to)!];
      for (let c = first + 1; c < last; c++) {
        const [, y] = points.at(-1)!;
        turn(gaps[c]!.l - 12 - first * 6, gaps[c]!.ys.reduce((best, g) => (Math.abs(g - y) + Math.abs(g - b.y) < Math.abs(best - y) + Math.abs(best - b.y) ? g : best)));
      }
      turn(same ? b.l - 8 : b.l - 12 - first * 6, b.y);
      path.setAttribute("d", rounded([...points, [b.l, b.y]]));
    }
    this.#board.querySelector(".bus")?.remove();
    const tiles = this.#columns.map((c) => spot(c.tile));
    const at = (name: string) => this.#columns.findIndex((c) => c.name === name);
    const bus = s("g", { class: "bus" });
    const join = (from: number, to: number, high: number) => {
      const [a, b] = [tiles[from]!, tiles[to]!];
      if (high) {
        const x = a.r - 22 - high / 3;
        const end = b.l + 26 + high / 3;
        bus.append(s("path", { d: `M${x} ${a.t}V${a.t - high + 10}Q${x} ${a.t - high} ${x + 10} ${a.t - high}H${end - 10}Q${end} ${a.t - high} ${end} ${a.t - high + 10}V${b.t - 1}M${end - 5} ${b.t - 6}L${end} ${b.t - 1}L${end + 5} ${b.t - 6}` }));
      } else bus.append(s("path", { d: `M${a.r} ${a.y}H${b.l - 1}M${b.l - 6} ${a.y - 5}L${b.l - 1} ${a.y}L${b.l - 6} ${a.y + 5}` }));
    };
    // Who hands work to whom, read from the wires themselves.
    const links = new Set(this.#paths.map(({ from, to }) => `${columnOf.get(from)}>${columnOf.get(to)}`));
    for (const link of links) {
      const [from, to] = link.split(">").map(Number) as [number, number];
      if (to > from) join(from, to, to === from + 1 ? 0 : from === at(READING) ? 34 : 18);
    }
    this.#wires.prepend(bus);
  }

  /** On a narrow screen, bring something into view sideways without moving the page. */
  reveal(id: string): void {
    const place = this.#places[this.#where.get(id) ?? -1];
    if (place) this.root.scrollTo({ left: place.card.offsetLeft + (place.card.offsetParent as HTMLElement).offsetLeft - this.root.clientWidth / 2 + place.card.offsetWidth / 2, behavior: "smooth" });
  }
}
