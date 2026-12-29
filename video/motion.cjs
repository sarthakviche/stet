// Draws the dark scenes frame by frame.   node motion.cjs <folder> [scene,scene|all] [at 1,2,3]
const path = require("path"), fs = require("fs"), { spawn } = require("child_process"), { pathToFileURL } = require("url");
const { chromium } = require(process.env.PW || "D:/development/hackathon-projects/voyagehack-relay/web/node_modules/playwright-core");
const [out, only = "all", , at] = process.argv.slice(2), FPS = 60;
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ["--allow-file-access-from-files"] });
  const open = async () => { const p = await b.newPage({ viewport: { width: 1920, height: 1080 } }); await p.goto(pathToFileURL(path.join(__dirname, "motion.html")).href); return p; };
  const first = await open(), LEN = await first.evaluate(() => LEN), jobs = only === "all" ? Object.keys(LEN) : only.split(",");
  if (at) { for (const id of jobs) { await first.evaluate((id) => pick(id), id); for (const t of at.split(",").map(Number)) if (t <= LEN[id]) { await first.evaluate(([i, t]) => seek(i, t), [id, t]); await first.screenshot({ path: path.join(out, `${id}@${t.toFixed(1).padStart(4, "0")}.png`) }); } } return b.close(); }
  jobs.sort((x, y) => LEN[y] - LEN[x]);
  await Promise.all([0, 1].map(async () => { const p = await open(); for (let id; (id = jobs.shift()); ) {
    await p.evaluate((id) => pick(id), id);
    const ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-r", String(FPS), "-i", "-", "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-threads", "2", "-x264-params", "rc-lookahead=10", path.join(out, id + ".mp4")], { stdio: ["pipe", "inherit", "inherit"] });
    const done = new Promise((r) => ff.on("close", r)); let last = "", shot;
    for (let i = 0; i < Math.round(LEN[id] * FPS); i++) {
      const now = await p.evaluate(([i, t]) => { seek(i, t); return document.getElementById(i).innerHTML; }, [id, i / FPS]);
      if (now !== last) { shot = await p.screenshot({ type: "jpeg", quality: 95 }); last = now; } // a still moment is drawn once
      if (!ff.stdin.write(shot)) await new Promise((r) => ff.stdin.once("drain", r));
    }
    ff.stdin.end(); await done; console.log(id, "done");
  } }));
  await b.close();
})();
