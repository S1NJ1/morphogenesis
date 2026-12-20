# Torus Texture Lab · Claude handoff

Version 11.1, 17 December 2026 (Variations, Side-by-Side Compare, Contact Sheet Studio & UI Craft); Version 11, 30 November 2026 (see Torus Labs v11 below); version 10 verified 26 November 2026; version 9 verified 25 November 2026. Built on version 8 (source commit 396ef211dced7051f36fe4f3066c7c50f3bcedcb).

## Torus Labs v11.1 (17 Dec 2026): Variations, Side-by-Side Compare, Contact Sheets & UI Polish

Strictly backwards-compatible upgrade to **Texture Lab** (`dist/index.html`) built on v11 + Dec 4 Cybernetics, preserving every existing `.torus` study (TORUSST1/TORUSST2), locked fibre geometry, transparency, and full-resolution export path.

### Variations, A/B Compare & Contact Sheet Studio (`dist/variations.js`, `dist/studio.js`)
- **Variations Filmstrip (`Shift+V`, `Shift+S` to snapshot):** Capture instant snapshots of the full layer stack (including locked fibres, regions, masks, and cut-outs) with auto-naming, double-click rename, keeper stars (`★`) + star filter, live active highlight ring, and 1-click undoable restore (`Cmd/Ctrl+Z`). Saved optionally inside `.torus` studies when present without altering legacy study format.
- **Upgraded Compare (Wipe + Side-by-Side 2-Up):** Single-row docked Compare bar lets you compare `Original`, `Current`, or any two saved Variations in either Split Wipe or synchronized Side-by-Side 2-Up view, with Swap (`⇄`) and 1-click **Load into stack** to promote the winner.
- **Contact Sheet Studio (`Sheet` button / Export menu):** Live-preview gallery modal exporting labelled PNG contact sheets (`2K Review 2400 px` or `4K Master 3840 px`, Auto / 2 / 3 / 4 columns, toggle Original / unsaved Current / Starred only / layer recipes, vellum highlight frames on starred keepers).

### UI Craft, Ergonomics & Bug Fixes (`dist/index.html`, `dist/studio.css`, `dist/shell.js`, `dist/layer-panel.js`)
- **Export Split Button + 16-bit PNG Surfaced:** Top-right `Export` split button (`Export PNG 8-bit`, `Export 16-bit PNG Master` (`Cmd/Ctrl+Alt+E`), `Export Contact Sheet…`, `Export Fibre Passes`, `Save .torus Study`), plus fixed export label reset bug.
- **Resizable Layers Panel & Cleaner Cards:** Drag-to-resize rail (`280–480 px`, double-click resets to `348 px`, persisted in `localStorage`), live opacity hairline micro-bar on every card, **Alt-click Eye to Solo/Unsolo** a layer, layer count pill, grouped inspector actions, and **double-click any slider** to reset that parameter to default (with subtle modified indicator dot).
- **Dedicated Viewport Footer & Backdrop Switcher:** Moved status bar, zoom readout, and dimensions into a non-overlapping 32 px viewport footer with a clickable **Backdrop switcher** (`Studio` / `Black` / `Mid grey` / `Checker`) for judging dark renders and alpha transparency.
- **Bug Fixes:** Added missing `'cybernetics'` to `ORDER` in `shell.js` (so the Cybernetics look adds its layer), added a biolume `cybernetics` tile in `layer-panel.js`, generated `dist/cybermycelium-swatch.png` (fixing 404 in Add gallery), and made `tests/run_regression.mjs` resolve `ROOT` dynamically from `import.meta.url`.

### Verification (17 Dec 2026)
- Syntax-checked all modified scripts (`studio.js`, `shell.js`, `layer-panel.js`, `variations.js`): **4/4 PASS**.
- Live browser verification at `http://127.0.0.1:8789/index.html` across 3 visual inspection passes (main UI + Variations tray, Side-by-Side Compare, Contact Sheet Studio 4-frame 2400×1912 preview, Export split menu, Alt-click solo, apply + Undo, backdrop cycle): **0 console errors, 0 HTTP 404s, 0 overlaps/clipping**.

---

## Torus Labs v11 (30 Nov 2026): Shot Tools, 4K GPU Treatments, 16-bit PNG, Sharp Subject Edges & Live Cybermycelium

Built as a strictly backwards-compatible upgrade to both **Texture Lab** (`dist/index.html`) and **Morphogenesis** (`dist/motion.html`), preserving every existing `.torus` study, locked fibre geometry, transparency, and full-resolution PNG export. Both apps remain 100% build-free and runnable via `Start Texture Lab.command` and `Start Morphogenesis.command`.

### Phase 1 — Automated Regression Suite & Determinism Fix (`tests/run_regression.mjs`, `dist/studio.js`)
- **Playwright + Brave WebGL2 Golden Suite:** Automated headless verification against real legacy `.torus` studies (`transdifferentiation.torus`), alpha transparency preservation, Morphogenesis looks (`Oracle light`, `Bubble film`, `Cyberdither`, `Clean`), and fresh-session determinism.
- **Root-Cause Determinism Fix (`dist/studio.js`):** New layers now receive canonical deterministic IDs (`mode + '#' + k`) instead of `crypto.randomUUID()`, eliminating cross-session seed drift while preserving `saved.id` bit-identically when reopening existing `.torus` studies.
- **How to run:** `node tests/run_regression.mjs` (or `RECORD_GOLDEN=1 node tests/run_regression.mjs` to re-record baselines).

### Phase 2 — Morphogenesis Shot Tools, Auto-Adjust & AE Matte Round-Trip (`dist/shots-ae.js`, `dist/motion.js`, `dist/motion.html`)
- **Shot Tools (`Shots & AE` tab):** Dual-signal cut detection (histogram distance + luminance mean delta), per-shot independent looks/effects, **Copy Look to Shot**, **Match to Shot** (exposure/luma alignment across cuts), and smooth cross-cut parameter blending (`blendFrames`).
- **Auto-Adjust per Shot:** Non-destructive editable look proposals computed from per-shot luminance, contrast, and highlight headroom.
- **AE Matte Round-Trip:** Import After Effects Roto Brush alpha mattes (MP4/MOV or PNG sequence) directly into **Group A**, letting every Morphogenesis Subject/World scope and Torus Field immediately follow your AE rotoscope.

