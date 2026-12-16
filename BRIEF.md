# Torus Labs — Improvement Brief (Morphogenesis + Texture Lab)

Nov 30, 2026 · ESO

## Mission

Take ESO's two browser-local Torus tools, **Morphogenesis** (video post-production) and **Texture Lab** (stills compositing), from strong prototypes to the best tools of their kind for Torus work, without breaking a single existing study, setup or export.

**Who it's for.** ESO (Esoviz) is the visual artist behind Torus: avant-garde, life-centric "schizo mysticism" of living organisms, membranes, fibres and cybernetic structures, rendered in Blender and finished in post. Both apps run locally in the browser (Chrome) on ESO's M3 MacBook and Windows PC, with optional local AI models.

**What changed since they were built.** Antigravity has built Torus FX, the After Effects plugin pack, from the same look language. So the apps no longer need to be all-in-one. Morphogenesis becomes the place for what AE can't do (frame memory, shot-aware looks, Torus-specific analysis); Texture Lab becomes the finest stills compositor for Torus artwork. Both should share one look language with the plugins.

**Success** means ESO finishes real Torus pieces faster and better in these apps than anywhere else, every look reads as deliberate, physical and alive to a cold viewer, and every old file still opens and renders exactly as before.

## The bar and the non-negotiables

Every visual change ships only when its output, judged on screen and never by intent, scores an honest 8 or higher on all four Torus laws: **would Esoviz be proud**, **avant-garde schizo mysticism**, **intentional Torus concept clarity**, **life-centric** (grounded in biology and nature). The cold-viewer test applies: what a stranger reads at a 2-second thumbnail and at 10 seconds, and whether both match the intent.

**ESO's standing rule, verbatim:** *"When making changes, preserve editable `.torus` studies, locked fibre geometry, transparency, and full-resolution PNG exports."*

- **Old files open and render identically.** Every `.torus` study (TORUSST1 and TORUSST2) and every `.torusmotion` setup opens, and its export is bit-identical to today's, unless ESO explicitly approves a visual change. A new feature that changes old output goes behind a setting that defaults off for old files.
- **Locked fibre geometry stays locked.** Fibre Studio routes, guides and locked Physarum fibres never move or re-randomise.
- **Transparency is sacred.** Alpha never drops where an operation has no reason to touch it; transparent PNG in gives transparent PNG out.
- **Full-resolution exports.** No caps, no tiling seams, no silent downscaling. 4K and above export at full size.
- **Local and private.** Nothing leaves ESO's machine. AI models load from `dist/models/` or download once into the browser cache. The apps work offline after first use.
- **Deterministic.** Same file, same settings, same pixels, every session.
- **Mac matters.** Everything works in Chrome on the M3 MacBook, not only on the Windows PC.
- **No regressions in feel.** Undo, shortcuts, scrubbable values and the canvas-first layout stay at least as good as now.

## What exists today

Both apps ship together in this package (`Torus_Labs_v10/`): plain HTML, CSS and JavaScript in `dist/`, no build step, served locally by the launchers (`Start Morphogenesis` / `Start Texture Lab`, `.command` for Mac, `.bat` for Windows). `HANDOFF.md` is the full design history and must be read first.

**Morphogenesis** (`motion.html`): post-production for finished renders. Imports MP4/MOV, image sequences, single stills and Blender multilayer EXR passes; Premiere-style monitor, timeline, adjustment layers, masks, keyframes; exports H.264 MP4 with sound or PNG frames with alpha.

