// The whole story as a function of time. pipeline(el).draw(t) shows second t, so a page can play it and a film can render it.
const ICONS = { // pixel drawings, one character per pixel
  Intake: "############|#..........#|#.######...#|#..........#|#.########.#|#..........#|#.#####....#|#..........#|#.########.#|#..........#|#..........#|############",
  Pricing: "####......##|#..#.....##.|#..#....##..|####...##...|......##....|.....##.....|....##......|...##...####|..##....#..#|.##.....#..#|##......####|............",
  Stock: "############|#....##....#|#....##....#|#....##....#|#..........#|#..........#|#..........#|#..........#|#......###.#|#......###.#|#..........#|############",
  Billing: ".##########.|.#........#.|.#.######.#.|.#........#.|.#.###..#.#.|.#........#.|.#.###..#.#.|.#........#.|.#.....##.#.|.#........#.|.##.##.##.#.|.#.##.##.##.",
  Accounts: "............|############|##........##|#.##....##.#|#...#..#...#|#....##....#|#..........#|#..........#|#..........#|#..........#|############|............",
  You: "....####....|...######...|...##..##...|...##..##...|...######...|....####....|............|..########..|.##########.|.##......##.|.##......##.|.##......##.",
  Customer: "...######...|...#....#...|...#.##.#...|...#....#...|...#.##.#...|####....####|#..#.##.#..#|#..#....#..#|#..#.##.#..#|#..#....#..#|#..#.##.#..#|############",
  chip: "............|.##.#######.|.##.#######.|............|............|.##.#######.|.##.#######.|............|............|.##.#######.|.##.#######.|............" };
const PIPE = { length: 22, rest: 19, steps: [["Read wrong", 0], ["Passed on", 2.5], ["Traced back", 8.8], ["Put right", 12.3]] };

