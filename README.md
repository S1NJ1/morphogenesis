# Torus Labs: Texture Lab + Morphogenesis (v11.1)

Browser-local tools for Torus stills compositing and video post-production — zero build step, runs completely locally.

- **Texture Lab** (`dist/index.html`): canvas-first stills compositor with layer stack, GPU treatments, Physarum / Colony / Live Cybermycelium growth, local AI depth & subject selection, Variations filmstrip, Side-by-Side A/B Compare, Contact Sheet Studio, and 8-bit / 16-bit PNG export.
- **Morphogenesis** (`dist/motion.html`): video post-production for finished renders with WebGL2 effects, 4-engine Cybernetics, Shot Tools & Auto-Adjust, AE Roto Brush matte round-trip, keyframes, and sound reactivity.

Both apps share one GPU engine (`dist/motion-gl.js`, `dist/fx-defs.js`), so they live in one repo.

## Quick Start

- **Mac:** double-click `Start Texture Lab.command` or `Start Morphogenesis.command`
- **Windows:** double-click `Start Texture Lab.bat` or `Start Morphogenesis.bat`
- **Manual server:**
  ```bash
  python3 -m http.server 8000 --directory dist
  ```
  Then open `http://localhost:8000/` (Texture Lab) or `http://localhost:8000/motion.html` (Morphogenesis) in Chrome/Brave.

**Docs:** `HANDOFF.md` (full version & design history through v11.1) · `BRIEF.md` (improvement brief).
