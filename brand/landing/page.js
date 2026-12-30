// Behaviour for the landing page: the pipeline's clock, the pinned agents, the lit sentence and the ribbed glass.
const still = matchMedia("(prefers-reduced-motion: reduce)").matches, $ = (s, p = document) => p.querySelector(s), $$ = (s, p = document) => [...p.querySelectorAll(s)];
const onScroll = (el, fn) => { let due = 0; const run = () => { due = 0; fn(el.getBoundingClientRect(), innerHeight); }, ask = () => { due ||= requestAnimationFrame(run); }; addEventListener("scroll", ask, { passive: true }); addEventListener("resize", ask); run(); };
const whileSeen = (el, frame) => { let on = false, id = 0, last = 0; const go = (n) => { if (!on) return; frame(Math.min((n - (last || n)) / 1000, .1)); last = n; id = requestAnimationFrame(go); }; new IntersectionObserver(([e]) => { if (e.isIntersecting == on) return; on = e.isIntersecting; last = 0; cancelAnimationFrame(id); if (on) id = requestAnimationFrame(go); }).observe(el); };

{ // hero
  // The story in words, one line per step. Each part lights up as the pipeline reaches it.
  const TELL = [[[.2, "One agent misreads a price. € 1.250 becomes €1.25."]], [[2.6, "The next one sets a price from it,"], [4, "another orders with it,"], [5.2, "another sends the invoice."], [7, "The customer gets it."]],
    [[8.8, "You ask why a pump costs €1.75."], [10, "Stet follows the number back to the line it came from."]], [[12.3, "You correct it once."], [13.3, "Only the work that rested on it is redone."], [16.6, "Everything else is left standing."]]];
  const tell = $("#tell"), lines = TELL.map((parts) => { const s = document.createElement("span"); s.words = parts.flatMap(([from, text]) => text.split(" ").map((w, i) => { const e = document.createElement("i"); e.textContent = w; e.from = from + i * .11; s.append(e, " "); return e; })); tell.append(s); return s; });
  const show = pipeline($("#pipe")), tabs = $$("#steps button[data-at]"), pause = $("#pause"); let t = still ? PIPE.rest : 0, playing = !still;
  const paint = () => { show.draw(t); lines.forEach((l, i) => { const on = t >= PIPE.steps[i][1] && t < (PIPE.steps[i + 1]?.[1] ?? PIPE.length); l.toggleAttribute("data-on", on); if (on) l.words.forEach((w) => w.toggleAttribute("data-lit", t >= w.from)); }); tabs.forEach((b, i) => { const a = PIPE.steps[i][1], z = PIPE.steps[i + 1]?.[1] ?? PIPE.length; b.style.setProperty("--p", Math.min(1, Math.max(0, (t - a) / (z - a)))); b.setAttribute("aria-pressed", t >= a && t < z); }); };
  const label = () => { pause.setAttribute("aria-label", playing ? "Pause" : "Play"); pause.innerHTML = `<svg viewBox="0 0 16 16"><path d="${playing ? "M3 2h4v12H3zM9 2h4v12H9z" : "M4 2l10 6-10 6z"}"/></svg>`; };
  tabs.forEach((b, i) => b.addEventListener("click", () => { t = still ? (PIPE.steps[i + 1]?.[1] ?? PIPE.rest + .1) - .1 : PIPE.steps[i][1]; paint(); }));
  pause.addEventListener("click", () => { playing = !playing; label(); }); label(); paint();
  whileSeen($("#pipe"), (d) => { if (playing) { t = (t + d * .8) % PIPE.length; paint(); } });
}
{ // sentence that lights word by word
  const p = $("#says"), words = p.textContent.trim().split(/\s+/); p.innerHTML = words.map((w, i) => `<span style="--i:${i}">${w} </span>`).join(""); p.style.setProperty("--n", words.length);
  onScroll(p, (r, h) => p.style.setProperty("--p", still ? 1 : Math.min(1, Math.max(0, (h * .85 - r.top) / (r.height + h * .35)))));
}
{ // five agents, one at a time. The tile's pixels rearrange themselves into the next agent's picture
  const stage = $("#stage"), arts = $$(".agent", stage), bars = $$("#bars i"), jump = $$("#jump button"), cv = $("#tile canvas"), c = cv.getContext("2d"), name = $("#tile b"), N = arts.length;
  const sets = arts.map((a) => ICONS[a.dataset.icon].split("|").flatMap((r, y) => [...r].flatMap((ch, x) => (ch == "#" ? [[x, y]] : [])))), most = Math.max(...sets.map((s) => s.length)), rnd = Array.from({ length: most }, (_, i) => (i * 7919 % 101) / 101);
  let pos = 0, shown = -1;
  const paint = () => {
    const i = Math.min(N - 1, Math.floor(pos)), k = pos - i, A = sets[i], B = sets[Math.min(N - 1, i + 1)], W = (cv.width = cv.height = Math.round(cv.clientWidth * devicePixelRatio)), u = W / 12; c.fillStyle = "#fff";
    for (let n = 0; n < most; n++) { const a = A[n * A.length / most | 0], b = B[n * B.length / most | 0], q = Math.min(1, Math.max(0, k * 1.5 - rnd[n] * .5)), e = q * q * (3 - 2 * q), lift = Math.sin(e * Math.PI) * (rnd[n] - .5) * 5; c.fillRect(Math.round((a[0] + (b[0] - a[0]) * e + lift) * u), Math.round((a[1] + (b[1] - a[1]) * e - lift) * u), Math.ceil(u), Math.ceil(u)); }
    const now = Math.round(pos); if (now == shown) return; shown = now; arts.forEach((a, j) => a.toggleAttribute("data-on", j == now)); jump.forEach((b, j) => b.setAttribute("aria-current", j == now)); bars.forEach((b) => b.toggleAttribute("data-on", b.dataset.a == now)); name.textContent = arts[now].dataset.value; $("#count").textContent = arts[now].dataset.count;
  };
  onScroll(stage, (r, h) => { const x = Math.min(N - .001, Math.min(1, Math.max(0, -r.top / (r.height - h))) * N), i = Math.floor(x), k = i == N - 1 ? 0 : Math.max(0, (x - i - .6) / .4); pos = still ? i + Math.round(k) : i + k * k * (3 - 2 * k); paint(); });
  addEventListener("resize", paint);
  jump.forEach((b, i) => b.addEventListener("click", () => scrollTo({ top: stage.getBoundingClientRect().top + scrollY + (i + .25) / N * (stage.offsetHeight - innerHeight), behavior: still ? "auto" : "smooth" })));
}
{ // the marks are drawn once the morning comes into view
  const m = $("#morning"); if (still) m.classList.add("on"); else new IntersectionObserver(([e], o) => { if (e.isIntersecting) { m.classList.add("on"); o.disconnect(); } }, { threshold: .3 }).observe(m);
}
{ // the decision
  const box = $("#answer"), start = box.innerHTML; const wire = () => $$("button[data-say]", box).forEach((b) => b.addEventListener("click", () => { box.innerHTML = '<p role="status" tabindex="-1"></p><button class="undo">Undo</button>'; const p = $("p", box); p.textContent = b.dataset.say; p.focus({ preventScroll: true }); $("button", box).addEventListener("click", () => { box.innerHTML = start; wire(); $("button", box).focus({ preventScroll: true }); }); })); wire();
}
$$("canvas.glass").forEach((cv) => { // Stet's colours through ribbed glass
  const plain = () => { const d = document.createElement("div"); d.className = "glass"; cv.replaceWith(d); }, g = cv.getContext("webgl"); if (!g) return plain(); cv.addEventListener("webglcontextlost", () => { console.warn("glass: context lost"); plain(); }); const sh = (t, s) => { const o = g.createShader(t); g.shaderSource(o, s); g.compileShader(o); return o; }, p = g.createProgram();
  g.attachShader(p, sh(g.VERTEX_SHADER, "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}")); g.attachShader(p, sh(g.FRAGMENT_SHADER, `precision highp float;uniform vec2 size;uniform float time,rib,level;
vec3 ramp(float d){vec3 c=mix(vec3(.129,.047,.039),vec3(.42,.12,.07),smoothstep(-.42,-.12,d));c=mix(c,vec3(.85,.40,.24),smoothstep(-.14,.08,d));return mix(c,vec3(.93,.90,.85),smoothstep(.08,.34,d));}
void main(){vec2 uv=gl_FragCoord.xy/size;float asp=size.x/size.y,n=size.x/rib,f=fract(uv.x*n),x=(floor(uv.x*n)+.5+(f-.5)*3.6)/n*max(asp,.8),t=time*.22;
float w=level+.20*sin(x*2.1+t)+.09*sin(x*4.7-t*1.3)+.05*sin(x*9.+t*.7);vec3 c=ramp((uv.y-w)*(.85+.15*sin(x*3.-t)));c*=1.-.30*pow(f,5.)-.10*pow(1.-f,8.);c+=.04*smoothstep(.12,.3,f)*(1.-smoothstep(.3,.55,f));c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)*.028;gl_FragColor=vec4(c,1.);}`));
  g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) return; g.useProgram(p); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.bindAttribLocation(p, 0, "a"); const loc = g.getAttribLocation(p, "a"); g.enableVertexAttribArray(loc); g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
  const u = (k) => g.getUniformLocation(p, k); let time = 4; const paint = () => { const r = Math.min(devicePixelRatio, 1.5), W = Math.round(cv.clientWidth * r), H = Math.round(cv.clientHeight * r); if (cv.width != W || cv.height != H) { cv.width = W; cv.height = H; g.viewport(0, 0, W, H); } g.uniform2f(u("size"), W, H); g.uniform1f(u("time"), time); g.uniform1f(u("rib"), 34 * r); g.uniform1f(u("level"), +cv.dataset.level); g.drawArrays(g.TRIANGLES, 0, 3); };
  if (still) { paint(); addEventListener("resize", paint); } else whileSeen(cv, (d) => { time += d; paint(); });
});
