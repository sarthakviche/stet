// Records the product being used. Frames, cursor and camera go to raw/<scene>; compose.py puts them together.
//   node record.cjs <scene,scene|all>
const path = require("path"), fs = require("fs");
const { chromium } = require(process.env.PW || "D:/development/hackathon-projects/voyagehack-relay/web/node_modules/playwright-core");
const SITE = process.env.SITE || "https://stet-undo.vercel.app", LOCAL = process.env.LOCAL || "http://127.0.0.1:4180";
const W = 2560, H = 1280, Z = 2;
const RAW = path.join(__dirname, "raw");
const CSS = `html{zoom:${Z};scrollbar-width:none} *{caret-color:transparent}`;

const kit = (p) => {
  const k = { p, ev: [], t0: 0 };
  const now = () => Date.now() / 1000 - k.t0;
  const log = (type, o = {}) => k.t0 && k.ev.push({ t: +now().toFixed(3), type, ...o });
  const box = async (l) => { const b = await l.first().boundingBox(); if (!b) throw Error("not visible: " + l); return [b.x, b.y, b.width, b.height].map(Math.round); };
  k.at = async (s) => { const d = s - now(); if (d > 0) await p.waitForTimeout(d * 1000); else if (d < -0.4) console.log("   late for", s, "by", (-d).toFixed(1)); };
  k.seen = async (l) => { const [, y, , h] = await box(l); if (y < 60 || y + h > H - 60) await k.scroll(await p.evaluate(() => scrollY) + (y + h / 2 - H * 0.62), 1); };
  k.move = async (l, dx = 0.5, dy = 0.5) => { await k.seen(l); const [x, y, w, h] = await box(l), X = x + w * dx, Y = y + h * dy; log("move", { x: X, y: Y, d: 0.8 }); await p.waitForTimeout(720); await p.mouse.move(X, Y); await p.waitForTimeout(80); };
  k.click = async (l) => { await k.move(l); log("click"); await p.waitForTimeout(110); await p.mouse.down(); await p.mouse.up(); };
  k.zoom = async (l, z) => log("cam", { r: await box(l), z });
  k.wide = () => log("cam", { z: 1 });
  k.scroll = (y, d) => p.evaluate(([y, d]) => new Promise((r) => { document.documentElement.style.scrollBehavior = "auto"; const a = scrollY, s = performance.now(); const f = (n) => { const u = Math.min(1, (n - s) / (d * 1000)); scrollTo(0, a + (y - a) * u * u * (3 - 2 * u)); u < 1 ? requestAnimationFrame(f) : r(); }; requestAnimationFrame(f); }), [y, d]);
  k.y = (sel, off = 0) => p.evaluate(([s, o]) => document.querySelector(s).getBoundingClientRect().top + scrollY - o, [sel, off]);
  k.b = (name) => p.getByRole("button", { name });
  return k;
};