function pipeline(host) {
  const INK = "#1d0f0c", IDLE = "#54443e", RED = "#c5281b", LINE = "#1d0f0c", NS = "http://www.w3.org/2000/svg";
  const clamp = (x) => Math.min(1, Math.max(0, x)), at = (t, a, b) => clamp((t - a) / (b - a)), out = (x) => 1 - (1 - x) ** 4, io = (x) => (x < .5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2);
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), mix = (a, b, k) => (([p, q]) => `rgb(${p.map((v, i) => Math.round(v + (q[i] - v) * k))})`)([hex(a), hex(b)]);
  // name, wrong value, right value, when it goes wrong, when it is put right, its actions (x rested on the wrong number)
  const T = [["Intake", "€1.25", "€1,250", 2, 12.9, ""], ["Pricing", "€1.75", "€1,750", 3.4, 13.9, "xx...."], ["Stock", "€2.50", "€2,500", 4.8, 14.9, "...x........"],
    ["Billing", "€546.00", "€7,539", 5.8, 15.5, "xx..xxx."], ["Accounts", "Invoiced", "Corrected", 7, 16.4, "x...x."], ["Customer", "€546.00", "On hold", 8.1, 17.2, ""], ["You", "", "", 99, 99, ""]];
  // from the outside, between agents (dashed), and back out. label, start and end going wrong, start and end coming right
  const E = [["", 1.3, 2, 12.3, 12.9], ["€1.25", 2.6, 3.4, 13.1, 13.9], ["€1.25", 4, 4.8, 14.1, 14.9], ["€1.75", 4, 5.8, 14.1, 15.5], ["€2.50", 5, 5.8, 14.9, 15.5], ["€546", 6.2, 7, 15.7, 16.4], ["", 7.3, 8.1, 16.5, 17.2]];
  const WIDE = { w: 1200, h: 650, s: 118, card: [325.5, 36, 333.5, 118], box: [70, 226, 1060, 246], tiles: [[110, 290], [325.5, 290], [541, 290], [756.5, 290], [972, 290], [541, 508], [972, 36]], you: [950, 95, "end"],
    edges: [[[325, 95], [169, 95], [169, 290]], [[228, 349], [325, 349]], [[443, 349], [541, 349]], [[384, 290], [384, 258], [815, 258], [815, 290]], [[659, 349], [756, 349]], [[874, 349], [972, 349]], [[1031, 456], [1031, 567], [659, 567]]],
    chips: [[247, 95], [274, 349], [489, 349], [600, 258], [705, 349], [920, 349], [845, 567]] };
  const TALL = { w: 390, h: 934, s: 104, card: [16, 8, 358, 96], box: [6, 134, 378, 548], tiles: [[30, 178], [256, 178], [30, 360], [256, 360], [256, 542], [30, 720], [256, 822]], you: [238, 874, "end"],
    edges: [[[82, 104], [82, 178]], [[134, 230], [256, 230]], [[290, 316], [290, 336], [82, 336], [82, 360]], [[326, 316], [326, 360]], [[134, 412], [256, 412]], [[308, 498], [308, 542]], [[308, 684], [308, 772], [134, 772]]],
    chips: [null, [192, 230], [186, 336], null, [192, 412], null, [221, 772]] };
  const el = (tag, a = {}, parent, text) => { const n = document.createElementNS(NS, tag); for (const k in a) n.setAttribute(k, a[k]); if (text != null) n.textContent = text; parent?.append(n); return n; };
  const pixels = (name, x, y, px, parent, fill) => { let d = ""; ICONS[name].split("|").forEach((r, j) => [...r].forEach((c, i) => c == "#" && (d += `M${(x + i * px).toFixed(2)} ${(y + j * px).toFixed(2)}h${px}v${px}h-${px}z`))); return el("path", { d, fill, "shape-rendering": "crispEdges" }, parent); };
  const route = (p, r = 20) => p.map(([x, y], i) => { if (!i) return `M${x} ${y}`; const n = p[i + 1]; if (!n) return `L${x} ${y}`; const [a, b] = p[i - 1], k = Math.min(r, Math.hypot(x - a, y - b) / 2, Math.hypot(n[0] - x, n[1] - y) / 2), u = (q) => [x + Math.sign(q[0] - x) * k, y + Math.sign(q[1] - y) * k]; return `L${u([a, b])}Q${x} ${y} ${u(n)}`; }).join("");
  const arrow = (p) => { const [x, y] = p.at(-1), [a, b] = p.at(-2), dx = Math.sign(x - a), dy = Math.sign(y - b), k = 7; return `M${x - dx * k - dy * k} ${y - dy * k - dx * k}L${x} ${y}L${x - dx * k + dy * k} ${y - dy * k + dx * k}`; };
  const mixed = (k) => "#" + hex(RED).map((v, i) => Math.round(v + (hex(INK)[i] - v) * k).toString(16).padStart(2, "0")).join("");
  let L, now = 0, tiles, edges, svg, scan, mark, says;

  function build(next) {
    L = next; host.replaceChildren(); const s = L.s;
    svg = el("svg", { viewBox: `0 0 ${L.w} ${L.h}`, "aria-hidden": "true", style: "display:block;width:100%;height:auto;font-family:Geist,system-ui,sans-serif;letter-spacing:-.02em;font-variant-numeric:tabular-nums" }, host);
    const [bx, by, bw, bh] = L.box; el("rect", { x: bx, y: by, width: bw, height: bh, rx: 26, fill: "none", stroke: "#a3968a", "stroke-width": 2, "stroke-dasharray": "6 6" }, svg);
    edges = E.map(([label], i) => {
      const p = L.edges[i], d = route(p), dash = i && i < 6 ? "6 5" : "none", g = el("g", { fill: "none", "stroke-width": 2 }, svg), base = el("path", { d, stroke: LINE, "stroke-dasharray": dash }, g), head = el("path", { d: arrow(p), stroke: LINE }, g);
      const id = "m" + Math.random().toString(36).slice(2), m = el("mask", { id, maskUnits: "userSpaceOnUse", x: 0, y: 0, width: L.w, height: L.h }, g), reveal = el("path", { d, stroke: "#fff", "stroke-width": 14, fill: "none" }, m), hot = el("path", { d, stroke: RED, "stroke-width": 3.5, "stroke-dasharray": dash, mask: `url(#${id})` }, g), len = base.getTotalLength();
      reveal.style.strokeDasharray = `${len} ${len}`;
      let chip, text; if (L.chips[i]) { const [x, y] = L.chips[i]; chip = el("g", {}, svg); chip.bg = el("rect", { x: x - 21, y: y - 21, width: 42, height: 42, rx: 4, fill: "#fffdf6", stroke: LINE, "stroke-width": 1.5 }, chip); chip.ic = pixels("chip", x - 12, y - 12, 2, chip, INK);
        const side = i == 3; if (label) text = el("text", { x: side ? x + 31 : x, y: side ? y + 6 : y - 31, "text-anchor": side ? "start" : "middle", "font-size": 17, "font-weight": 500, stroke: "#ece8dd", "stroke-width": 6, "paint-order": "stroke" }, svg, label); }
      const dot = el("rect", { width: 14, height: 14, x: -7, y: -7, rx: 2 }, svg); return { base, head, reveal, hot, len, chip, text, dot };
    });
    const [cx, cy, cw, ch] = L.card, g = el("g", {}, svg); el("rect", { x: cx, y: cy, width: cw, height: ch, rx: 8, fill: "#fffdf6", stroke: LINE, "stroke-width": 1.5 }, g); el("text", { x: cx + 18, y: cy + 31, "font-size": 17, fill: INK }, g, "Price list");
    const q = { x: cx + 18, y: cy + ch - 24, "font-size": 18, "font-family": "Geist Mono,monospace", "letter-spacing": "-.05em", fill: INK }, line = el("text", q, g, "P-40 Booster pump: € 1.250"), w = 26 * 9.9; scan = el("rect", { x: cx + 14, y: q.y - 20, height: 28, fill: "#ff5a40", opacity: .28 }, null); g.insertBefore(scan, line); mark = el("rect", { x: cx + 18 + 19 * 9.9, y: q.y + 8, width: 7 * 9.9, height: 3.5, fill: RED }, g); scan.full = w + 8;
    tiles = T.map(([name, , , , , acts], i) => {
      const [x, y] = L.tiles[i], g = el("g", {}, svg), bg = el("rect", { x, y, width: s, height: s, rx: 8 }, g); el("text", { x: x + 13, y: y + 26, "font-size": 17, fill: "#fff" }, g, name);
      const old = el("text", { x: x + 13, y: y + 50, "font-size": 19, "font-weight": 500, fill: "#fff" }, g, T[i][1]), fresh = el("text", { x: x + 13, y: y + 50, "font-size": 19, "font-weight": 500, fill: "#fff" }, g, T[i][2]), px = s < 110 ? 2.5 : 3; pixels(name, x + s - 12 * px - 12, y + s - 12 * px - 12, px, g, "#fff");
      const step = s / 6, marks = [...acts].map((c, k) => { const mx = x + step * (k % 6 + .5), my = y + s + 15 + 15 * Math.floor(k / 6); return { bad: c == "x", dot: el("circle", { cx: mx, cy: my, r: 4 }, g), bar: c == "x" && el("rect", { x: mx - 6.5, y: my - 2.5, width: 13, height: 5, fill: RED }, g), mx }; });
      return { bg, old, fresh, marks, y: y + 50 };
    });
    const [yx, yy, anchor] = L.you; says = ["€1.75 for a pump?", "It is €1,250.", "10 taken back.|22 left standing."].map((s) => { const g = el("g", {}, svg), ls = s.split("|"); ls.forEach((l, i) => el("text", { x: yx, y: yy + 8 + (i - (ls.length - 1) / 2) * 27, "text-anchor": anchor, "font-size": 22, fill: INK, "letter-spacing": "-.03em" }, g, l)); return g; });
    draw(now);
  }
  function draw(t) {
    now = t; const end = 1 - at(t, PIPE.length - .6, PIPE.length);
    scan.setAttribute("width", scan.full * io(at(t, .3, 1.2)) * (1 - at(t, 12.3, 12.8))); mark.setAttribute("opacity", at(t, 11.4, 11.6) * end);
    tiles.forEach((n, i) => {
      const [, , , a, b] = T[i], bad = at(t, a, a + .25), ok = at(t, b, b + .35), me = i > 4; n.bg.setAttribute("fill", mix(me ? INK : IDLE, RED, i == 6 ? 0 : bad * (1 - ok) * end)); if (ok && i < 6) n.bg.setAttribute("fill", mix(me ? INK : IDLE, mixed(ok), end));
      n.old.setAttribute("opacity", out(at(t, a, a + .4)) * (1 - at(t, b - .05, b + .12))); n.old.setAttribute("y", n.y - 10 * io(ok)); const f = out(at(t, b + .15, b + .6)) * end; n.fresh.setAttribute("opacity", f); n.fresh.setAttribute("y", n.y + 10 * (1 - f));
      n.marks.forEach((m, k) => { const v = at(t, a + .1 + k * .05, a + .3 + k * .05) * end, c = m.bad ? io(at(t, b + .1, b + .5)) : 0; m.dot.setAttribute("r", 4 * out(v) * (1 - c)); m.dot.setAttribute("fill", m.bad ? RED : INK); if (m.bar) { m.bar.setAttribute("width", 13 * c * end); } });
    });
    edges.forEach((e, i) => {
      const [, a, b, c, d] = E[i], p = io(at(t, a, b)), q = io(at(t, c, d)); // walking back runs from the customer to the source
      const order = [6, 5, 3, 1, 0].indexOf(i), s = 9.4 + order * .4, r = order < 0 ? 0 : at(t, s, s + .4);
      e.reveal.style.strokeDashoffset = -e.len * q + (q ? 0 : e.len * (1 - p)); e.hot.setAttribute("opacity", p > 0 && q < 1 ? 1 : 0); e.hot.setAttribute("stroke-width", r > 0 && t < 12.3 ? 5.5 : 3.5); const fade = t > 9 && t < 12.3 && order < 0 ? .3 : 1; e.hot.style.opacity = fade;
      e.head.setAttribute("stroke", p == 1 && q < 1 ? RED : LINE);
      const run = p > 0 && p < 1 ? [p, RED] : r > 0 && r < 1 ? [1 - r, RED] : q > 0 && q < 1 ? [q, INK] : null; e.dot.setAttribute("opacity", run ? 1 : 0); if (run) { const z = e.base.getPointAtLength(e.len * run[0]); e.dot.setAttribute("transform", `translate(${z.x} ${z.y})`); e.dot.setAttribute("fill", run[1]); }
      const on = p > .5 && q < .5 ? 1 : 0; if (e.chip) { e.chip.bg.setAttribute("fill", on ? RED : "#fffdf6"); e.chip.bg.setAttribute("stroke", on ? RED : LINE); e.chip.ic.setAttribute("fill", on ? "#fff" : INK); }
      if (e.text) { e.text.setAttribute("opacity", at(p, .45, .6) * (1 - at(q, .35, .5))); e.text.setAttribute("fill", RED); }
    });
    [[8.8, 12.1], [12.3, 17.6], [17.9, 99]].forEach(([a, b], i) => { const v = out(at(t, a, a + .5)) * (1 - at(t, b, b + .2)) * end; says[i].setAttribute("opacity", v); says[i].setAttribute("transform", `translate(0 ${(1 - v) * 8})`); });
  }
  const fit = () => { const next = host.clientWidth < 640 ? TALL : WIDE; if (next != L) build(next); };
  fit(); new ResizeObserver(fit).observe(host);
  return { draw };
}