### Phase 3 — Texture Lab 4K GPU Treatments, 16-bit PNG & Sharp Subject Edges (`dist/treatments-gl.js`, `dist/png16.js`, `dist/edge-refine.js`)
- **WebGL2 GPU Treatments (`dist/treatments-gl.js`):** Interactive GPU-accelerated shaders for `marble`, `print`, `darkfield`, `invented`, and `engrave` (**15.3 ms** for 4K Marbled Flow, **22.6 ms** for 4K Print Finish), while master export preserves legacy CPU bit-identity.
- **True 16-bit RGBA PNG Export (`dist/png16.js`):** Standards-compliant RFC 2083 16-bit/channel RGBA PNG encoder with embedded `sRGB` + `gAMA` chunks (`TorusLab.exportPng16()`).
- **Full-Res Sharp Subject Edges (`dist/edge-refine.js`):** He–Sun–Tang guided filter refines coarse 256×256 AI tracker masks onto full-resolution plate gradients (measured edge sharpness delta: **224 / 255**).

### Phase 4 — Live Cybermycelium & Unified AE/Lab Presets (`dist/cybermycelium.js`, `dist/fx-defs.js`, `dist/study.js`)
- **Live Cybermycelium (`dist/cybermycelium.js`):** Footage-guided hyphal growth (edge, highlight, shadow, or uniform fields), anastomosis, Murray's-law tapering, and traveling bioluminescent spores — registered as a native `Grow` layer in Texture Lab, supported in `.torus` study packing (`dist/study.js`), and exposed in Morphogenesis.
- **Unified Torus FX Vocabulary (`dist/fx-defs.js`):** Additive presets matching the native Apple Silicon After Effects plugins (`Torus Biolume` glow, `Living Chitin` holo, `Biolume Abyss` dither, `Biolume Night` grade) without altering any existing preset or look default.

### Verified Regression Results (`node tests/run_regression.mjs` — 7/7 PASS)
- `[TEST 1]` Legacy `transdifferentiation.torus` (1920×1080): `cb68c1e7408f266d` — **BIT-IDENTICAL PASS**
- `[TEST 2]` Transparency Sacred (`cornerA=0, centerA=255`): `bfa0aeb006b9eb10` — **BIT-IDENTICAL PASS**
- `[TEST 3]` Morphogenesis Looks (`Oracle light`, `Bubble film`, `Cyberdither`, `Clean`) — **4/4 BIT-IDENTICAL PASS**
- `[TEST 4]` Fresh-Session Determinism (`Marbled + Luma-band`): `3136abb3a2c3 == 3136abb3a2c3` — **PASS**
- `[TEST 5]` Phase 2 (`Shots=3 [0,10,20]`, `Match=-2 stops`, `Blend=true`, `AEMatte=true`) — **PASS**
- `[TEST 6]` Phase 3 (4K GPU `Marble=15.3ms`, `Print=22.6ms`, 16-bit PNG `sRGB+RGBA`, `EdgeRefine delta=224`) — **PASS**
- `[TEST 7]` Phase 4 (`Cybermycelium segs=1910`, `lit=27935`, `cornerA=0`, `det=1729ad1c4ee1`, `presets=true`) — **PASS**

---

Torus Texture Lab is ESO's browser-local editor for compositing Torus artwork. Version 8 layered textures onto one plate. Version 9 turns it into a compositor built around the Torus × Esoviz art guide (v3):

- **Cut-out image layers.** Composite other renders, frames or specimen photos. Each cut-out has a luminance or darkness key with guided-filter edge refinement, feathering, a soft white rim, six blend modes and mirroring. **Belong** transfers the plate's colour statistics onto the cut-out (Reinhard-style, in YCbCr). Drag the cut-out on the artwork to move it, scroll to scale, and Shift+scroll to rotate.
- **Regions on every layer** (guide §6, "regions seen differently"). A layer can live in a depth, luminance or prominence band, an imported mask (for example Blender Object-Index), a Smart selection or a painted area. **Living edge** breaks the boundary with noise. **Snap to anatomy** runs a guided filter against the plate, so edges follow the artwork's own structure. **Junction seam** lays a fine gilt, pearl, green or cyan line where the two substrates meet.
- **New treatments:**
  - Copperplate engraving: flow-XDoG contours plus cell-local hatching along the structure tensor.
  - Darkfield micrograph.
  - Marbled flow: exact Lu/Jaffer/Jin comb, wave and Lamb–Oseen vortex transforms, which preserve topology.
  - Invented colour: mnemonic gold, stygian teal, hyperbolic rose, pearl black, chlorophyll fire.
  - Lens-plane optics: linear-light halation whose width and strength grow with brightness and spread furthest in red, plus ghosts from real sources and a chromatic edge.
  - Torus print finish: navy/cream map that keeps living green, plus halftone, scanlines and grain.
  - Attention lens: fine where attended, blocks or terraces away from it (guide §7).
- **Alignment check** (guide §8, §11) overlays empty dark areas, broad clipped whites and a six-tone value view. These are diagnostics, not a score.
- **Optional smart tools (AI)**, downloaded on first use only. Both run locally (WebGPU, falling back to WASM) through Transformers.js 3.7.3 from jsDelivr.
  - *Estimate depth* uses Depth Anything V2 Small (Apache-2.0).
  - *Smart select* uses SlimSAM-77 (Segment Anything, Apache-2.0). Click to add, Shift-click to remove, then **Use selection**. The selection is stored in the study as a mask, so it works offline afterwards.
  - Everything else needs no network.

## Primordial colony (phase 2)

A living particle layer under Grow (`dist/colony.js`, wired through `treatments.js`), inspired by ESO's reference clip *primordial*.

