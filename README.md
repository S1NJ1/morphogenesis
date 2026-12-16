# Torus Labs: Morphogenesis + Texture Lab

ESO's browser-local tools for Torus artwork.

- **Morphogenesis** (`dist/motion.html`): video post-production for finished renders.
- **Texture Lab** (`dist/index.html`): stills compositor.

Both share one engine (`dist/motion-gl.js`, `dist/fx-defs.js`), so they live in one repo.

**Run:** double-click `Start Morphogenesis` or `Start Texture Lab` (`.command` on Mac, `.bat` on Windows), or serve `dist/` with any static server (e.g. `python3 -m http.server 8000 --directory dist`) and open it in Chrome.

**Read first:** `HANDOFF.md` (full design history and how things work), then `BRIEF.md` (the improvement brief).
