/* Effect definitions shared by Morphogenesis (motion.js) and Texture Lab (gfx.js):
   the effects, their parameters in interface units, presets, and the conversion
   to the GPU engine's units (motion-gl.js). */
window.TorusFX = (() => {
    'use strict';
    const DRIVES = [['none', 'Everywhere'], ['light', 'Light'], ['shadow', 'Shadow'], ['edges', 'Edges'], ['motion', 'Motion'], ['still', 'Stillness'], ['vertical', 'Top to bottom'], ['radial', 'Centre outwards'], ['near', 'Near (depth pass)'], ['far', 'Far (depth pass)'], ['sound', 'Sound (loudness)'], ['bass', 'Bass'], ['treble', 'Treble'], ['beat', 'Beats']];
    const GROUPS = ['A', 'B', 'C', 'D'];
    const pct = v => v + '%';
    const CHOICE_LABELS = { follow: 'Follow', kind: 'Type', stick: 'Dots', trigger: 'Keyframes', tape: 'Tape speed', mask: 'Mask', colour: 'Colour', pattern: 'Pattern', palette: 'Palette', aperture: 'Aperture', style: 'Style' };
    const EFFECTS = [
        { id: 'time', stage: 'Time', name: 'Time displacement', drive: 'radial', place: true,
            detail: 'Different parts of the frame live at different moments. The drive decides which parts lag behind: light, edges, motion, a sweep from top to bottom, or outward from a centre you place (a time lens around the subject).',
            params: [['depth', 'Reach back', 1, 47, 12, v => v + ' frames'], ['amount', 'Strength', 0, 100, 100, pct], ['x', 'Centre across', 0, 100, 50, pct], ['y', 'Centre down', 0, 100, 50, pct]] },
        { id: 'echo', stage: 'Time', name: 'Living echoes', drive: 'motion',
            detail: 'Bright matter leaves echoes that ride the measured motion of the footage, curl like smoke and shift hue as they age. They follow each path through the frame instead of streaking in straight lines.',
            params: [['length', 'Length', 2, 96, 22, v => v + ' frames'], ['carry', 'Anchored to the scene', -100, 200, 100, pct], ['swirl', 'Curl', 0, 100, 35, pct],
                ['hue', 'Tails turn', -60, 60, 25, v => v === 0 ? 'Neutral' : (v > 0 ? 'Cool ' : 'Warm ') + Math.abs(v) + '%'], ['diffuse', 'Diffusion', 0, 300, 110, pct],
                ['threshold', 'Emits from', 0, 100, 45, v => v < 60 ? 'Bright tones ' + v + '%' : 'Highlights ' + v + '%'], ['mix', 'Echo strength', 0, 300, 125, pct]] },
        { id: 'emanate', stage: 'Time', name: 'Emanations', drive: 'none', place: true,
            choices: { style: [['aura', 'Aura of light'], ['contours', 'Outlines']] }, defaults: { style: 'aura' },
            detail: 'The subject sheds its own past outlines: contours from earlier frames ripple outward as a halo around the body, turning hue as they age. Place the centre on the organism, set Body to its size, and key both to follow.',
            params: [['x', 'Centre across', 0, 100, 50, pct], ['y', 'Centre down', 0, 100, 50, pct], ['body', 'Body', 5, 120, 40, v => v + '% of height'], ['radius', 'Reach', 10, 200, 95, v => v + '% of height'],
                ['shells', 'Shells', 1, 12, 7, v => v], ['step', 'Frames between shells', 1, 12, 2, v => v], ['grow', 'Expansion', 0, 100, 40, pct],
                ['threshold', 'From', 0, 100, 38, v => v + '% (light or edges)'], ['soft', 'Softness', 0, 100, 40, pct], ['hue', 'Hue turn', -30, 30, 12, v => v + '° per shell'], ['decay', 'Fade', 0, 100, 25, pct], ['mix', 'Strength', 0, 300, 125, pct]] },
        { id: 'refract', stage: 'Matter', name: 'Membrane refraction', drive: 'none',
            detail: 'Light bends where it crosses membranes and edges, each wavelength by a different amount, so boundaries open into vivid spectral caustics, like light through a cell wall.',
            params: [['strength', 'Bend', 0, 300, 85, pct], ['dispersion', 'Dispersion', 0, 250, 100, pct], ['scale', 'Membrane scale', 0, 40, 20, v => (v / 10).toFixed(1)]] },
        { id: 'field', stage: 'Torus', name: 'Torus field', noDrive: true, place: true,
            choices: { follow: [['keys', 'Keyed centre'], ['A', 'Follows the subject (group A)']] }, defaults: { follow: 'keys' },
            detail: 'Spores streaming a toroidal loop around the subject: rising through its axis and out of the top in cyan-white, arcing out, falling down the sides in gold and back in at the base. Spores behind the body are hidden. Key centre, size and body to follow the organism, or, with Blender passes, let it follow group A: the field centres on the organism every frame, Size is relative to it (100% = its own radius), and the organism\u2019s exact silhouette hides what passes behind it.',
            params: [['x', 'Centre across', 0, 100, 50, pct], ['y', 'Centre down', 0, 100, 50, pct], ['size', 'Size', 5, 150, 45, v => v + '% of height'], ['body', 'Body (hides spores behind it)', 0, 150, 40, v => v + '% of height'],
                ['thickness', 'Tube', 10, 95, 70, pct], ['tilt', 'View from above', 0, 80, 16, v => v + '°'], ['lines', 'Streams', 2, 40, 14, v => v + ' per shell'], ['twist', 'Twist', -100, 100, 30, pct],
                ['speed', 'Flow speed', 0, 100, 35, pct], ['rings', 'Streamlines', 0, 100, 0, pct], ['intensity', 'Strength', 0, 350, 115, pct]] },
        { id: 'dof', stage: 'Lens', name: 'Depth of field', noDrive: true, needs: 'depth',
            choices: { aperture: [['diatom', 'Diatom valve'], ['radiolarian', 'Radiolarian'], ['mycelium', 'Hyphae'], ['iris', 'Seven-blade iris']] }, defaults: { aperture: 'iris' },
            detail: 'Defocus from the Z pass, seen through an organic aperture: out-of-focus lights take its shape, so a diatom valve turns them into lattices of pore-light. Click Pick focus, then click the frame. Key Focus to pull focus.',
            params: [['focus', 'Focus', 0, 100, 30, v => v + '% into the scene'], ['size', 'Blur', 0, 100, 35, pct]] },
        { id: 'glow', stage: 'Lens', name: 'Optical glow', drive: 'none',
            detail: 'Light spreads with the inverse-square falloff of a real lens, so brighter sources reach further. With Spectral up, red spreads furthest and blue stays close.',
            params: [['intensity', 'Strength', 0, 600, 115, pct], ['threshold', 'Starts at', 0, 150, 35, pct], ['spread', 'Reach', 0, 150, 75, pct], ['spectral', 'Spectral', 0, 200, 75, pct]] },
        { id: 'glare', stage: 'Lens', name: 'Diffraction glare', drive: 'none',
            choices: { aperture: [['diatom', 'Diatom valve'], ['radiolarian', 'Radiolarian'], ['mycelium', 'Hyphae'], ['iris', 'Seven-blade iris']] }, defaults: { aperture: 'diatom' },
            detail: 'The brightest sources are seen through a living organic aperture with undulating octopus-tentacle light filaments and nine-wavelength spectral diffraction: diatom grating orders, radiolarian glory rings, or fibrous hyphae bursts.',
            params: [['intensity', 'Strength', 0, 400, 125, pct], ['threshold', 'Only above', 5, 250, 48, pct], ['sources', 'Lights that glare', 1, 60, 8, v => 'Brightest ' + v], ['colour', 'Colour', 0, 200, 75, pct], ['size', 'Size', 5, 100, 32, pct], ['life', 'Aperture life', 0, 100, 85, pct], ['angle', 'Angle', 0, 180, 0, v => v + '°'], ['spin', 'Turn', -30, 30, 0, v => v + '° per second']] },
        { id: 'halation', stage: 'Film', name: 'Halation', drive: 'none',
            detail: 'Light passes through the film base and reflects back into the red layer, leaving a warm rim where bright areas meet darker ground.',
            params: [['intensity', 'Strength', 0, 400, 95, pct], ['threshold', 'Starts at', 0, 150, 38, pct], ['size', 'Size', 0, 150, 50, pct], ['range', 'Over tones up to', 10, 100, 68, pct]] },
        { id: 'grain', stage: 'Film', name: 'Film grain', noDrive: true,
            choices: { colour: [['colour', 'Colour'], ['mono', 'Mono']] }, defaults: { colour: 'colour' },
            detail: 'Grain is modelled as random silver discs (a Boolean model), redrawn every frame as in real film, with a grain size for each colour layer. It keeps its look at any export size.',
            params: [['amount', 'Amount', 0, 100, 18, pct], ['size', 'Grain size', 30, 300, 100, pct]] },
        { id: 'grade', stage: 'Film', name: 'Torus grade', noDrive: true, where: true,
            detail: 'Torus’s palette: shadows fall to navy, lights to cream, and living greens stay alive. Colour kept sets how much of the original hue survives. With Blender passes, grade only the world (All but group A) so the organism keeps its own colour, and sink the world with Exposure.',
            params: [['amount', 'Amount', 0, 150, 75, pct], ['keepColour', 'Colour kept', 0, 100, 30, pct], ['keepGreen', 'Greens kept', 0, 100, 85, pct],
                ['exposure', 'Exposure where graded', -30, 30, 0, v => (v > 0 ? '+' : '') + (v / 10).toFixed(1) + ' stops']] },
        { id: 'lut', stage: 'Film', name: 'Film look (LUT)', noDrive: true, where: true,
            detail: 'A colour look from a 3D LUT (.cube), the standard used by Premiere, Resolve and film emulations. Load your own, or use the film-print LUTs made with spektrafilm (spectral simulations of real negative and print stocks). Strength mixes it with the picture.',
            params: [['amount', 'Strength', 0, 100, 100, pct]] },
        { id: 'holo', stage: 'Holographic', name: 'Holographic', drive: 'none',
            choices: { kind: [['film', 'Thin film (bubble, oil, nacre)'], ['foil', 'Diffraction foil'], ['projection', 'Projected hologram']] }, defaults: { kind: 'film' },
            detail: 'Interference colour computed from the physics, per wavelength. Thin film: light reflects off both faces of a film a few hundred nanometres thick and the two reflections interfere (Airy summation over 24 wavelengths, the model behind Belcour & Barla 2017), so colour shifts with thickness and angle, as on a soap bubble or nacre. Diffraction foil: a mosaic of microscopic gratings throwing their spectral orders. Projected hologram: scanned, flickering light with bright edges. The picture’s relief (or estimated depth) tilts the surface and a slowly circling light sweeps the colour across it.',
            params: [['mix', 'Colour', 0, 200, 75, pct], ['sheen', 'Sheen', 0, 400, 135, pct], ['thickness', 'Film thickness', 100, 1200, 460, v => v + ' nm'], ['variation', 'Thickness variation', 0, 200, 75, pct],
                ['relief', 'Relief', 0, 200, 75, pct], ['sweep', 'Light sweep', 0, 200, 45, pct], ['scale', 'Pattern scale', 0, 100, 35, pct]] },
        { id: 'dither', stage: 'Digital', name: 'Cyberdither', drive: 'none',
            choices: { pattern: [['bayer', 'Ordered (Bayer)'], ['blue', 'Blue noise'], ['halftone', 'Halftone dots']], palette: [['torus', 'Torus'], ['ink', '1-bit ink'], ['cyber', 'Cyber'], ['phosphor', 'Phosphor green'], ['source', 'Source colour']], stick: [['on', 'Sticks to surfaces'], ['off', 'Fixed to the screen']] },
            defaults: { pattern: 'bayer', palette: 'torus', stick: 'on' },
            detail: 'The picture reduced to a few colours and rebuilt from dots. The dots ride the measured motion, so they stick to moving surfaces instead of swimming over them (after Rune Skovbo Johansen’s surface-stable dithering, here driven by optical flow). Patterns: ordered Bayer, blue noise (void-and-cluster) or halftone dots. Palettes: Torus navy-cyan-green-gold-cream, 1-bit ink, cyber magenta-cyan, phosphor green, or the source colours at a few levels. Glitch slips a few bands sideways each frame.',
            params: [['mix', 'Strength', 0, 100, 100, pct], ['cell', 'Dot size', 1, 24, 4, v => v + ' px at 1080'], ['levels', 'Levels (source colour)', 2, 16, 4, v => v], ['contrast', 'Contrast', -50, 200, 35, pct], ['spread', 'Dither spread', 0, 300, 135, pct], ['glitch', 'Glitch', 0, 200, 15, pct]] },
        { id: 'vhs', stage: 'Analog', name: 'VHS signal', drive: 'none',
            choices: { tape: [['sp', 'SP'], ['lp', 'LP'], ['ep', 'EP (softest)']] }, defaults: { tape: 'sp' },
            detail: 'The picture sent through an NTSC VHS signal chain rather than covered with scratches: luma and chroma split (YIQ), each limited to the tape’s bandwidth (colour very soft and late), peaking that rings at edges, composite cross-colour on fine detail, a wavering line timebase, a rolling tracking band, head-switching at the bottom, snow and dropouts. After composite-video-simulator and ntsc-rs.',
            params: [['mix', 'Strength', 0, 100, 100, pct], ['bleed', 'Colour bleed', 0, 100, 50, pct], ['sharpen', 'Ringing', 0, 100, 40, pct], ['rainbow', 'Composite rainbow', 0, 100, 30, pct], ['noise', 'Snow', 0, 100, 25, pct],
                ['wave', 'Edge wave', 0, 100, 30, pct], ['tracking', 'Tracking error', 0, 100, 15, pct], ['head', 'Head switching', 0, 100, 50, pct], ['dropouts', 'Dropouts', 0, 100, 15, pct], ['saturation', 'Saturation', 0, 200, 100, pct]] },
        { id: 'crt', stage: 'Analog', name: 'CRT monitor', noDrive: true,
            choices: { mask: [['grille', 'Aperture grille'], ['slot', 'Slot mask'], ['shadow', 'Shadow mask']] }, defaults: { mask: 'grille' },
            detail: 'The picture on a tube: scanlines drawn by Gaussian beams that widen as they brighten (the model in Timothy Lottes’ and crt-royale’s shaders), a phosphor mask (Trinitron aperture grille, slot or shadow mask), barrel curvature, glow in the glass, phosphor persistence and vignette.',
            params: [['lines', 'Scanlines', 120, 1080, 480, v => v + ' lines'], ['scan', 'Scanline strength', 0, 100, 70, pct], ['beam', 'Beam widens with light', 0, 100, 50, pct], ['maskAmt', 'Mask', 0, 100, 55, pct],
                ['curve', 'Curvature', 0, 100, 20, pct], ['glow', 'Glow', 0, 100, 30, pct], ['persist', 'Persistence', 0, 100, 25, pct], ['vignette', 'Vignette', 0, 100, 30, pct]] },
        { id: 'meltdown', stage: 'Cybernetic', name: 'Meltdown (datamosh)', drive: 'none',
            choices: { trigger: [['interval', 'Keyframe every Hold frames'], ['cuts', 'Melt across each cut']] }, defaults: { trigger: 'interval' },
            detail: 'Datamoshing with the measured motion (Careaga, Krishna Reddy & Aksoy, Datamoshing with Optical Flow, 2023): the picture stops refreshing and is pushed by the motion of what follows, as when a video loses its keyframes. Macroblocks quantise the motion like MPEG vectors; Residual lets new detail leak through. Feedback is cyberpositive: the push accelerates the longer the meltdown runs, until the next keyframe. Melt across each cut carries the old shot on the new shot’s motion (a classic mosh transition).',
            params: [['mix', 'Strength', 0, 100, 100, pct], ['hold', 'Hold', 2, 240, 48, v => v + ' frames'], ['smear', 'Push', 0, 300, 100, pct], ['blocks', 'Macroblocks', 0, 32, 8, v => v ? v + ' px' : 'Per pixel'], ['residual', 'Residual', 0, 100, 35, pct], ['feedback', 'Feedback', 0, 100, 20, pct]] },
        { id: 'cybernetics', stage: 'Cybernetic', name: 'Cybernetics', drive: 'none',
            choices: { palette: [['biolume', 'Torus Biolume'], ['gold', 'Oracle Gold'], ['abyss', 'Abyssal Indigo'], ['jade', 'Phosphor Jade'], ['magenta', 'Cyber Magenta'], ['source', 'Source colour']] },
            defaults: { palette: 'biolume' },
            detail: 'Four living cybernetic engines in one substrate: Autopoiesis (curl feedback & Turing striations), Heterarchy (non-hierarchical synaptic node mesh & pulses), Bio-Sensor (adaptive topographic isolines, scan beam & reticles), and Signal Matrix (procedural decimal glyphs).',
            params: [['intensity', 'Intensity', 0, 200, 125, pct], ['autopoiesis', 'Autopoiesis (feedback)', 0, 200, 160, pct], ['heterarchy', 'Heterarchy (synapse web)', 0, 200, 0, pct],
                ['biosensor', 'Bio-Sensor (isolines/HUD)', 0, 200, 20, pct], ['matrix', 'Signal Matrix (glyphs)', 0, 200, 0, pct],
                ['scale', 'Scale', 10, 200, 110, pct], ['speed', 'Pulse speed', 0, 200, 85, pct], ['chroma', 'Chromatic phase', 0, 200, 120, pct],
                ['threshold', 'Sensitivity', 0, 100, 25, pct], ['edgeLock', 'Edge lock', 0, 100, 35, pct], ['bgDarken', 'Background darken', 0, 100, 18, pct], ['mix', 'Mix', 0, 100, 100, pct]] },
        { id: 'numogram', stage: 'Cybernetic', name: 'Decimal labyrinth', drive: 'none',
            choices: { colour: [['syzygy', 'Syzygy colours'], ['image', 'Picture colour']] }, defaults: { colour: 'syzygy' },
            detail: 'The picture rewritten in decimal numerals, after the Ccru’s numogram. Each cell shows its zone, 0 to 9, from its brightness. Zones pair into the five syzygies that sum to nine (9::0, 8::1, 7::2, 6::3, 5::4), each in its own colour. Each syzygy’s current (the difference of its pair) flickers through its cells; pulses run the Time-Circuit 8::1 → 7::2 → 5::4 → 8::1, while 6::3 (Warp) and 9::0 (Plex) loop on themselves.',
            params: [['mix', 'Strength', 0, 100, 85, pct], ['cell', 'Cell size', 6, 64, 22, v => v + ' px at 1080'], ['speed', 'Current speed', 0, 100, 40, pct], ['glow', 'Glyph light', 0, 200, 80, pct], ['ground', 'Picture behind', 0, 100, 35, pct]] },
        { id: 'finish', stage: 'Film', name: 'Exposure and roll-off', always: true, noDrive: true,
            detail: 'Exposure in stops, and where highlights begin to roll off softly instead of clipping. Very bright light drifts toward white, as on film.',
            params: [['exposure', 'Exposure', -20, 20, 0, v => (v > 0 ? '+' : '') + (v / 10).toFixed(1) + ' stops'], ['knee', 'Roll-off starts at', 50, 100, 80, pct]] }
    ];
    function defaults() {
        const fx = {};
        for (const e of EFFECTS) {
            fx[e.id] = { on: !!e.always, applied: !!e.always, drive: e.drive || 'none', driveAmount: 100, where: 'all', ...(e.defaults || {}) };
            for (const [k, , , , d] of e.params) fx[e.id][k] = d;
        }
        return fx;
    }
    const STARTS = {
        'Oracle light': { glow: { on: true, intensity: 125, threshold: 35, spread: 80, spectral: 85 }, glare: { on: true, intensity: 135, aperture: 'diatom', size: 32, threshold: 48, life: 85, sources: 8 }, halation: { on: true, intensity: 85 }, grain: { on: true, amount: 18 } },
        'Living echo': { echo: { on: true, mix: 125, threshold: 45 }, glow: { on: true, intensity: 95, threshold: 38 }, grain: { on: true, amount: 24 } },
        'Time tissue': { time: { on: true, depth: 20, drive: 'radial' }, refract: { on: true, strength: 85, drive: 'none' }, glow: { on: true, intensity: 85, threshold: 40 }, grain: { on: true, amount: 22 } },
        'Glory': { glare: { on: true, aperture: 'radiolarian', intensity: 140, size: 34, threshold: 45, sources: 8, life: 90, colour: 85 }, glow: { on: true, intensity: 100, threshold: 38, spectral: 90 }, refract: { on: true, strength: 65, drive: 'none' }, grain: { on: true, amount: 20 } },
        'Print stock': { halation: { on: true, intensity: 130, threshold: 35 }, grain: { on: true, amount: 42, size: 120 }, glow: { on: true, intensity: 75, threshold: 45 }, finish: { knee: 72 } },
        'Torus circulation': { field: { on: true, intensity: 120 }, emanate: { on: true, mix: 125, threshold: 38 }, glow: { on: true, intensity: 110, threshold: 35 }, grade: { on: true, amount: 75 }, grain: { on: true, amount: 14 } },
        'Bubble film': { holo: { on: true, kind: 'film', mix: 80, sheen: 145, thickness: 460 }, glow: { on: true, intensity: 105, threshold: 38, spectral: 85 }, grain: { on: true, amount: 14 } },
        'Holo foil': { holo: { on: true, kind: 'foil', mix: 85, sheen: 165, scale: 45 }, glow: { on: true, intensity: 95, threshold: 40 }, grade: { on: true, amount: 55 } },
        'Hologram': { holo: { on: true, kind: 'projection', mix: 100, sheen: 150, scale: 20 }, glow: { on: true, intensity: 140, threshold: 30, spread: 90 } },
        'Cyberdither': { dither: { on: true, palette: 'torus', pattern: 'bayer', cell: 4, contrast: 35, spread: 135 }, glow: { on: true, intensity: 85, threshold: 40 } },
        'VHS memory': { vhs: { on: true, tape: 'lp' }, halation: { on: true, intensity: 75, threshold: 40 } },
        'Phosphor monitor': { crt: { on: true, lines: 360, curve: 30 }, vhs: { on: true, mix: 65, tracking: 0, head: 20 }, glow: { on: true, intensity: 85, threshold: 40 } },
        'Meltdown': { meltdown: { on: true, hold: 72, smear: 140, blocks: 16, residual: 25, feedback: 40 }, glow: { on: true, intensity: 95, threshold: 40 }, grain: { on: true, amount: 16 } },
        'Cybernetics': { cybernetics: { on: true, intensity: 125, palette: 'biolume', autopoiesis: 70, heterarchy: 110, biosensor: 65, matrix: 35, scale: 105, speed: 85, chroma: 75, threshold: 26, edgeLock: 45, bgDarken: 30 }, glow: { on: true, intensity: 110, threshold: 35 } },
        'Decimal labyrinth': { numogram: { on: true }, glow: { on: true, intensity: 115, threshold: 32 } },
        'Clean': {}
    };

    // ---------- presets inside each effect (Effect Controls › Preset) ----------
    const FX_PRESETS = {
        time: [['Slow subject', { drive: 'radial', depth: 24, amount: 100 }], ['Light lingers', { drive: 'light', depth: 16, amount: 100 }], ['Falling time', { drive: 'vertical', depth: 30, amount: 100 }], ['Motion trails', { drive: 'motion', depth: 10, amount: 100 }]],
        echo: [['Spore trails', { length: 24, carry: 100, swirl: 35, hue: 25, diffuse: 110, threshold: 45, mix: 125 }], ['Smoke memory', { length: 48, carry: 100, swirl: 80, hue: 15, diffuse: 200, threshold: 35, mix: 115 }],
            ['Warm comet', { length: 20, carry: 120, swirl: 20, hue: -40, diffuse: 90, threshold: 52, mix: 150 }], ['Ghost stream', { length: 96, carry: 150, swirl: 45, hue: 35, diffuse: 150, threshold: 40, mix: 95 }]],
        emanate: [['Aura breath', { style: 'aura', shells: 7, step: 2, grow: 40, soft: 40, hue: 12, decay: 25, threshold: 38, mix: 125 }], ['Outline ripples', { style: 'contours', shells: 8, step: 3, grow: 50, hue: 18, decay: 22, threshold: 32, mix: 150 }],
            ['Slow halo', { style: 'aura', shells: 5, step: 6, grow: 25, soft: 70, hue: 8, decay: 40, threshold: 35, mix: 110 }]],
        refract: [['Cell wall', { strength: 85, dispersion: 100, scale: 20, drive: 'none' }], ['Prism edges', { strength: 115, dispersion: 165, scale: 8, drive: 'none' }], ['Watery', { strength: 145, dispersion: 75, scale: 35, drive: 'none' }]],
        field: [['Quiet circulation', { intensity: 80, speed: 25, rings: 0, lines: 12, twist: 30 }], ['Visible streamlines', { intensity: 125, speed: 35, rings: 75, lines: 14, twist: 35 }], ['Dense flow', { intensity: 160, speed: 55, rings: 30, lines: 30, twist: 65 }]],
        dof: [['Gentle', { size: 25 }], ['Shallow', { size: 60 }], ['Diatom bokeh', { aperture: 'diatom', size: 55 }], ['Radiolarian bokeh', { aperture: 'radiolarian', size: 55 }]],
        glow: [['Soft bloom', { intensity: 80, threshold: 42, spread: 60, spectral: 55 }], ['Oracle light', { intensity: 125, threshold: 35, spread: 80, spectral: 85 }], ['Wide haze', { intensity: 100, threshold: 22, spread: 120, spectral: 50 }], ['Spectral', { intensity: 135, threshold: 36, spread: 75, spectral: 150 }], ['Torus Biolume', { intensity: 185, threshold: 28, spread: 100, spectral: 120 }]],
        glare: [['Octopus tentacles', { aperture: 'mycelium', intensity: 165, size: 42, colour: 95, threshold: 42, sources: 10, life: 100 }], ['Diatom grating', { aperture: 'diatom', intensity: 135, size: 32, colour: 80, threshold: 48, sources: 8, life: 85 }],
            ['Radiolarian glory', { aperture: 'radiolarian', intensity: 140, size: 34, threshold: 45, sources: 8, colour: 85, life: 85 }], ['Hyphae burst', { aperture: 'mycelium', intensity: 145, size: 38, colour: 75, threshold: 46, sources: 9, life: 90 }], ['Iris star', { aperture: 'iris', intensity: 120, size: 26, colour: 50, threshold: 52, sources: 8, life: 60 }]],
        halation: [['Subtle', { intensity: 60, threshold: 45, size: 35 }], ['Print', { intensity: 95, threshold: 38, size: 50 }], ['Red bloom', { intensity: 180, threshold: 28, size: 75 }]],
        grain: [['Fine 35mm', { amount: 18, size: 85, colour: 'colour' }], ['Pushed 16mm', { amount: 42, size: 160, colour: 'colour' }], ['Mono 8mm', { amount: 58, size: 250, colour: 'mono' }]],
        grade: [['Gentle', { amount: 45, keepColour: 55, keepGreen: 85, exposure: 0 }], ['Torus classic', { amount: 75, keepColour: 30, keepGreen: 85, exposure: 0 }], ['Deep navy', { amount: 95, keepColour: 18, keepGreen: 75, exposure: -12 }], ['Biolume Night', { amount: 90, keepColour: 25, keepGreen: 95, exposure: -8 }]],
        holo: [['Soap bubble', { kind: 'film', mix: 75, sheen: 135, thickness: 460, variation: 75, relief: 75, sweep: 45, scale: 35 }], ['Oil slick', { kind: 'film', mix: 95, sheen: 110, thickness: 800, variation: 110, relief: 60, sweep: 30, scale: 50 }],
            ['Nacre', { kind: 'film', mix: 65, sheen: 165, thickness: 320, variation: 55, relief: 95, sweep: 35, scale: 60 }], ['Living Chitin', { kind: 'film', mix: 90, sheen: 195, thickness: 560, variation: 100, relief: 105, sweep: 60, scale: 45 }], ['Holographic sticker', { kind: 'foil', mix: 85, sheen: 165, thickness: 420, variation: 75, relief: 75, sweep: 45, scale: 45 }],
            ['Fine glitter', { kind: 'foil', mix: 80, sheen: 210, thickness: 420, variation: 65, relief: 90, sweep: 60, scale: 10 }], ['Projection', { kind: 'projection', mix: 100, sheen: 150, variation: 75, relief: 75, sweep: 45, scale: 20 }]],
        dither: [['Torus print', { pattern: 'bayer', palette: 'torus', cell: 4, contrast: 35, spread: 135, glitch: 0 }], ['1-bit ink', { pattern: 'blue', palette: 'ink', cell: 3, contrast: 45, spread: 130, glitch: 0 }],
            ['Biolume Abyss', { pattern: 'blue', palette: 'torus', cell: 3, contrast: 45, spread: 150, glitch: 10 }], ['Cyber magenta', { pattern: 'bayer', palette: 'cyber', cell: 4, contrast: 40, spread: 145, glitch: 25 }], ['Phosphor terminal', { pattern: 'halftone', palette: 'phosphor', cell: 5, contrast: 35, spread: 130, glitch: 0 }],
            ['Eight colours', { pattern: 'bayer', palette: 'source', levels: 2, cell: 3, contrast: 25, spread: 130, glitch: 0 }]],
        vhs: [['Clean SP', { tape: 'sp', bleed: 35, sharpen: 35, rainbow: 20, noise: 10, wave: 15, tracking: 0, head: 30, dropouts: 5, saturation: 100 }],
            ['Worn LP', { tape: 'lp', bleed: 55, sharpen: 45, rainbow: 30, noise: 40, wave: 35, tracking: 25, head: 50, dropouts: 30, saturation: 95 }],
            ['Dying tape', { tape: 'ep', bleed: 80, sharpen: 55, rainbow: 40, noise: 70, wave: 70, tracking: 70, head: 80, dropouts: 70, saturation: 60 }],
            ['Broadcast composite', { tape: 'sp', bleed: 30, sharpen: 60, rainbow: 80, noise: 15, wave: 5, tracking: 0, head: 0, dropouts: 0, saturation: 110 }]],
        crt: [['Trinitron monitor', { mask: 'grille', lines: 480, scan: 70, beam: 50, maskAmt: 55, curve: 10, glow: 30, persist: 20, vignette: 25 }],
            ['Arcade cabinet', { mask: 'slot', lines: 240, scan: 90, beam: 70, maskAmt: 65, curve: 35, glow: 45, persist: 25, vignette: 35 }],
            ['Old television', { mask: 'shadow', lines: 360, scan: 60, beam: 40, maskAmt: 50, curve: 50, glow: 35, persist: 40, vignette: 60 }],
            ['Phosphor ghost', { mask: 'grille', lines: 480, scan: 65, beam: 50, maskAmt: 45, curve: 20, glow: 60, persist: 80, vignette: 30 }]],
        meltdown: [['Slow melt', { trigger: 'interval', hold: 96, smear: 100, blocks: 8, residual: 50, feedback: 10 }], ['Full mosh', { trigger: 'interval', hold: 240, smear: 150, blocks: 16, residual: 15, feedback: 40 }],
            ['Cut transition', { trigger: 'cuts', hold: 48, smear: 120, blocks: 16, residual: 25, feedback: 20 }], ['Pixel bleed', { trigger: 'interval', hold: 60, smear: 200, blocks: 0, residual: 60, feedback: 25 }]],
        cybernetics: [
            ['Autopoiesis', { palette: 'biolume', intensity: 125, autopoiesis: 160, heterarchy: 0, biosensor: 20, matrix: 0, scale: 110, speed: 85, chroma: 120, threshold: 25, edgeLock: 35, bgDarken: 18 }],
            ['Heterarchy', { palette: 'biolume', intensity: 125, autopoiesis: 15, heterarchy: 175, biosensor: 20, matrix: 0, scale: 100, speed: 85, chroma: 45, threshold: 28, edgeLock: 45, bgDarken: 35 }],
            ['Bio-Sensor', { palette: 'abyss', intensity: 125, autopoiesis: 0, heterarchy: 20, biosensor: 175, matrix: 0, scale: 110, speed: 65, chroma: 35, threshold: 24, edgeLock: 35, bgDarken: 40 }],
            ['Signal Matrix', { palette: 'biolume', intensity: 125, autopoiesis: 0, heterarchy: 0, biosensor: 15, matrix: 180, scale: 110, speed: 90, chroma: 35, threshold: 22, edgeLock: 20, bgDarken: 55 }]
        ],
        numogram: [['Syzygy field', { colour: 'syzygy', cell: 22, speed: 40, glow: 110, ground: 35, mix: 85 }], ['Fine labyrinth', { colour: 'syzygy', cell: 10, speed: 40, glow: 85, ground: 60, mix: 75 }],
            ['Glyph portrait', { colour: 'image', cell: 16, speed: 30, glow: 140, ground: 20, mix: 90 }], ['Time-Circuit pulse', { colour: 'syzygy', cell: 24, speed: 90, glow: 160, ground: 30, mix: 85 }]]
    };
    // ---------- layered presets: clip effects plus adjustment layers masked to the subject or the world ----------
    // Layers use the tracked subject (or Blender group A); without one they fall back to a soft ellipse in the centre.
    const LAYERED = {
        'Substrate shift': { detail: 'The world turns cybernetic, dithered into Torus colours, while the subject keeps a living, iridescent membrane.',
            clip: { grade: { on: true, amount: 65 }, glow: { on: true, intensity: 100, threshold: 38 }, grain: { on: true, amount: 16 } },
            layers: [{ name: 'Cyber world', mask: 'outA', fx: { dither: { on: true, palette: 'torus', pattern: 'bayer', cell: 4, mix: 90, contrast: 35, spread: 135 } } },
                { name: 'Living membrane', mask: 'inA', fx: { holo: { on: true, kind: 'film', mix: 75, sheen: 155 } } }] },
        'Meltdown halo': { detail: 'The world melts on its own motion while the subject stays whole and lit.',
            clip: { glow: { on: true, intensity: 105, threshold: 38 }, halation: { on: true, intensity: 85, threshold: 38 }, grain: { on: true, amount: 16 } },
            layers: [{ name: 'Melting world', mask: 'outA', fx: { meltdown: { on: true, hold: 96, smear: 150, blocks: 16, residual: 25, feedback: 35 }, echo: { on: true, mix: 105, threshold: 45 } } }] },
        'Signal ghost': { detail: 'A worn tape world with the subject projected over it as a hologram of light.',
            clip: { vhs: { on: true, tape: 'lp', tracking: 10 }, glow: { on: true, intensity: 90, threshold: 40 } },
            layers: [{ name: 'Hologram', mask: 'inA', blend: 'screen', opacity: 80, fx: { holo: { on: true, kind: 'projection', mix: 100, sheen: 150, scale: 20 }, glow: { on: true, intensity: 120, threshold: 30 } } }] },
        'Decimal cathedral': { detail: 'Numerals of the decimal labyrinth glow over a navy world; the subject stays clear of them.',
            clip: { grade: { on: true, amount: 75 }, glow: { on: true, intensity: 110, threshold: 35 } },
            layers: [{ name: 'Numerals', mask: 'outA', blend: 'screen', opacity: 65, fx: { numogram: { on: true, cell: 18, ground: 0, mix: 100, glow: 120 } } }] },
        'Phosphor organism': { detail: 'A holographic-foil subject seen on a Trinitron tube.',
            clip: { glow: { on: true, intensity: 95, threshold: 40 } },
            layers: [{ name: 'Foil subject', mask: 'inA', fx: { holo: { on: true, kind: 'foil', mix: 85, sheen: 165, scale: 45 } } },
                { name: 'Tube', mask: 'none', fx: { crt: { on: true, mask: 'grille', lines: 480, curve: 15, glow: 45 } } }] },
        'Membrane circulation': { detail: 'The Torus field circulates round the subject, its membrane iridescent, the whole printed on film.',
            clip: { field: { on: true, follow: 'A', intensity: 120 }, emanate: { on: true, mix: 115, threshold: 38 }, glow: { on: true, intensity: 110, threshold: 36 }, grade: { on: true, amount: 65 } },
            layers: [{ name: 'Membrane', mask: 'inA', fx: { holo: { on: true, kind: 'film', mix: 75, sheen: 165 } } },
                { name: 'Film', mask: 'none', fx: { halation: { on: true, intensity: 95, threshold: 38 }, grain: { on: true, amount: 20 } } }] },
        'Cyber dream': { detail: 'Holographic glitter and soft bloom, half-remembered through a dying tape.',
            clip: { holo: { on: true, kind: 'foil', mix: 75, sheen: 150, scale: 20 }, glow: { on: true, intensity: 105, threshold: 35 } },
            layers: [{ name: 'Signal', mask: 'none', blend: 'screen', opacity: 55, fx: { vhs: { on: true, tape: 'ep', noise: 50, tracking: 35 } } }] }
    };
    // Interface units to engine units.
    function engineFx(fx, t, ctx = {}) {
        const hasDepth = () => !!ctx.depth, depthRange = () => ctx.depth;
        const d = e => ({ drive: e.drive, amount: e.driveAmount / 100, where: e.where || 'all' });
        const o = {};
        if (fx.time.on) o.time = { on: true, depth: fx.time.depth, drive: fx.time.drive, driveAmount: fx.time.driveAmount / 100, strength: fx.time.amount / 100, where: fx.time.where || 'all', centre: [(fx.time.x ?? 50) / 100, 1 - (fx.time.y ?? 50) / 100] };
        if (fx.echo.on) { const e = fx.echo; o.echo = { on: true, length: e.length, carry: e.carry / 100, swirl: e.swirl / 33, hue: e.hue / 20, diffuse: e.diffuse / 100, threshold: 0.08 + 0.92 * e.threshold / 100, mix: e.mix / 100, ...d(e) }; }
        if (fx.refract.on) { const e = fx.refract; o.refract = { on: true, strength: e.strength / 22, dispersion: e.dispersion / 100 * 1.8, scale: e.scale / 10, ...d(e) }; }
        if (fx.dof.on && hasDepth()) { const e = fx.dof, [n0, n1] = depthRange(); o.dof = { on: true, aperture: e.aperture, size: 40 * e.size / 100, focusDistance: n0 + (n1 - n0) * e.focus / 100 }; }
        if (fx.glow.on) { const e = fx.glow; o.glow = { on: true, intensity: (e.intensity / 100) * 2.6, threshold: e.threshold / 100, knee: 0.35 * Math.max(0.08, e.threshold / 100), spread: e.spread / 100, spectral: e.spectral / 100, ...d(e) }; }
        if (fx.glare.on) { const e = fx.glare, s = e.intensity / 100; o.glare = { on: true, intensity: 3.6 * s * (0.55 + 0.65 * s), threshold: e.threshold / 100, size: e.size / 100, life: (e.life ?? 85) / 100, t: t || 0, angle: ((e.angle + e.spin * t) % 360 + 360) % 360, aperture: e.aperture, sources: e.sources, colour: e.colour / 100, ...d(e) }; }
        if (fx.emanate.on) { const e = fx.emanate; o.emanate = { on: true, style: e.style, soft: 0.003 + 0.03 * (e.soft ?? 40) / 100, centre: [e.x / 100, 1 - e.y / 100], shells: Math.round(e.shells), step: e.step, grow: e.grow / 100 * 0.12, radius: e.radius / 200, inner: e.body / 200, threshold: e.style === 'contours' ? 0.02 + 0.25 * e.threshold / 100 : 0.05 + 0.95 * e.threshold / 100, hue: e.hue * Math.PI / 180, decay: e.decay / 100, mix: e.mix / 100, ...d(e) }; }
        if (fx.field.on) o.field = { on: true, intensity: fx.field.intensity / 100 };
        if (fx.grade.on) { const e = fx.grade; o.grade = { on: true, amount: e.amount / 100, keepColour: e.keepColour / 100, keepGreen: e.keepGreen / 100, exposure: (e.exposure ?? 0) / 10, where: e.where || 'all' }; }
        if (fx.halation.on) { const e = fx.halation; o.halation = { on: true, intensity: (e.intensity / 100) * 1.8, threshold: e.threshold / 100, size: e.size / 100, range: e.range / 100 }; }
        if (fx.lut?.on) { const e = fx.lut, L = ctx.luts?.get(e.lutId); if (L) o.lut = { on: true, amount: e.amount / 100, data: L.data, size: L.size, min: L.min, max: L.max, key: e.lutId, where: e.where || 'all' }; }
        if (fx.grain.on) { const e = fx.grain; o.grain = { on: true, amount: e.amount / 100, size: e.size / 100, colour: e.colour === 'colour' ? 1 : 0 }; }
        if (fx.holo?.on) { const e = fx.holo; o.holo = { on: true, kind: e.kind, mix: e.mix / 100, sheen: e.sheen / 100, thickness: e.thickness, variation: e.variation / 100, relief: e.relief / 100, sweep: e.sweep / 100, scale: e.scale / 100, fromDepth: hasDepth(), ...d(e) }; }
        if (fx.meltdown?.on) { const e = fx.meltdown; o.meltdown = { on: true, trigger: e.trigger, mix: e.mix / 100, hold: Math.round(e.hold), smear: e.smear / 100, block: e.blocks, residual: e.residual / 100, feedback: e.feedback / 100, ...d(e) }; }
        if (fx.cybernetics?.on) { const e = fx.cybernetics; o.cybernetics = { on: true, palette: e.palette || 'biolume', intensity: (e.intensity ?? 125) / 100, autopoiesis: (e.autopoiesis ?? 160) / 100, heterarchy: (e.heterarchy ?? 0) / 100, biosensor: (e.biosensor ?? 20) / 100, matrix: (e.matrix ?? 0) / 100, scale: (e.scale ?? 110) / 100, speed: (e.speed ?? 85) / 100, chroma: (e.chroma ?? 120) / 100, threshold: (e.threshold ?? 25) / 100, edgeLock: (e.edgeLock ?? 35) / 100, bgDarken: (e.bgDarken ?? 18) / 100, mix: (e.mix ?? 100) / 100, ...d(e) }; }
        if (fx.numogram?.on) { const e = fx.numogram; o.numogram = { on: true, colour: e.colour, mix: e.mix / 100, cell: e.cell, speed: e.speed / 100, glow: e.glow / 100, ground: e.ground / 100, ...d(e) }; }
        if (fx.dither?.on) { const e = fx.dither; o.dither = { on: true, pattern: e.pattern, palette: e.palette, stick: e.stick !== 'off', mix: e.mix / 100, cell: e.cell, levels: e.levels, contrast: e.contrast / 100, spread: e.spread / 100, glitch: e.glitch / 100, ...d(e) }; }
        if (fx.vhs?.on) {
            const e = fx.vhs, tape = { sp: [1.0, 1.0], lp: [1.5, 1.25], ep: [2.1, 1.5] }[e.tape] || [1, 1];
            o.vhs = { on: true, mix: e.mix / 100, lumaPx: 0.9 * tape[0], chromaPx: (1.5 + 5 * e.bleed / 100) * tape[1], delay: 1 + 5 * e.bleed / 100, sharpen: e.sharpen / 100, rainbow: e.rainbow / 100, noise: (e.noise / 100) * tape[1],
                wave: e.wave / 100, tracking: e.tracking / 100, head: e.head / 100, dropouts: e.dropouts / 100, saturation: e.saturation / 100, ...d(e) };
        }
        if (fx.crt?.on) { const e = fx.crt; o.crt = { on: true, mask: e.mask, lines: e.lines, scan: e.scan / 100, beam: e.beam / 100, maskAmt: e.maskAmt / 100, curve: e.curve / 100, glow: e.glow / 100, persist: 0.95 * e.persist / 100, vignette: e.vignette / 100 }; }
        o.finish = { exposure: fx.finish.exposure / 10, knee: fx.finish.knee / 100 };
        return o;
    }
    const BLENDS = { normal: 'source-over', darken: 'darken', multiply: 'multiply', colorburn: 'color-burn', lighten: 'lighten', screen: 'screen', colordodge: 'color-dodge', add: 'lighter',
        overlay: 'overlay', softlight: 'soft-light', hardlight: 'hard-light', difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity' };
    const BLEND_NAMES = [['normal', 'Normal'], ['darken', 'Darken'], ['multiply', 'Multiply'], ['colorburn', 'Color Burn'], ['lighten', 'Lighten'], ['screen', 'Screen'], ['colordodge', 'Color Dodge'], ['add', 'Linear Dodge (Add)'],
        ['overlay', 'Overlay'], ['softlight', 'Soft Light'], ['hardlight', 'Hard Light'], ['difference', 'Difference'], ['exclusion', 'Exclusion'], ['hue', 'Hue'], ['saturation', 'Saturation'], ['color', 'Color'], ['luminosity', 'Luminosity']];
    return { DRIVES, GROUPS, pct, CHOICE_LABELS, EFFECTS, defaults, STARTS, FX_PRESETS, LAYERED, engineFx, BLENDS, BLEND_NAMES };
})();
