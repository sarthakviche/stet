"""Puts a recording together: camera, cursor, click rings, and captions on a dark strip below.

    python compose.py <scene> <clip.mp4>          the whole clip
    python compose.py <scene> <clip.mp4> part 2 4  the second quarter of it, so that parts can be drawn side by side
    python compose.py <scene> <folder> at 1,3,5   single frames, to look at
"""
import json, os, subprocess, sys
import cv2, numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
CW, CH, W, H, FULL, FPS = 2560, 1280, 1920, 960, 1080, 60
STRIP = (12, 12, 13)
RED = (28, 40, 200)
CAPTIONS = json.load(open(os.path.join(HERE, "captions.json"), encoding="utf8"))
cv2.setNumThreads(2)

font = ImageFont.truetype(os.path.join(HERE, "work", "Geist.ttf"), 36)
font.set_variation_by_axes([450])


def pointer(size=50):
    """A plain arrow, drawn large and smoothed down. Returns colour, alpha, and where its tip is."""
    k = 8; p = np.array([[0, 0], [0, 17], [3.9, 13.4], [6.4, 19.2], [8.9, 18.1], [6.5, 12.5], [11.9, 12.2]], float) + 2.2
    s = size / 24 * k; edge = np.zeros((size * k, size * k), np.uint8); fill = edge.copy(); q = (p * s).astype(int)
    cv2.fillPoly(edge, [q], 255); cv2.polylines(edge, [q], True, 255, int(2.4 * s), cv2.LINE_AA); cv2.fillPoly(fill, [q], 255)
    edge, fill = (cv2.resize(x, (size, size), interpolation=cv2.INTER_AREA) / 255.0 for x in (edge, fill)); edge = np.maximum(edge, fill)
    # white edge around a black arrow, so that it reads on a white page
    colour = np.dstack([(edge * (1 - fill)) * 255 + fill * 15] * 3)
    return colour, edge[..., None], 2.2 * size / 24


COLOUR, ALPHA, TIP = pointer()
SHADOW = cv2.GaussianBlur(np.pad(ALPHA[..., 0], 16), (0, 0), 5)[..., None] * 0.35
clamp = lambda u: min(1.0, max(0.0, u))
ease = lambda u: (lambda u: 4 * u**3 if u < 0.5 else 1 - (-2 * u + 2) ** 3 / 2)(clamp(u))
out = lambda u: 1 - (1 - clamp(u)) ** 4


def lay(img, colour, a, x, y):
    h, w = a.shape[:2]; x0, y0, x1, y1 = max(0, x), max(0, y), min(W, x + w), min(H, y + h)
    if x1 <= x0 or y1 <= y0: return
    s = np.s_[y0 - y : y1 - y, x0 - x : x1 - x]; part = img[y0:y1, x0:x1]
    part[:] = np.clip(part * (1 - a[s]) + (0 if colour is None else colour[s]), 0, 255)


def strip(text):
    im = Image.new("RGB", (W, FULL - H), STRIP[::-1]); d = ImageDraw.Draw(im)
    if text: d.text((W / 2, (FULL - H) / 2 - 2), text, font=font, fill=(240, 240, 240), anchor="mm")
    return np.asarray(im)[..., ::-1]