const S = {
  hook: { len: 10.5, setup: async (k) => { await k.p.goto(SITE); await k.p.waitForSelector(".odd svg"); }, run: async (k) => {
    await k.at(3.4); await k.zoom(k.p.locator(".odd"), 2.3); await k.at(10.5);
  } },
  // One uninterrupted use of the site, from the invoice to the result.
  main: { len: 77.5, setup: async (k) => { await k.p.goto(SITE); await k.p.waitForSelector(".odd svg"); await k.p.waitForTimeout(1500); }, run: async (k) => {
    const { p } = k;
    await k.at(0.2); await k.click(k.b("Find out why")); await p.waitForSelector(".trail");
    await k.at(6); await k.zoom(p.locator(".trail"), 1.25);
    await k.at(10); await k.zoom(p.locator(".trail mark"), 1.9);
    await k.at(15.5); k.wide();
    await k.at(17); await k.move(p.locator("#cause input"), 0.7); await k.at(20); await k.click(k.b("See what has to change")); await p.waitForSelector("#plan");
    await k.at(24.5); await k.scroll(await k.y("#plan .ledger", 60), 1.6);
    await k.at(30); await k.scroll(await k.y("#plan .row-a10", 200), 3.5);
    await k.at(36); await k.scroll(await k.y("#plan .row-a19", 200), 3.5);
    await k.at(42); await k.click(k.b("Make these changes"));
    await p.waitForFunction(() => document.querySelector("#plan h2")?.textContent.includes("taken back"), null, { timeout: 15000 });
    await p.waitForSelector("#result"); await p.waitForTimeout(700);
    await k.scroll(await k.y("#plan .row-a19", 160), 1.6);
    await k.at(56); await k.zoom(p.locator("#plan .row-a20 .what"), 1.5);
    await k.at(61.5); k.wide(); await k.at(62.7); await k.scroll(await k.y("#result"), 2);
    await k.at(70); await k.scroll(await k.y("#result .after", 220), 1.4); await k.at(71.8); await k.zoom(p.locator("#result .after > div").first(), 1.45);
    await k.at(77.5);
  } },
  outside: { len: 15, setup: async (k) => {
    const token = JSON.parse(fs.readFileSync(path.join(__dirname, "work/data/secrets.json"), "utf8")).STET_PERSON_TOKEN;
    await k.p.goto(LOCAL); await k.p.evaluate((t) => sessionStorage.setItem("stet-person", t), token);
    await k.p.goto("about:blank"); await k.p.goto(LOCAL + "/#live"); await k.p.waitForSelector(".docs button");
    await k.p.getByRole("button", { name: "V-12 Gate valve" }).first().click(); await k.p.evaluate(() => scrollTo(0, document.querySelector(".docs .fix").getBoundingClientRect().top + scrollY - 700));
  }, run: async (k) => {
    const { p } = k, field = p.locator(".docs .fix input");
    await k.at(0.6); await k.click(field); await p.keyboard.type("41.50", { delay: 110 });
    await k.at(3); await k.click(p.locator(".docs .fix button")); await p.waitForSelector("#plan");
    await k.at(7); await k.scroll(await k.y("#plan .ledger", 200), 1.4);
    await k.at(10); await k.click(k.b("Let all 5 stand")); await k.at(12.2); await k.click(k.b("Make these changes")); await k.at(15);
  } },
};

(async () => {
  const b = await chromium.launch();
  for (const id of !process.argv[2] || process.argv[2] === "all" ? Object.keys(S) : process.argv[2].split(",")) {
    const s = S[id], dir = path.join(RAW, id);
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const c = await b.newContext({ viewport: { width: W, height: H } });
    await c.addInitScript((css) => addEventListener("DOMContentLoaded", () => { const e = document.createElement("style"); e.textContent = css; document.head.append(e); }), CSS);
    const p = await c.newPage(); p.setDefaultTimeout(9000);
    const k = kit(p), cdp = await c.newCDPSession(p), fr = [], writes = []; let n = 0, err = "";
    cdp.on("Page.screencastFrame", (e) => { cdp.send("Page.screencastFrameAck", { sessionId: e.sessionId }).catch(() => {}); const f = String(n++).padStart(5, "0") + ".jpg"; writes.push(fs.promises.writeFile(path.join(dir, f), Buffer.from(e.data, "base64"))); fr.push([e.metadata.timestamp, f]); });
    try {
      if (id === "hook") { k.t0 = Date.now() / 1000; await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88 }); await s.setup(k); k.t0 = Date.now() / 1000; }
      else { await s.setup(k); await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88 }); await p.waitForTimeout(400); k.t0 = Date.now() / 1000; }
      await s.run(k);
    } catch (e) { err = e.message.split("\n").slice(0, 3).join(" | "); await p.screenshot({ path: path.join(dir, "FAIL.png") }).catch(() => {}); }
    await cdp.send("Page.stopScreencast").catch(() => {}); await Promise.all(writes);
    fs.writeFileSync(path.join(dir, "take.json"), JSON.stringify({ id, len: s.len, frames: fr.sort((a, b) => a[0] - b[0]).map(([t, f]) => [+(t - k.t0).toFixed(3), f]), ev: k.ev }));
    console.log(err ? "FAILED" : "ok", id, n, "frames", err); await c.close();
  }
  await b.close();
})();