| File | Role |
| --- | --- |
| `motion.js` | App logic: clip, timeline, layers, masks, keyframes, undo, setups, export |
| `motion-gl.js` | WebGL2 half-float engine, all effect shaders, glare FFT, palettes |
| `motion-shell.js`, `motion-v2.css`, `motion.css` | The current interface (modern Premiere layout, Add gallery, command bar, scope) |
| `fx-defs.js` | Effect definitions, ranges, defaults, presets, looks; shared with Texture Lab |
| `mp4-demux.js`, `mp4.js` | Frame-accurate MP4/MOV reading (WebCodecs) and MP4 muxing with audio |
| `exr.js` | Multilayer EXR, Cryptomatte and depth passes |
| `motion-flow.js`, `flow-ai.js`, `consistency.js` | Optical flow (classic and NeuFlow v2), look stabilising, de-flicker |
| `sound.js` | Sound analysis (loudness, bass, treble, beats) driving effects, AAC export |
| `tracker-ai.js`, `depth-ai.js`, `attention-ai.js`, `models.js` | Local AI: EdgeTAM subject tracking, Video Depth Anything, UNISAL attention (Check view), model loading |

**Texture Lab** (`index.html`): canvas-first stills compositor. Layers of textures, growth simulations, treatments and Morphogenesis effects, each with regions (depth, luminance, masks, smart selections, painted areas); cut-out image layers; `.torus` studies; full-resolution PNG export with alpha.

| File | Role |
| --- | --- |
| `studio.js`, `shell.js`, `layer-panel.js`, `studio.css` | App core, canvas-first interface, layer cards, command bar, tools |
| `treatments.js`, `compose-ui.js` | Treatments (engraving, darkfield, marbling, optics, print finish), regions, cut-outs, alignment checks |
| `gfx.js` | Morphogenesis effects as layers, through `motion-gl.js` |
| `physarum.js`, `colony.js`, `route-editor.js`, `route-material.js`, `guide.js`, `anatomy.js` | Physarum growth, Primordial colony, Fibre Studio, guides |
| `texture.js`, `layer-stack.js`, `passes.js` | Texture generators, legacy layer path (bit-identical to v8), fibre passes |
| `study.js` | `.torus` save and open (TORUSST1/TORUSST2) |
| `smart.js` | Depth Anything V2 and SlimSAM through Transformers.js |

**Known weak spots** (from `HANDOFF.md` and use): Texture Lab treatments run on the CPU, so 4K previews are slow; exports of a luminance-band region and of Marbled flow differ between fresh sessions (pre-existing nondeterminism); tracked masks are 256×256 and soft at fine edges; no regression test suite ships with the code.

## Morphogenesis: what to improve

Ranked by value to ESO. Morphogenesis's edge over AE is everything that needs **frame memory** or **understanding of the footage**; invest there first.

| # | Improvement | Why | Done when |
| --- | --- | --- | --- |
| 1 | **Shot tools.** Detect cuts (TransNetV2 or equal, permissive licence, local), give each shot its own look, **Match to shot** (exposure, white balance and tone matched to a reference shot) and **Copy look** to other shots. Looks blend smoothly across a chosen number of frames at each cut, never jump. | ESO's films are cut from mixed sources; matching them by hand is the slowest part of finishing. ESO asked for exactly this. | A 30-shot mixed-source edit can be matched and given a consistent Torus look in minutes; no visible jumps at cuts unless asked for |
| 2 | **Auto-adjust per shot.** Analyse each shot (exposure, contrast, colour cast, noise, motion, attention) and propose settings for the look, which ESO accepts, tweaks or rejects per shot, with smooth transitions. | ESO's request: an assistant that judges what would improve each scene. | Proposals are visibly better than the untreated shot on a blind check, and every proposal is editable |
| 3 | **AE round trip.** Import a matte sequence from AE (PNG alpha or luma, or a video) as the subject (group A), so AE roto drives Subject / World, layer masks and the Torus field. Export PNG frames with alpha and an MP4 that drop straight back into AE. | ESO rotos in AE now. | An AE Roto Brush matte drives every subject-aware feature exactly, frame-aligned |
| 4 | **Frame-memory effects to the highest standard.** Living echoes, Time displacement, Meltdown, Emanations and the Torus field are what AE can't do. Push them further: the Torus field as true 3D particles occluded by depth (Blender pass or estimated), echoes that respect the matte, Meltdown that can be confined to the world. | This is Morphogenesis's unique value now that the plugins exist. | Each passes the cold-viewer test at 8+ on ESO's test shots |
| 5 | **Cybermycelium, live.** The plugin's growth effect, but simulated over time on the footage: it feeds on light, grows around the tracked subject, reacts to motion and sound. Exports transparent frames. | A frame-memory version can do what the plugin can't. | Reads as a living colony at 2 s and as cybernetic at 10 s, on ESO's footage |
| 6 | **Sharper subject edges.** Refine tracked masks at full resolution (guided filter against the frame, or a permissively licensed matting model), so fibres and glass edges stay crisp. | 256×256 masks are soft at fine detail. | Fibre and bubble edges hold at 4K without halos or chatter |
| 7 | **Retiming and resolution.** Frame interpolation (RIFE, MIT licence) for slow motion and frame-rate changes; optional upscaling with a permissive model. | Mixed-source footage arrives at mixed frame rates and sizes. | Smooth 2× and 4× slow motion without warping on ESO's clips |
| 8 | **Speed.** Faster 4K preview and export (WebGPU where it helps, with the WebGL2 path kept for identical output of old setups). | 4K finishing should feel live. | Measured before and after on the same shots; no old setup changes its output |