class Scene:
    def __init__(self, sid):
        self.dir = os.path.join(HERE, "raw", sid); m = json.load(open(os.path.join(self.dir, "take.json"), encoding="utf8"))
        self.frames, self.len, ev = m["frames"], m["len"], m["ev"]; self.i, self.base = -1, None
        self.moves = [e for e in ev if e["type"] == "move"]; self.clicks = [e["t"] for e in ev if e["type"] == "click"]
        self.cams = []; self.captions = CAPTIONS.get(sid, [])
        for e in ev:
            if e["type"] != "cam": continue
            z = e["z"]; c = (CW / 2, CH / 2, 1.0)
            if z > 1:
                x, y, w, h = e["r"]; c = (min(max(x + w / 2, CW / 2 / z), CW - CW / 2 / z), min(max(y + h / 2, CH / 2 / z), CH - CH / 2 / z), z)
            self.cams.append((e["t"], c))
        self.strips = {}

    def camera(self, t):
        v = (CW / 2, CH / 2, 1.0)
        for s, c in self.cams:
            if t < s: break
            u = ease((t - s) / 1.4); v = tuple(p + (q - p) * u for p, q in zip(v, c))
        return v

    def cursor(self, t):
        x, y = self.moves[0]["x"] + 420, self.moves[0]["y"] + 260
        for e in self.moves:
            if t < e["t"]: break
            u = ease((t - e["t"]) / e["d"]); bow = np.sin(np.pi * u) * 0.06; dx, dy = e["x"] - x, e["y"] - y
            x, y = x + dx * u - dy * bow, y + dy * u + dx * bow
        return x, y

    def caption(self, t):
        for a, b, text in self.captions:
            if a <= t < b:
                if text not in self.strips: self.strips[text] = strip(text)
                return self.strips[text], min(clamp((t - a) / 0.25), clamp((b - t) / 0.25))
        return None, 0

    def frame(self, t):
        j = self.i
        while j + 1 < len(self.frames) and (self.frames[j + 1][0] <= t or j < 0): j += 1
        if j != self.i: self.i = j; self.base = cv2.imread(os.path.join(self.dir, self.frames[j][1]))
        cx, cy, z = self.camera(t); k = W / CW * z
        A = np.float32([[k, 0, W / 2 - cx * k], [0, k, H / 2 - cy * k]])
        f = cv2.resize(self.base, (W, H), interpolation=cv2.INTER_AREA) if z < 1.001 else cv2.warpAffine(self.base, A, (W, H), flags=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
        shown = max((min(clamp((t - e["t"] + 0.2) / 0.2), clamp((e["t"] + e["d"] + 2.4 - t) / 0.4)) for e in self.moves), default=0)  # hidden while idle
        if shown > 0:
            x, y = self.cursor(t); x, y = x * k + A[0, 2], y * k + A[1, 2]; press = 0.0
            for s in self.clicks:
                d = t - s
                if 0 <= d < 0.55:
                    o = f.copy(); cv2.circle(o, (int(x), int(y)), int(10 + 40 * out(d / 0.55)), RED, 3, cv2.LINE_AA); f = cv2.addWeighted(o, 1 - d / 0.55, f, d / 0.55, 0)
                if -0.06 <= d < 0.22: press = max(press, np.sin(np.pi * (d + 0.06) / 0.28))
            s = 1 - 0.16 * press; n = int(50 * s); a = cv2.resize(ALPHA, (n, n), interpolation=cv2.INTER_AREA)[..., None]; c = cv2.resize(COLOUR, (n, n), interpolation=cv2.INTER_AREA)
            X, Y = int(round(x - TIP * s)), int(round(y - TIP * s)); lay(f, None, SHADOW * shown, X - 14, Y - 11); lay(f, c * shown, a * shown, X, Y)
        text, on = self.caption(t)
        low = strip("") if text is None else (text if on >= 1 else cv2.addWeighted(text, on, strip(""), 1 - on, 0))
        return np.vstack([f, low])


scene, target = Scene(sys.argv[1]), sys.argv[2]
if len(sys.argv) > 3 and sys.argv[3] == "at":
    os.makedirs(target, exist_ok=True)
    for t in map(float, sys.argv[4].split(",")): cv2.imwrite(os.path.join(target, f"{sys.argv[1]}@{t:05.1f}.jpg"), scene.frame(t), [1, 88])
else:
    part, parts = map(int, sys.argv[4:6]) if len(sys.argv) > 5 else (1, 1); total = round(scene.len * FPS)
    ff = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{W}x{FULL}", "-r", str(FPS), "-i", "-", "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-threads", "2", target], stdin=subprocess.PIPE)
    for i in range(total * (part - 1) // parts, total * part // parts): ff.stdin.write(scene.frame(i / FPS).tobytes())
    ff.stdin.close(); ff.wait(); print(sys.argv[1], "done")
