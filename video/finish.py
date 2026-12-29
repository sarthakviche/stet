"""Joins the clips and adds the sound: a quiet pad made here from sine tones, and a soft tick on every click.   python finish.py <out.mp4>"""
import json, os, subprocess, sys, wave
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__)); CLIPS = os.path.join(HERE, "work", "clips"); SR = 48000
ORDER = ["hook", "title", "main1", "main2", "main3", "main4", "gate", "trace", "tests", "mcp", "outside", "refused", "numbers", "end"]


def seconds(f):
    return float(subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=duration", "-of", "default=nk=1:nw=1", f], capture_output=True, text=True, check=True).stdout)


files = [os.path.join(CLIPS, n + ".mp4") for n in ORDER]; at, starts = 0.0, {}
for n, f in zip(ORDER, files): starts[n] = at; at += seconds(f)
N = int(at * SR); rng = np.random.default_rng(4); pad = np.zeros((N, 2), np.float32)
CHORDS = [(45, 57, 60, 64, 71), (41, 53, 60, 64, 67), (48, 55, 60, 64, 67), (43, 55, 59, 62, 69)]; D = 10.0
for k in range(int(at / D) + 1):
    s = int(k * D * SR); m = min(N - s, int((D + 5) * SR))
    if m <= 0: break
    t = np.arange(m, dtype=np.float32) / SR; e = np.sin(np.clip(t / 4, 0, 1) * np.clip((D + 5 - t) / 5, 0, 1) * np.pi / 2) ** 2
    for i, note in enumerate(CHORDS[k % 4]):
        f = 440 * 2 ** ((note - 69) / 12); side = 0.5 + 0.32 * (-1) ** i
        x = (np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28)) + 0.35 * np.sin(2 * np.pi * f * 1.003 * t) + 0.12 * np.sin(4 * np.pi * f * t)) * e
        pad[s : s + m, 0] += x * np.sqrt(1 - side); pad[s : s + m, 1] += x * np.sqrt(side)
mix = pad * 10 ** (-29 / 20) / np.sqrt((pad**2).mean()); mix[: SR * 2] *= np.linspace(0, 1, SR * 2)[:, None]; mix[-3 * SR :] *= np.linspace(1, 0, 3 * SR)[:, None]
t = np.arange(int(0.05 * SR)) / SR; tick = np.zeros(int(0.14 * SR))
for f, gain, d in ((1900, 1, 0), (2500, 0.5, 0.075)): i = int(d * SR); tick[i : i + len(t)] += gain * np.sin(2 * np.pi * f * t) * np.minimum(t / 0.0006, 1) * np.exp(-t * 130)
for scene, clip in (("main", "main1"), ("outside", "outside")):
    for e in json.load(open(os.path.join(HERE, "raw", scene, "take.json"), encoding="utf8"))["ev"]:
        if e["type"] == "click": s = int((starts[clip] + e["t"]) * SR); mix[s : s + len(tick)] += (tick * 0.09)[:, None]
wav, lst = os.path.join(CLIPS, "sound.wav"), os.path.join(CLIPS, "list.txt")
with wave.open(wav, "wb") as w: w.setparams((2, 2, SR, 0, "NONE", "")); w.writeframes((np.clip(mix, -0.97, 0.97) * 32767).astype(np.int16).tobytes())
open(lst, "w", encoding="utf8").write("".join(f"file '{f.replace(os.sep, '/')}'\n" for f in files))
subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-i", wav, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", sys.argv[1]], check=True)
print(json.dumps({k: round(v, 1) for k, v in starts.items()}), "total", round(at, 1))
