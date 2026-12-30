// Draws film.html frame by frame. From the repo root:
//   node video/film/render.cjs film [fps]        -> video/film/silent.mp4 (then mix.py adds the music)
//   node video/film/render.cjs at 1,2.5,6 <dir>  -> stills
// Needs ffmpeg, and playwright-core: set PLAYWRIGHT to its folder if it is not installed here.
const path = require("path"), fs = require("fs"), { spawn } = require("child_process"), { pathToFileURL } = require("url"), { chromium } = require(process.env.PLAYWRIGHT || "playwright-core");
const [, , mode, arg, dir] = process.argv, url = pathToFileURL(path.join(__dirname, "film.html")).href + "#render";
(async () => {
  const b = await chromium.launch(), open = async () => { const p = await b.newPage({ viewport: { width: 1920, height: 1080 } }); p.on("pageerror", (e) => { console.error("PAGE", e.message); process.exitCode = 1; }); await p.goto(url); await p.evaluate(() => ready); return p; };
  if (mode == "at") { fs.mkdirSync(dir, { recursive: true }); const ts = arg.split(","); await Promise.all([0, 1, 2, 3].map(async (k) => { const p = await open(); for (let i = k; i < ts.length; i += 4) { await p.evaluate((t) => seek(t), +ts[i]); await p.screenshot({ path: path.join(dir, (+ts[i]).toFixed(2).padStart(5, "0") + ".jpg"), type: "jpeg", quality: 85 }); } })); }
  else {
    const first = await open(), D = await first.evaluate(() => DUR), fps = +arg || 60, N = Math.round(D * fps), buf = new Map(); let next = 0, sent = 0;
    const ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", fps, "-i", "-", "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-movflags", "+faststart", path.join(__dirname, "silent.mp4")], { stdio: ["pipe", "inherit", "inherit"] });
    await Promise.all(Array.from({ length: 8 }, async (_, k) => { const p = k ? await open() : first; while (next < N) { const i = next++; while (i - sent > 90) await new Promise((r) => setTimeout(r, 15)); await p.evaluate((t) => seek(t), i / fps); buf.set(i, await p.screenshot({ type: "jpeg", quality: 96 })); while (buf.has(sent)) { const f = buf.get(sent); buf.delete(sent++); if (!ff.stdin.write(f)) await new Promise((r) => ff.stdin.once("drain", r)); } } }));
    ff.stdin.end(); await new Promise((r) => ff.on("close", r)); console.log("frames", sent, "of", N);
  }
  await b.close();
})();