Also in scope: the interface keeps improving in the direction of the v2 layout (monitor first, clean right panel, Add gallery with live previews, command bar). A multi-clip timeline is welcome only if it doesn't slow down single-clip finishing.

## Texture Lab: what to improve

Ranked by value to ESO. Texture Lab's edge is building one finished still with care: growth, fibres, regions seen differently, the print finish.

| # | Improvement | Why | Done when |
| --- | --- | --- | --- |
| 1 | **GPU treatments.** Port the CPU treatments (engraving, darkfield, marbling, optics, print finish, regions) to the GPU for near-instant previews at 4K. Old studies keep their exact output: either the GPU path reproduces it bit for bit, or old studies keep the CPU path for export and new studies opt in. | Slow 4K previews break the flow of composing. | Every slider re-renders a 4K preview in well under a second; old studies export bit-identically |
| 2 | **Fix the known nondeterminism.** Luminance-band regions and Marbled flow export differently between fresh sessions. | Determinism is a non-negotiable. | Same study, same pixels, every session |
| 3 | **16-bit and print-ready export.** 16-bit PNG (and TIFF if simple) alongside the 8-bit PNG, with alpha, at any size; colour profile embedded. | ESO's still masters are 16-bit; large prints need it. | A 4K and an 8K 16-bit export, verified for banding and alpha |
| 4 | **Better cut-outs.** Smart select and Select subject inside cut-out images; a permissively licensed matting pass for fine edges; relighting of cut-outs from estimated depth (normals), so placed elements take the scene's light. | Composites are the heart of Torus stills; edges and light decide whether they belong. | A cut-out specimen placed in a render reads as part of it at 100% zoom |
| 5 | **Composition intelligence.** Extend Check (cold read): where the eye lands, value structure, empty dark, plus concrete suggestions tied to the art direction guide ("the left third is an empty dark void", "the focal point holds 18% of attention"), each one clickable to the region it means. | The cold-viewer test is ESO's bar; the tool should help hit it. | Suggestions match ESO's own judgement on his approved and rejected stills |
| 6 | **New Torus treatments.** Weighted-Voronoi stippling; structural colour (nacre, photonic) as a layer; Cybermycelium as a growth layer that roots into regions and cut-outs; ring-node graphs grown along tissue ridges as a proper layer. | Each is part of the Torus visual language and slow to do by hand. | Each passes the cold-viewer test at 8+ on ESO's stills |
| 7 | **Faster growth.** WebGPU Physarum and Primordial colony for hundreds of thousands of agents, with identical results for old studies (or a versioned new mode). | Denser, finer growth is a stated next step in `HANDOFF.md`. | 10× the particles at the same speed; old studies unchanged |
| 8 | **Variations.** Save snapshots of the stack, compare two side by side, export a contact sheet of variations. | Finding the strongest version is how Torus stills get to 8+. | One click from stack to labelled contact sheet |

## One look language across apps and plugins

The two apps and the Torus FX plugins should feel like one family: the same look in Texture Lab, Morphogenesis and After Effects.

