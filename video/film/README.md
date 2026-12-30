# The Stet film

55 seconds, music only. `film.html` is the whole film as a function of time: open it to watch it, or render it.

```
node video/film/render.cjs film 60     # silent.mp4, about 5 minutes
python video/film/music.py             # music.wav, written in code, no samples
ffmpeg -i silent.mp4 -i music.wav -c:v copy -af volume=-2.4dB -c:a aac -b:a 256k stet-film.mp4
```

The copy the site plays is `brand/landing/images/film.mp4`, at 1600 × 900. The numbers on screen come from the real run in `brand/landing/ledger.json`.
