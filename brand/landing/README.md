# The landing page

`python brand/landing/build.py` builds it from `template.html`, `page.js`, `pipeline.js` and the real run in `ledger.json`.

- `site/` is what goes live at `/`. `node scripts/build.mjs` picks it up.
- `index.html` is a preview that opens straight from disk.
- Pictures go in `images/`. A picture that is missing shows as a marked place in the preview and is left out of `site/`.