- **One source of truth.** `fx-defs.js` already holds effects, ranges, presets and looks for both apps. Where Antigravity's plugins improved an effect (the Torus models), bring that improvement back into the apps' engine, so a preset gives the same picture everywhere.
- **Portable looks.** A look saved in one app opens in the other, and can be exported in a form the plugins can apply (for example an AE animation preset or a JSON the plugins read).
- **Shared art direction.** The Torus × Esoviz art direction guide v3 and ESO's approved stills are the reference for every default, preset and suggestion, in all three.
- **Shared vocabulary.** The same effect names, control names and preset names in all three, in plain words (no internal jargon such as "group A" in the interface where "subject" is meant).

## Verification

**First job, before any change: build the regression suite.** Today's code is the reference. Render golden outputs from it, store their hashes, and run the suite after every change on the same machine and browser. Nothing is handed to ESO with a failing test or without evidence.

**Golden set**

- Texture Lab studies: a v8 stacked study (Physarum + sacred + dither), a locked-fibre study, a v9 study with a cut-out, engraving region, seam and optics, a v10 study with effect layers, and one on a transparent PNG.
- Morphogenesis setups: the Glass Transition shot with Cryptomatte passes, `alien_bubbles_2.mp4` with its v8 setup, each layered preset, a sound-driven export, and a still exported as one PNG.

| # | Test | Pass when |
| --- | --- | --- |
| 1 | Old files | Every golden study and setup opens and exports bit-identically (PNG hashes; MP4 frame hashes after decode) |
| 2 | Locked fibres | Locked routes and guides are unchanged, point for point |
| 3 | Transparency | Alpha never drops where nothing touched it; transparent in, transparent out |
| 4 | Full resolution | 4K and 8K exports at full size, no seams, no banding |
| 5 | Determinism | The same study exports identically in two fresh sessions |
| 6 | Mac | Every test passes in Chrome on the M3 MacBook, not only on the Windows PC |
| 7 | Offline | After first use, both apps work with the network off |
| 8 | Performance | Measured before and after for each speed claim, on the same files |
| 9 | Quality | Every new or changed look: a contact sheet on ESO's footage and stills, scored against the four laws (8+ each, judged on screen), plus a blind A/B against the previous version, which the new one must win |
| 10 | ESO | ESO's verdict on his own machine decides what ships; his notes feed the next round |

## Inputs, order of work and handoff

**What ESO hands over**

| Item | For |
| --- | --- |
| `Torus_Labs_v10/` (in this package) | Both apps, launchers and `HANDOFF.md` (read first, in full) |
| Golden files | The studies, setups and footage listed in Verification |
| Art direction | Torus × Esoviz art direction guide v3, the analysis of Torus's published artwork, a folder of approved stills and frames |
| Torus FX plugin source | So effect improvements can flow back into `fx-defs.js` and `motion-gl.js` |

**Order of work.** Each step ends with a build ESO tries on his own machine before the next.

1. Regression suite and golden set (no feature work before it passes on today's code).
2. Morphogenesis 1–3: shot tools, auto-adjust per shot, AE matte round trip.
3. Texture Lab 1–3: GPU treatments, determinism fixes, 16-bit export.
4. Morphogenesis 4–6 and Texture Lab 4–6.
5. The rest, plus bringing the plugin improvements back into the shared engine.

**Rules for the work.** Permissive licences only (MIT, BSD, Apache 2.0, zlib); no GPL, no non-commercial models or code. Keep the apps build-free and runnable by double-clicking a launcher. Keep `HANDOFF.md` current with every change: what changed, why, how it was verified.

**Handoff package**

- [ ] Updated `Torus_Labs` zip with launchers
- [ ] Regression suite with its golden hashes and a one-command runner
- [ ] Test report: every Verification test with numbers, plus contact sheets and clips
- [ ] Updated `HANDOFF.md`

**Open questions for ESO**

- Is the order above right, or is one feature more urgent?
- Should old files ever be allowed to look different if the new look is clearly better (with ESO's approval per file), or stay identical forever?