- **Beads and walls.** Beads are linked into spring chains. Walls are 1–3 parallel closed strands joined by rungs (lamellae), hairs are open chains, and interiors are cytoplasm beads over an opaque body. Constraints are solved position-based; contact runs through a spatial hash with a half-stencil pair search, and a bead's own chain neighbours are excluded so walls stay impermeable.
- **Energy.** Cells feed on the plate (light, prominence or depth, limited to the layer's region) and pay upkeep per bead. Surplus energy lengthens the wall where it already bends (differential growth). Growth is paced by colony age, so the slider reads as development.
- **Species habits.**
  - Folding species: low turgor, stiff lamellae, late division. They grow meandering internal folds.
  - Budding species: high turgor, early division. They stay plump.
- **Compartments.** Rich cells bud vesicles inside themselves. These organelles live on the host's energy, can divide inside it, follow the right side when the host divides, and die with it. The *Compartments* slider sets how strongly cells nest.
- **Ecology.**
  - Each species preys on some others; the *Predation* slider sets how often. Contact between walls drains the prey.
  - Starved cells die into debris, which living walls eat and which otherwise feeds the ground back.
  - Offspring inherit a genome (size, hairs, growth, motility, turgor, stiffness, nesting, taste) with mutation; enough drift founds a new species, and new species get predation relations of their own.
- **Pheromone.** *Place target* sets a scent source, and each species follows or avoids it by its taste. Cells also lay a fading trail, so colonies stream.
- **Film.** *Export growth frames* renders 48 frames of the whole stack with the colony growing (long side up to 1920 px) as a ZIP of PNGs.
- **Deterministic.** A reopened study regrows the identical colony, and its export is bit-identical, checked at step 480. Studies store settings, not particles.
- **Performance.** About 2.8× faster than phase 1: 880 steps take about 11 s in node, about 27 s in a headless test browser, and about 26 s for phase 1 on ESO's PC.

**Next:** a WebGPU port for hundreds of thousands of beads, and deeper meanders through multi-strand bending (ribbon folds).

## Texture Lab v10 (26 Nov 2026): Photoshop-style interface, Morphogenesis's effects

ESO asked for Texture Lab to be as good for stills as Morphogenesis is for video. He chose: upgrade Texture Lab (not merge), with interface and workflow, speed at 4K, Morphogenesis's effects and the smart tools.

**Interface (index.html, studio.css, shell.js, layer-panel.js): canvas-first.** ESO found the first v10 layout (a Photoshop copy: menu bar, options bar, tool strip, tabbed docks) "ancient" and unintuitive, so it was rebuilt the same day:
- The artwork fills the window. Slim top bar: app switch (Texture Lab · Morphogenesis), file name, undo/redo, zoom (Fit ⇄ 100%), Compare, Check, Search (Ctrl/Cmd+K), Open, ⋯ menu (place image, depth map, save study, fibre passes, send to Morphogenesis, preview quality, shortcuts), Export.
- Floating tool dock at the bottom of the canvas: Move, Hand, Zoom · Select subject, Smart select, Paint where, Erase where, Pick a band · and, only for a Physarum / Attention / Colony layer, Place origin, Guide growth, Fibre studio. Tooltips with keys; the tool's options (brush size, hints) float above the dock. Instruction bars (subject, smart select, fibre, guides) float at the top of the canvas.
- One Layers panel of cards (thumbnail, name, where it applies, opacity, eye). The selected card opens with its controls: Blend and Opacity (scrubbable), duplicate / up / down / reset / delete, the scope switch Everywhere · Subject · World, Preset, the first choice and first three sliders, More settings (the rest), Fibre studio (Physarum), Region details (all the band, paint, mask, seam controls), About this layer. One inspector element is moved between cards, so all v9 controls keep their listeners.
- Subject · World: Select subject (EdgeTAM box or clicks) once; then any layer is one click from living on the subject or on everything around it (a mask region named "Subject selection", inverted for World). Choosing Subject or World before a subject exists starts the subject tool and applies the choice when you press Use as subject.
- Add (A, or the Add button): a gallery of every look and effect rendered live on your own artwork (288×216 thumbnails through the same GPU engine, cached per open), tabs All · Looks · Light & lens · Film & colour · Holo, digital & analog · Textures & growth · Images, and search. Looks add one layer per effect; layered looks put their parts on Subject / World. CPU textures show their swatches.
- Empty start: no default layer (the launchers open `/`; `?texture=physarum` or any mode still starts with that layer). The empty panel suggests four looks with live thumbnails.
- Command bar (Ctrl/Cmd+K): every action, tool, effect and look by name; `?` lists shortcuts.
- Check: the eye button turns on the cold read; chips in the top bar (Eye first …, Subject %, Range, Empty dark); click a chip for the 2-second thumbnail, six-tone values and readouts.
- Look: ink background, smoke-grey floating panels, one accent (Torus vellum #efe6cf, the print finish's cream) for selection and primary actions, living green only for the status dot; Fira Sans 13 px.
- Kept from the first v10 pass: undo/redo of the whole stack, scrubbable values everywhere, zoom/pan with sharper re-render when zoomed (Auto / Fast / Full), shortcuts (Ctrl/Cmd+O, S, Shift+E, Shift+P, J, [ ], 0, 1, ±, Shift+C, D; A add; tool letters; Space pan; Tab hides the panel; Esc).

**Effect layers (gfx.js, fx-defs.js).** Morphogenesis's effects as layer modes `fx-<id>`, registered with `Treatments.register`, so they get the catalogue, Properties, regions, studies and full-size export like every other layer.
- `fx-defs.js` now holds the effect definitions, per-effect presets, looks and the interface-to-engine conversion for both apps (moved out of motion.js; Morphogenesis renders were checked bit-identical before and after).
- Still-suitable effects: Optical glow, Diffraction glare, Halation, Membrane refraction, Depth of field (needs estimated depth), Holographic, Torus grade, Film look (LUT, the bundled spektrafilm prints), Exposure and roll-off, Film grain, Cyberdither, VHS signal, CRT monitor, Decimal labyrinth. Time, echoes, emanations, meltdown and the Torus field need a moving clip and stay in Morphogenesis.
- Each layer runs the same WebGL2 engine (motion-gl.js) on the accumulated plate as frame 0 with no history. Opacity is the layer intensity; Blend uses the canvas blend modes. An effect's own "intensity" is stored as `strength`. Alpha comes from the plate (transparent pixels are left exactly as they were). Drives: everywhere, light, shadow, edges, vertical, radial, and near/far when depth exists.
- Looks panel: Morphogenesis's looks become one effect layer per effect; layered looks put their subject/world layers on the selected subject (if you made one with Select subject), else on the prominence band (inverted for the world).
- Studies: effect layers save and reopen (study.js accepts `fx-` modes); a reopened study exports identically.

**Smart tools.**
- Select subject (EdgeTAM, the same model as Morphogenesis's tracker, one image): drag a box or click; Alt-click excludes; Use selection makes the layer's region a mask (snap to anatomy 50+). On Still 13 a box around the pod selected the pod and its trees in one go.
- Check (cold read), View › Check: UNISAL attention on the current preview, dimmed where the eye is unlikely to go, first three fixations numbered; the Analysis tab shows the 2-second thumbnail, six-tone values and readouts (first fixation and its share, next ones, attention on the selected subject, tonal range, empty dark). Re-runs after each render.

**Checks run.** Exports without effect layers are bit-identical to v9 (default dither; dither + engraving). Effect layers: alpha preserved exactly on a transparent PNG; study save → reopen → export identical. 4K still with glow, glare and grade: 3.5 s export on ESO's PC; a slider change re-renders the preview in about 0.13–0.3 s. Known pre-existing issues (also in v9, not investigated): exports of a luminance-band region, and of Marbled flow, differ between fresh sessions.

## Morphogenesis v2 interface (26 Nov 2026): modern Premiere

ESO likes Premiere's structure but found the old look dated. Chosen: keep Premiere's structure, re-proportion it for finishing one render, restyle it like Texture Lab. All rendering, keyframes, adjustment layers, masks, sound, subject tracking and export are unchanged (motion.js renders checked bit-identical before and after with /tmp/fx/reg.py).
- **Layout (motion-v2.css, loaded after motion.css; studio.css no longer loaded here):** the monitor is the biggest panel; the timeline is a slim strip under it; effects sit in one panel on the right. The Project and Effects bins are hidden (`#panel-project` stays in the DOM for motion.js). Drag the gaps to resize the right panel or the timeline; double-click a gap to reset (saved in localStorage `morph.v2.layout`).
- **Top bar:** app switch, clip name, undo/redo, Check, Search (Ctrl/Cmd+K), Import menu, Save (setup), Export.
- **Right panel (Effects tab):** what the effects go on (Clip or each adjustment layer, with their effect counts, plus + Layer), Add, Keyframes, and Everywhere · Subject · World. For the clip, Subject/World set every effect's Where; for a layer, its mask (inA/outA). Without a subject it opens Subject & sound, starts Pick subject, and applies the choice once tracking finishes. Effects are cards: the first three settings show, the rest (plus Driven by, drive amount and Where) are under More settings.
- **Keyframes view** (button or command): widens the panel (`min(660px, 52vw)`) and shows the keyframe lanes and ruler; off by default (localStorage `morph.v2.keys`).
- **Add gallery (A):** every look, layered look and effect previewed live on the current frame (320×180, one small engine, temporal parts skipped; tiles that move in time say so). Tabs: Looks, Light & lens, Film & colour, Holo/digital/analog, Time & Torus; search.
- **Other tabs:** Subject & sound (subject tracking, sound, depth, motion, passes), Texture Lab look.
- **motion-shell.js** drives all this through `window.TorusMotionLab` (API extended: setTarget, addLayer, removeLayer, applyStart, applyLayered, stepUndo, canUndo/canRedo, buildEffects, changed, hasGroupA, curLayer, targetFx, groupAName, status, report, fitView). motion.js dispatches `morph:effects` and `morph:layers`.
- Fixes on the way: Holographic and Depth of field skipped a self-copy when they were the first pass (a WebGL feedback-loop error; output unchanged); ground.js removed from motion.html (it pulsed the busy light after "Rendered…").

## Morphogenesis (v1, Nov 2026; named Motion Lab until 26 Nov)

`dist/motion.html` is post-production for finished renders: MP4/MOV clips or a folder of PNG/JPEG/WebP frames, optionally with Blender passes. It is its own tool, not the Texture Lab played frame by frame.

**Reading clips (mp4-demux.js).**
- Parses MP4 and MOV (regular and fragmented) from the File without loading it whole: stbl tables, edit lists, ctts, and trun/tfhd/tfdt for fragmented files.
- Decodes with WebCodecs: H.264, HEVC, AV1 or VP9. Frame n is the n-th frame in presentation order. Verified frame-accurate against ffmpeg, including random access across keyframes.
- Hardware decoders lend frames from a small pool, so every output is copied to an ImageBitmap at once. Holding VideoFrames stalled NVIDIA decoding on ESO's PC.
- Requests are serialised; decoding continues forward or restarts from the keyframe before the target.
- ProRes gets a clear message. Unknown cases fall back to the HTMLVideoElement reader.
- Speed on ESO's PC: about 1.6 ms per frame forward; about 1 s for a random jump on a 108-frame GOP.

**Engine (motion-gl.js).** WebGL2 half-float, linear light. Clipped SDR highlights are expanded on input (the inverse of the output shoulder), so light effects get real energy while untouched pixels round-trip. Passes in order:
1. Time displacement.
2. Living echoes: advected by flow, with "Anchored to the scene", curl, and tails that turn cool or warm. They emit only from highlights.
3. Membrane refraction: 8 wavelengths.
4. Depth of field from the Z pass:
   - scatter-as-gather with 127 aperture taps, each reading a pre-blurred image sized to the tap spacing;
   - background cannot spread over a sharper foreground;
   - apertures (shared with the glare): a heptagonal iris, diatom valve, radiolarian or hyphae.
5. Optical glow: 1/r², equal energy per octave, spectral.
6. Diffraction glare: |FFT(aperture)|² over 9 wavelengths, applied only to the N brightest lights. Each light is gathered into a point carrying its surrounding energy, so it throws one clean pattern; Colour blends the spectra toward white. Levels are physical (a few percent of the light).
7. Halation.
8. Output: shoulder, plus Boolean-model grain with a grain-size floor.

**Drives and groups.** Drives: light, shadow, edges, motion, stillness, vertical, radial, near and far (depth). Where: whole frame, only group A–D, or all but group A–D (from Cryptomatte).

**Blender passes (exr.js).** Multilayer EXR, single- or multi-part (Blender 5.3 writes multi-part). Scanline files with NONE, RLE, ZIPS or ZIP compression (zlib through DecompressionStream, plus the predictor and interleave). PIZ shows a "set Codec to ZIP" message. Blender stores data passes losslessly even when the beauty uses DWAA.
- Vector: X/Y is the step to the previous frame, in pixels, with Y up. Measured on a moving object: backward flow is u = X, v = −Y, scaled to the flow grid. It replaces optical flow for echoes and for the look stabiliser.
- Z: the depth range is fixed from the first frame (2–98%).
- CryptoObject: (id, coverage) rank pairs. The manifest is read from the header attribute `cryptomatte/<hash>/manifest`, and each ID is the float reinterpretation of its uint32 hash. Objects are assigned to groups A–D.

**Keyframes.** Every effect setting, drive amounts included, has a ◇/◆ key button. Once a setting has keys, moving its slider keys it. Interpolation is smoothstep between keys, held outside them. Diamonds mark keyed frames on the timeline. Keys are stored in `fx[id].keys` and saved in `.torusmotion`.

**Texture Lab look (optional base layer).** motion-flow.js holds the look to surfaces with a composed coordinate map, confidence and relighting, or with Blender vectors when passes are loaded. Simulation layers render on the first frame as a signed delta carried by the motion.

**Export.** WebCodecs H.264 through mp4.js, a faststart muxer tagged BT.709. The source's AAC audio is copied unchanged for the exported range: mp4a v0 entry rebuilt around the source esds, trimmed by time. PNG frames keep alpha (folder picker, or ZIPs as a fallback).

**Defaults tuned on ESO's alien_bubbles_2.mp4.**
- Glare: brightest 3 lights, Colour 45%, Strength 40%.
- Echoes: emit from highlights only, anchored to the scene.
- Grain: 12%.

**Checks.**
- Clips: MP4, MOV, fragmented and real Blender renders read frame-accurately.
- Hardware decoding tested on ESO's PC.
- Exports, with and without sound and trimmed: correct frame counts, audio in sync, decode clean in ffmpeg.
- EXR codecs: NONE, RLE, ZIPS, ZIP and DWAA all match the uncompressed reference exactly.
- Cryptomatte groups and depth drives verified on a Blender 5.3 test shot.
- Texture Lab v8 exports still bit-identical.


**Torus treatment tools (added while treating alien_bubbles_2).**
- *Torus field*: spores streaming a toroidal loop, analytic in time.
  - Rising cream and cyan through the axis, gold on the return, in three nested shells.
  - Wobbled by a slow field, with heartbeat pulses travelling the loops.
  - Optional faint streamlines.
  - Spores behind the body are hidden; centre, size and body are keyable.
  - Drawn on a canvas and added as light before glow.
- *Emanations*: Aura or Outline shells from the history ring, shown as a halo outside the body.
- *Torus grade*: split-tone, navy into the shadows and cream into the lights, keeping colour and living greens, with a gentle S-curve.
- *Time displacement*: can now centre on the subject (a time lens).
- *Cut detection*: a hard cut resets echoes, history and emanations.
- *Subject follows the Torus field*: a Texture Lab look's Subject region is steered by the keyed centre and body size, combined with warm living colour. This keeps the organism alive while the world is drawn.
- *Look stabiliser*: a "Tolerance to change" control; Fresh keyframe every 1 frame gives recursive anchoring.
- Fair boil metric: use the original clip's own optical flow and normalise by edge energy. Drawn worlds measured as stable as the source.

Treatment result on alien_bubbles_2 (v8, an indigo darkfield and engraved world around the living organism, plus field, grade, glow, glare and echoes): Esoviz pride 7, mysticism 7, Torus concept clarity 6, life-centric 7–8. Not at the 8+ bar. The limits are torus legibility as a 2D overlay without true occlusion, and a keyed disc standing in for a real organism mask. Next: Blender passes (Cryptomatte) for the organism, and the torus field as 3D particles in the scene.

**Cryptomatte-guided treatment (added on Glass Transition scene 02).**
- *Subject follows group A*: with Blender passes loaded, the look's Subject region is the exact Cryptomatte group A, not the keyed disc. Whatever group A encloses (the inside of a glass bubble, which Cryptomatte sees through) is filled. Thin strands don't seal a region.
- *Group A kept exactly*: after the look and the stabiliser, group A's own pixels are put back using Cryptomatte coverage. Thin fibres and spores survive at full resolution with anti-aliased edges.
- *Torus grade, Where and Exposure*: the grade can apply to "All but group A" only. "Exposure where graded" (-3 to +1 stops) sinks the world while the organism keeps its light.
- *Slimming EXRs*: Blender's full multilayer files are about 45 MB per frame at 960×540. Use `_gt\slim.py` (OpenImageIO in Blender, headless) to keep only Depth and CryptoObject00–01, about 5 MB per frame, with the manifest preserved.
- *3D torus job*: `_gt\torus_spores_job.py` adds the spores (mesh → GN points) and fibres (hair curves, outer return arc, travelling pulses) as real objects in the shot. It renders beauty plus Z and Cryptomatte per frame.

- *Torus field follows group A*: the field centres on the organism's filled silhouette every frame. Size is relative to the organism, and its exact silhouette hides what passes behind it. No keys are needed.
- *Streamlines carry pulses*: travelling beats show the direction of flow, and the lines thicken with Streamlines.
- *Grade limited to objects*: a grade set to "All but group A" now runs on the plate before any light is added. Spores, glow and glare keep their own colour instead of being greyed by the grade. A whole-frame grade stays at the output, so older setups are unchanged.
- *Scrub preview with a look*: the preview now uses the passes (mask, group A kept, field occlusion), so it matches the export.

Treatment result on Glass Transition scene 02, frames 250–346 (bubble plus fibres, spores and chambers as group A; indigo engraved world at -2.2 stops; glow, radiolarian glare inside A, grain): Esoviz pride 6.5, mysticism 6, Torus concept clarity 6, life-centric 8. Not sent.
- What works: the bubble and its growing inner chambers stay fully alive, and the drawn world is as stable as the source.
- What falls short: the engraved world reads as an emboss filter. The 3D fibres read as wire loops orbiting the bubble, not as a torus with flow through its axis. The spores read as dust.
- Post-only pass 2 (field follows group A, pulsed streamlines, plate grade, 3D fibres moved out of group A): Esoviz pride 7, mysticism 6.5, Torus clarity 7, life-centric 8. The toroidal field now reads around the bubble. Still not sent: the engraved world is a busy grey texture that competes with the field at thumbnail size.
- Next, in post: a calmer world treatment, so the field and the organism carry the frame.

**Interface: Premiere Pro's Editing layout (25 Nov).** Neutral greys, one blue for time and selection. motion.css is self-contained under `body.pp`.
- **Header.** Import (menu: video clip, frames folder, Texture Lab study, setup, and Blender passes marked as advanced), Edit, Export (dialog), the clip title, and Save setup.
- **Effect Controls (top left).** Lists only the effects applied, plus the fixed Exposure and roll-off.
  - Each effect has a twirl, an fx bypass toggle, reset and remove, and a one-line description you click to expand.
  - Each property has a stopwatch (animation on/off) and a blue value you scrub: drag, Shift for coarse, Ctrl/Alt for fine, click to type, arrow keys to nudge.
  - Each property also has ◀ ◆ ▶ keyframe navigation and its own keyframe lane on the right, with the playhead and the In/Out region. Drag keyframes in time; click one to select it, and Delete removes it.
  - Tabs: Texture Lab look, and Blender passes.
- **Program monitor (top right).**
  - The bar holds the blue timecode, playback resolution (Auto up to 1280 px, Full, 1/2, 1/4; export unaffected), the view (Result, Compare, Original, Motion hold) and the duration.
  - Transport: Mark In/Out, Go to In/Out, step, Play, a Compare wipe, and Render In to Out.
- **Project / Effects (bottom left).**
  - The bin shows the clip with a thumbnail, the look and the passes.
  - The Effects bin has search, a Presets folder (double-click applies a preset and replaces the current effects) and folders by stage. Double-click an effect, press Enter, or drag it onto the clip, the monitor or Effect Controls to apply it.
- **Timeline (bottom right).** A large timecode, and a ruler with timecode ticks, the In/Out region and keyframe marks. The render bar is red where effects are unrendered and green where rendered. V2 holds the look and V1 the clip, with an fx badge. Drag on the ruler or the clips to scrub.
- **Workspace.** Drag the gaps between panels to resize them; the layout is remembered, and double-clicking a gap resets it. Press ` or double-click a tab bar to maximise a panel. The last panel clicked gets a blue frame.
- **Shortcuts (Premiere's defaults):**
  - Space or L plays, K stops.
  - ← → step a frame; Shift steps 5.
  - ↑ ↓ jump to the previous or next keyframe.
  - Home/End go to the start or end.
  - I/O mark In/Out; Shift+I/O go to them; Ctrl+Shift+X clears them.
  - Enter renders In to Out; \ toggles Compare.
  - Ctrl+I import, Ctrl+M export, Ctrl+S save setup, Ctrl+O open setup.
  - Delete removes the selected keyframe or effect.
- **Adjustment layers** (as in Premiere). Each layer is a bar on its own track (V2, V3, …) and affects everything below it, between its start and end.
  - Create one with + Adjustment layer in the Timeline or New adjustment layer in Project; it spans In to Out, or the whole clip. Or drop an effect on the empty space above the clip, which creates a layer already carrying that effect.
  - Click a bar to edit its effects in Effect Controls; click the clip to edit the clip's own. Drag the body to move a layer, drag its ends to trim, double-click the name to rename. The eye hides a track; Delete removes the selected layer (when the Timeline panel is focused).
  - Opacity block on every layer:
    - Mask: None, Ellipse, Pen, or the subject (Group A from passes, or the Tracked subject from the Analysis tab). The ellipse is drawn on the Program monitor while its layer is selected: drag inside to move it, drag the edge to resize. Its centre, size and feather are keyable, and it can be inverted.
    - Opacity, keyable for fades.
    - Blend mode: all of Premiere's modes, through canvas composite operations.
  - Each layer runs its own engine (with its own history), so echoes and time effects build up within the layer's range. Layers are saved in setups.
- **Film look (LUT)** effect (Film stage; on the clip or on any adjustment layer):
  - Loads any 3D .cube: from Import › LUT…, by dropping it on the window, or with Load .cube… in the effect.
  - Parser handles TITLE, LUT_3D_SIZE and DOMAIN_MIN/MAX; 1D LUTs are refused with a message.
  - Applied on the GPU as an RGB16F 3D texture with trilinear sampling at lattice centres, on display-referred colour after the Torus grade. Strength and Where (with passes) apply.
  - LUTs used by a setup are embedded in the .torusmotion.
  - Verified with an R/B-swap LUT, which confirms the axis order.
- **Bundled film-print LUTs** (`dist/luts`, index.json), made with spektrafilm 0.3.4 on the PC (`_luts\api_build.py`, uv tool `spektrafilm`):
  - Stocks: Vision3 500T, 250D (2383), 50D (2393), Portra 400, Portra 800 push 2, Pro 400H (Crystal Archive), Ektar 100 (Endura Premier), Gold 200 (Ultra Endura).
  - Baked sRGB→sRGB with stops_above_midgray 2.47 (gain ≈ 1), so 0.5 in gives 0.5 out, with film's toe and shoulder. The CLI's `--stops-above-gray` flag is ignored in 0.3.4, so use the Python BundleSpec. The default of +4 stops blows out display-referred renders.
  - Licence: CC BY-SA 4.0 with the spektrafilm preamble (commercial use and sharing allowed, no resale); see `luts/SPEKTRAFILM_LICENSE.txt`.
- **Analysis tab** (was "Depth & passes"). Three things measured from a plain MP4 or image sequence, on the user's computer, with onnxruntime-web 1.31.1 on WebGPU. Models load through `models.js`, which looks in `dist/models/` first (offline) and then downloads once from Hugging Face into Cache Storage.
  - **Subject from the video** (`tracker-ai.js`, EdgeTAM, Apache-2.0, `jax-image-tools/edgetam-video-onnx`, four fp32 graphs, about 62 MB):
    - Pick subject, then drag a box around it on the monitor (best for glass and other see-through subjects), or click it. Alt-click excludes, right-click undoes, Enter tracks.
    - The box goes in as SAM's two corner points (labels 2 and 3); checked exact against PyTorch (max logit difference 4e-5).
    - Track through the clip runs forward and backward from the prompted frame. Masks are kept as 256×256 int8 logits per frame (64 KB a frame) and upsampled with a soft edge when used.
    - The tracked subject **is group A** when there is no Cryptomatte: Where (Only the tracked subject / All but the subject), layer masks, the look's Keep the subject alive and the Torus field's Follows the subject all use it. Show › Subject checks it on the monitor.
    - The memory bank is assembled in JS, following transformers' EdgeTamVideoModel. The no-memory embedding and the 7×64 temporal codes are not in the graphs; they are embedded in `tracker-ai.js` (exported from `yonigozlan/EdgeTAM-hf`).
    - Check against PyTorch on the Torus clip: the first frame and first propagated frame match to 3e-4. Over 50 frames, logits stay within 0.85 with IoU ≥ 0.95 on a 100–1000 px subject. On a 21 px petal behind glass the reference itself later jumps to a different object, and the two then diverge.
    - On the Glass Transition MP4 a box on frame 1 held the whole bubble to the last frame, through the push-in: 97 frames in 14 s on ESO's PC.
    - Setups store the box and clicks, not the masks; Track once to rebuild.
  - **Depth from the video:** Video Depth Anything Small (see below).
  - **Motion estimate** (`flow-ai.js`): NeuFlow v2 (Apache-2.0; Sintel weights, ONNX by Ibai Gorordo, mirrored at `bukuroo/NeuFlowV2-ONNX`, 42 MB, fixed 432×768 input). This is the default; Classic (the CPU flow in motion-flow.js) remains as a choice.
    - Measured on known motion (a frame of the clip zoomed and shifted), endpoint error at the 480 px flow grid: shift 6 px, Classic 0.134 vs NeuFlow 0.029; zoom 3% + 16 px, 0.134 vs 0.041; zoom 6% + 36 px, 3.69 (lost) vs 0.061.
    - About 37 ms a frame on WebGPU, against 63 ms for Classic. Falls back to Classic without WebGPU. Blender Vector passes still win when loaded.
    - On the Glass Transition push-in (slow motion, glass), a look rendered with either estimator measured about equally stable: each scored better only when judged by its own flow (warp error 0.0277 vs 0.0295, and 0.0290 vs 0.0308). The gain is on fast or large moves.
- **Depth from the video** (Video Depth Anything Small, `depth-ai.js`, `TheoreticallyTim/theoreticallypose-vda`): 32-frame windows with 8 frames of overlap, each aligned to the last by least squares, giving pseudo-distance. Unlocks depth of field, Near/Far drives and the Depth view for MP4s. 97 frames in 11 s on ESO's PC.
- **Temporal consistency (de-flicker)** (`consistency.js`): the screened-Poisson method of Shekhar, Reimann et al. (EGSR 2023), run causally on the GPU after the look. It follows the past where the original frames agree and the look where they change. The look's slider is 0–100, default 50.

- **Stylised effects (26 Nov):** four new stages in the Effects bin, each with a preset (Bubble film, Holo foil, Hologram, Cyberdither, VHS memory, Phosphor monitor, Meltdown, Decimal labyrinth).
  - **Holographic** (linear light, before glow, so it blooms):
    - Thin film is a physical Airy two-reflection interference over 24 wavelengths (380–740 nm), with s/p Fresnel terms. It is projected through the CIE 1931 observer (Wyman–Sloan–Shirley analytic fit) and white-normalised.
    - Surface tilt comes from the picture's relief, or from estimated depth when it exists. A light circles slowly to sweep the colour. Thickness drifts with a slow noise field and is thicker in hollows.
    - Diffraction foil: a mosaic of gratings at random angles; λ = D·|s|/m for orders 1–3.
    - Projected hologram: cyan light with scanlines, flicker, a drifting band, chromatic offset and Fresnel-bright edges.
    - Best limited with Where to the tracked subject. On the Glass Transition bubble it reads as a real soap film.
  - **Cyberdither** (display-referred):
    - Patterns: Bayer 8×8, blue noise (void-and-cluster, generated once, about 90 ms) or 45° halftone.
    - Palettes: Torus, 1-bit ink, cyber, phosphor, or source colour with N levels.
    - Pattern coordinates are advected by the optical flow (relaxing 1.2% a frame to the screen), so dots stick to moving surfaces.
    - Glitch slips random bands per frame.
  - **VHS signal:**
    - YIQ with tape bandwidths (SP/LP/EP); chroma soft and delayed; peaking overshoot.
    - Composite cross-colour and dot crawl, with subcarrier phase alternating by line and frame.
    - Edge wave, a rolling tracking band, head switching at the bottom, snow, dropouts, and a 7.5 IRE lifted black.
    - Scaled to 480 lines, so it looks the same at any resolution.
  - **CRT monitor:**
    - Gaussian beams that widen with brightness; three nearest scanlines.
    - Aperture grille, slot or shadow mask with brightness compensation.
    - Barrel curvature, glass glow from mips, phosphor persistence (feedback), vignette.
  - **Meltdown (datamosh)**, after Careaga, Krishna Reddy & Aksoy (SIGGRAPH Asia 2023 posters):
    - M = warp(M_prev, gain·v_block) + r·(I − warp(I_prev, v_block)), with MPEG-like macroblock vectors.
    - Keyframes every Hold frames, or Melt across each cut: on a cut the new shot's keyframe is dropped and its motion carries the old picture. Cut resets now call `engine.reset({ cut: true })`, which keeps the mosh buffer.
    - Feedback raises the push with time since the last keyframe ("cyberpositive").
  - **Decimal labyrinth** (Ccru numogram, numerals only):
    - The picture rendered as glyphs 0–9 (zone from brightness; glyph atlas drawn from Fira Sans).
    - Syzygy colours (9::0, 8::1, 7::2, 6::3, 5::4); each cell flickers to its current (|2z − 9|).
    - Brightness pulses run the Time-Circuit 8::1 → 7::2 → 5::4. Warp (6::3) and Plex (9::0) loop on themselves.
  - **Display stage** in motion-gl.js: when any of numogram, dither, VHS or CRT is on, the output pass renders to a mipmapped half-float texture and the chain runs in that order (numerals → dither → tape → tube). Otherwise output still goes straight to the canvas, so older setups render exactly as before.
  - Fixed during testing: GLSL `pow(x, 2.0)` is undefined for negative x and gave black bands (VHS tracking) and missing foil colour. Shaders now use `sq()`.

- **Pen mask** (layer Mask: Pen). Click on the Program monitor to add points; drag while clicking to make a smooth (Catmull-Rom/Bezier) point; click the first point, or press Enter, to close; Esc cancels.
  - After closing: drag a point, drag inside to move the whole mask, double-click a point to toggle smooth/sharp, double-click the line to add a point, right-click a point to delete it.
  - Mask path has its own stopwatch, ◀◆▶ and lane (`mask.pathKeys`), with linear interpolation between keys of equal point count. Feather is a blur and Expansion a stroke (positive grows, negative shrinks). Invert is available.
  - **Track backward / Track forward** (pen or ellipse) uses optical flow at 320 px. For each frame it takes flow samples inside the mask, fits a robust similarity (Umeyama least squares, refit without the worst quarter, scale clamped to ±10% a frame), applies it to the mask and keys every frame.
  - On the Glass Transition MP4 the tracked mask followed the bubble's growth through the push-in, with an upward drift of a few percent by the end (glass shows the flowers behind it). Fix drift by dragging the mask on that frame.

- **Keyframe interpolation.** Right-click a keyframe for Temporal Interpolation: Linear, Auto Bezier (smooth, the default, which matches every earlier setup), Ease In, Ease Out or Hold. Each has its own icon, and Delete keyframe is in the same menu. Each segment eases out of its left key and into its right key.
- **Stills (26 Nov).** Import › Image… (or drop an image) opens a single PNG, JPEG or WebP as a 5-second held clip, so animated effects move. Export defaults to Range: This frame, PNG, Full size, which downloads one full-resolution PNG with alpha. Several images at once open as a sequence.
- **Presets (26 Nov).**
  - Every effect except the LUT and Exposure has a Preset dropdown at the top of its controls (`FX_PRESETS`, 3–6 each), e.g. Holographic: Soap bubble, Oil slick, Nacre, Holographic sticker, Fine glitter, Projection. It shows Custom when the values match none. Animated properties keep their animation: the preset keys them at the playhead.
  - **Layered presets** (`LAYERED`, own folder in the Effects bin): clip effects plus adjustment layers masked to the subject or the world, with blend and opacity. Substrate shift, Meltdown halo, Signal ghost, Decimal cathedral, Phosphor organism, Membrane circulation, Cyber dream.
  - A layered preset replaces the clip's effects and layers made by an earlier layered preset (`fromPreset`, saved in setups); the user's own layers stay. Without a tracked subject or group A, subject/world masks fall back to a soft centred ellipse (inverted for the world).
- **Undo/redo (26 Nov).** Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl+Y, 300 steps. A snapshot of effects, layers (fx, mix, mask, timing), motion settings, In/Out and look-layer visibility is taken 350 ms after each change, so one slider drag is one step. A new clip starts a fresh history. Text fields keep the browser's own undo.
- **Sound-driven effects (26 Nov, sound.js).**
  - Analysis › Sound: *Use the clip's sound* (decodes the clip's own audio track) or *Load a soundtrack…* (WAV, MP3, M4A, AAC), with "Soundtrack starts at N s into the track". *Remove* clears it. A clip without a readable audio track says so.
  - `TorusSound.analyse(buffer, fps)` gives one value per video frame: loudness (RMS), bass (20–150 Hz) and treble (2–10 kHz) in dB, normalised to the 10th–99th percentile with a fast attack and 150 ms release; beats are onsets from spectral flux on 32 log bands (30 Hz–16 kHz) above an adaptive median threshold (Bello et al. 2005), each a 1 → 0 envelope with a 120 ms decay. The first frame is measured against silence (a track that starts on a hit keeps that beat), clamped so it never outweighs the rest.
  - Every effect's *Driven by* gains Sound (loudness), Bass, Treble and Beats. The engine reads them as `uSound` (vec4) in `driveVal` modes 10–13; `engine.frame(..., { sound })` takes `soundAt(i)`.
  - Timeline: an A1 "Sound" track under V1 shows loudness and beat ticks.
  - Playback plays the sound from the playhead in step with the rendered preview (restarts on loop).
  - Export MP4: a loaded soundtrack is encoded to AAC-LC 192 kbps with WebCodecs `AudioEncoder` for the exported range (`TorusSound.encodeAAC`, hand-built esds/mp4a entry for `mp4.js setAudio`); the clip's own sound is copied as before. Checked on ESO's PC: the exported MP4's audio decodes, and its beats land on the same frames as the beat-driven glow flashes (frames 12, 24, …).
- **Check (cold read) view (26 Nov, attention-ai.js).**
  - Program monitor view menu › Check (cold read). The frame is dimmed where a viewer's eye is unlikely to go, and the first three fixations are numbered (1 in blue).
  - A column beside the monitor (never over the frame) shows the frame at feed-thumbnail size (176 px, the 2-second read), its values in six tones, and plain readouts: where the eye lands first and its share of attention, where it goes next, the share of attention on the tracked subject, the 5th–95th percentile tonal range, and the share of the frame that is empty dark (dark and flat 8×8 cells).
  - Model: UNISAL (Droste, Jiao & Noble, ECCV 2020; Apache-2.0), MIT1003 fine-tuned weights, image mode. `dist/models/unisal_mit1003.onnx` (12.8 MB, dynamic size, input [1,1,3,H,W] ImageNet-normalised, output log density) ships in the zip and loads locally. Export script `tools/reference/unisal_export.py` (export a deep copy in eval mode: exporting the live model mutated its BatchNorm state); ONNX matches PyTorch (density correlation 0.99999999).
  - Analysis runs once per paused frame on a 1024 px copy (the frame bitmap can be closed while the model runs) and is cached for that frame. About a second on ESO's PC with WebGPU.
  - On the test bubble shot (`_test/orig.mp4`) with the bubble tracked: eye lands first in the centre (44% of attention), subject holds 52% of attention.
- **Exposure below 0 (26 Nov fix).** Clip Exposure and the Torus grade's "Exposure where graded" now darken the shown picture and then re-expand it, instead of scaling the expanded highlights. Scaling the expansion turned near-white grain (sky around a sun in a finished still) into salt-and-pepper speckle, because neighbouring pixels at 250 and 255 expand by up to 7× differently. Exposure 0 and above is unchanged; a darkened clipped light now goes grey instead of staying hot.
- **Setups.** Older setups open unchanged: an effect that was on counts as applied. Exports are identical to the previous interface (checked on the Glass Transition shot).

**Known limits.**
- PIZ, PXR24 and B44 EXR compression.
- Tiled EXR.
- Painted growth guides from stills are not used.
- Not available in the hosted page.

## Run locally

Three ways in:
- **Web (any computer):** the hosted Lab on claude.ai. Exports and studies save through the page's downloads permission; a study saves as a ZIP holding the `.torus` file, and the Lab opens those ZIPs directly. *Install app* adds it as an app from the Claude desktop app. The AI tools are local-only because hosted pages cannot reach the model servers.
- **Mac:** double-click `Start Texture Lab.command` or `Start Morphogenesis.command` (the first time, right-click > Open). It serves the app with Python if available; otherwise it opens `dist/index.html` directly, which works fully in Chrome.
- **Windows:** double-click `Start Texture Lab.bat` or `Start Morphogenesis.bat`.

Or by hand:

Extract the archive. From the folder containing dist, run:
```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```
Open http://127.0.0.1:8000/?texture=physarum. The bundled specimen loads automatically. Smart tools need internet the first time only.

## Where to work

- **shell.js** (v10): top bar, tool dock, Add gallery, command bar, scope switch, zoom/pan, scrubbable values, shortcuts, Select subject, Check. Drives the lab through `window.TorusLab` (studio.js). **layer-panel.js**: layer cards and the inspector placement.
- **motion-shell.js** / **motion-v2.css** (Morphogenesis v2): interface over motion.js.
- **gfx.js** (v10): effect layers; **fx-defs.js**: effect definitions shared with Morphogenesis.
- **studio.js**: loading, selection, preview, study saves, exports and the generic parameter panel. Presets come from `presets` plus `Treatments.presets`. Each preset can declare `fields` as `[key, label, min, max]`, plus `choices` and `group`.
- **treatments.js**: everything new. It covers regions (`regionField`, `finishRegion`), each treatment as a full-frame pass, the cut-out compositor and `diagnose`. Plate coordinates (`unit = long side / 1150`) keep preview and native export identical. Region fields are computed from the original plate at up to 1024 px and cached.
- **compose-ui.js**: region panel and region tools (pick band, paint, Smart select), the cut-out handle, alignment checks and the depth button.
- **smart.js**: lazy model loading for depth and SAM, with a WebGPU fp16 → fp32 → WASM q8 fallback chain.
- **layer-stack.js**: legacy layers without a region keep v8's fused stripe path, which is bit-identical. Any v9 treatment, or any legacy layer with a region, runs as a full-frame stage over the accumulated plate.
- **study.js**: `.torus` studies.
  - `TORUSST1` is written when a study has no cut-outs or masks; it keeps the v8 layout and adds `depthBytes`.
  - `TORUSST2` appends cut-out and mask images after the depth map and records their byte lengths in `assets`.
  - v8 files open unchanged.
- Untouched from v8: texture.js, physarum.js, anatomy.js, guide.js, route-editor.js, route-material.js, passes.js.

## Checks run for v9

- **v8 studies.** A stacked study (Physarum + sacred + dither) and a locked-fibre study both reopen. The locked fibre is preserved, and the full-resolution PNG exports are **bit-identical** to v8's (mean and max difference 0).
- **v9 study round-trip.** Cut-out, engraving with a prominence region and seam, optics and Physarum: preview and export are identical after saving and reopening.
- **Transparency.** Alpha never decreases. Cut-outs add alpha only where placed. Physarum-only output on transparent art is identical to v8.
- **4K.** A 3840×2160 plate with engraving, marbling, optics, print and a region exports at full resolution with no tile seams. It took 16 s in a CPU-only headless browser.
- **Smart tools on ESO's PC (built-in browser, WebGPU).** Depth: model download about 4 s, inference about 3 s. SAM: download about 2 s, a one-click selection in about 3 s, committed as a region mask.

## Known limits / next steps

- The engraving can show a faint cell lattice in large flat dark areas. That's invisible once the treatment is confined to a region, which is the intended use.
- Treatments run on the CPU in JavaScript. A WebGPU port of the per-pixel passes would make 4K previews near-instant.
- Smart select works on the plate only. Selecting inside a cut-out image is not wired yet.
- Next candidates: Smart select for cut-out mattes, depth-based relighting of cut-outs (normals from depth), stippling (weighted Voronoi).
