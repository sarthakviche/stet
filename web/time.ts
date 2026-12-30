import type { Sealed } from "../src/core/types.ts";
import { calm, h, pause, s } from "./dom.ts";
import { app } from "./state.ts";

const HEIGHT: Partial<Record<Sealed["type"], number>> = { fact: 9, action: 22, reverse: 22, person: 22, retract: 30, refused: 22 };
/** Milliseconds each kind of entry stays on screen while the morning plays. */
const HOLD: Partial<Record<Sealed["type"], number>> = { action: 80, reverse: 150, person: 150, retract: 300 };

/** The journal as a line of ticks. Dragging along it shows the company at any moment, before or after a repair. */
export class Timeline {
  #ticks = s("svg", { preserveAspectRatio: "none", "aria-hidden": "true" });
  #range = h("input", { type: "range", min: 1, "aria-label": "Moment in the journal", oninput: () => { this.#playing++; app.at = Number(this.#range.value); app.refresh(); } });
  #label = h("output");
  #button = h("button", { class: "plain", onclick: () => { void this.play(1); } }, "Replay");
  #playing = 0;
  readonly root = h("footer", { class: "time" }, this.#button, h("div", { class: "ticks" }, this.#ticks, this.#range), this.#label);

  build(): void {
    const { entries } = app.held;
    this.#ticks.setAttribute("viewBox", `0 0 ${entries.length} 32`);
    this.#ticks.replaceChildren(...entries.map((e, i) => {
      const tall = HEIGHT[e.type] ?? 4;
      return s("rect", { x: i + .2, width: .6, y: 32 - tall, height: tall, class: ["reverse", "person", "retract"].includes(e.type) ? "red" : "" });
    }));
    this.#range.max = String(entries.length);
  }

  paint(): void {
    const { entries } = app.held;
    this.#range.value = String(app.at);
    this.#range.setAttribute("aria-valuetext", `Entry ${app.at} of ${entries.length}`);
    [...this.#ticks.children].forEach((tick, i) => tick.classList.toggle("later", i >= app.at));
    this.#label.textContent = app.at === entries.length ? `${entries.length} entries` : `${app.at} of ${entries.length}`;
  }

  /** Plays the journal forward to its end. Anything that moves the timeline stops it. */
  async play(from: number, pace = 1, each: (entry: Sealed) => void = () => {}): Promise<void> {
    const mine = ++this.#playing;
    const { entries } = app.held;
    if (!calm) {
      for (app.at = from; app.at < entries.length; app.at++) {
        const hold = HOLD[entries[app.at]!.type];
        if (!hold) continue;
        app.refresh();
        each(entries[app.at]!);
        await pause(hold * pace);
        if (mine !== this.#playing || entries !== app.held.entries) return;
      }
    }
    app.at = entries.length;
    app.refresh();
  }

  finish(): void {
    this.#playing++;
    app.at = app.held.entries.length;
  }
}
