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
            params: [['length', 'Length', 2, 96, 18, v => v + ' frames'], ['carry', 'Anchored to the scene', -100, 200, 100, pct], ['swirl', 'Curl', 0, 100, 30, pct],
                ['hue', 'Tails turn', -60, 60, 20, v => v === 0 ? 'Neutral' : (v > 0 ? 'Cool ' : 'Warm ') + Math.abs(v) + '%'], ['diffuse', 'Diffusion', 0, 300, 100, pct],
                ['threshold', 'Emits from', 0, 100, 78, v => v < 60 ? 'Bright tones ' + v + '%' : 'Highlights ' + v + '%'], ['mix', 'Echo strength', 0, 150, 80, pct]] },
        { id: 'emanate', stage: 'Time', name: 'Emanations', drive: 'none', place: true,
            choices: { style: [['aura', 'Aura of light'], ['contours', 'Outlines']] }, defaults: { style: 'aura' },
            detail: 'The subject sheds its own past outlines: contours from earlier frames ripple outward as a halo around the body, turning hue as they age. Place the centre on the organism, set Body to its size, and key both to follow.',
            params: [['x', 'Centre across', 0, 100, 50, pct], ['y', 'Centre down', 0, 100, 50, pct], ['body', 'Body', 5, 120, 40, v => v + '% of height'], ['radius', 'Reach', 10, 200, 90, v => v + '% of height'],
                ['shells', 'Shells', 1, 12, 6, v => v], ['step', 'Frames between shells', 1, 12, 2, v => v], ['grow', 'Expansion', 0, 100, 35, pct],
                ['threshold', 'From', 0, 100, 60, v => v + '% (light or edges)'], ['soft', 'Softness', 0, 100, 40, pct], ['hue', 'Hue turn', -30, 30, 10, v => v + '° per shell'], ['decay', 'Fade', 0, 100, 30, pct], ['mix', 'Strength', 0, 200, 80, pct]] },
        { id: 'refract', stage: 'Matter', name: 'Membrane refraction', drive: 'edges',
            detail: 'Light bends where it crosses membranes and edges, each wavelength by a different amount, so boundaries open into thin spectra, like light through a cell wall.',
            params: [['strength', 'Bend', 0, 100, 35, pct], ['dispersion', 'Dispersion', 0, 100, 60, pct], ['scale', 'Membrane scale', 0, 40, 20, v => (v / 10).toFixed(1)]] },
        { id: 'field', stage: 'Torus', name: 'Torus field', noDrive: true, place: true,
            choices: { follow: [['keys', 'Keyed centre'], ['A', 'Follows the subject (group A)']] }, defaults: { follow: 'keys' },
            detail: 'Spores streaming a toroidal loop around the subject: rising through its axis and out of the top in cyan-white, arcing out, falling down the sides in gold and back in at the base. Spores behind the body are hidden. Key centre, size and body to follow the organism, or, with Blender passes, let it follow group A: the field centres on the organism every frame, Size is relative to it (100% = its own radius), and the organism\u2019s exact silhouette hides what passes behind it.',
            params: [['x', 'Centre across', 0, 100, 50, pct], ['y', 'Centre down', 0, 100, 50, pct], ['size', 'Size', 5, 150, 45, v => v + '% of height'], ['body', 'Body (hides spores behind it)', 0, 150, 40, v => v + '% of height'],
                ['thickness', 'Tube', 10, 95, 70, pct], ['tilt', 'View from above', 0, 80, 16, v => v + '°'], ['lines', 'Streams', 2, 40, 12, v => v + ' per shell'], ['twist', 'Twist', -100, 100, 30, pct],
                ['speed', 'Flow speed', 0, 100, 30, pct], ['rings', 'Streamlines', 0, 100, 0, pct], ['intensity', 'Strength', 0, 200, 70, pct]] },
        { id: 'dof', stage: 'Lens', name: 'Depth of field', noDrive: true, needs: 'depth',
            choices: { aperture: [['diatom', 'Diatom valve'], ['radiolarian', 'Radiolarian'], ['mycelium', 'Hyphae'], ['iris', 'Seven-blade iris']] }, defaults: { aperture: 'iris' },
            detail: 'Defocus from the Z pass, seen through an organic aperture: out-of-focus lights take its shape, so a diatom valve turns them into lattices of pore-light. Click Pick focus, then click the frame. Key Focus to pull focus.',
            params: [['focus', 'Focus', 0, 100, 30, v => v + '% into the scene'], ['size', 'Blur', 0, 100, 35, pct]] },
        { id: 'glow', stage: 'Lens', name: 'Optical glow', drive: 'none',
            detail: 'Light spreads with the inverse-square falloff of a real lens, so brighter sources reach further. With Spectral up, red spreads furthest and blue stays close.',
            params: [['intensity', 'Strength', 0, 200, 45, pct], ['threshold', 'Starts at', 0, 150, 70, pct], ['spread', 'Reach', 0, 100, 55, pct], ['spectral', 'Spectral', 0, 100, 50, pct]] },
        { id: 'glare', stage: 'Lens', name: 'Diffraction glare', drive: 'none',
            choices: { aperture: [['diatom', 'Diatom valve'], ['radiolarian', 'Radiolarian'], ['mycelium', 'Hyphae'], ['iris', 'Seven-blade iris']] }, defaults: { aperture: 'diatom' },
            detail: 'The brightest sources are seen through an organic aperture. The glare is its true diffraction pattern in nine wavelengths: a diatom valve throws rainbow grating orders, a radiolarian a glory ring, hyphae a fibrous burst.',
            params: [['intensity', 'Strength', 0, 100, 40, pct], ['threshold', 'Only above', 50, 300, 120, pct], ['sources', 'Lights that glare', 1, 40, 3, v => 'Brightest ' + v], ['colour', 'Colour', 0, 100, 45, pct], ['size', 'Size', 5, 50, 18, pct], ['angle', 'Angle', 0, 180, 0, v => v + '°'], ['spin', 'Turn', -30, 30, 0, v => v + '° per second']] },
        { id: 'halation', stage: 'Film', name: 'Halation', drive: 'none',
            detail: 'Light passes through the film base and reflects back into the red layer, leaving a warm rim where bright areas meet darker ground.',
            params: [['intensity', 'Strength', 0, 200, 50, pct], ['threshold', 'Starts at', 0, 150, 55, pct], ['size', 'Size', 0, 100, 35, pct], ['range', 'Over tones up to', 10, 100, 60, pct]] },
        { id: 'grain', stage: 'Film', name: 'Film grain', noDrive: true,
            choices: { colour: [['colour', 'Colour'], ['mono', 'Mono']] }, defaults: { colour: 'colour' },
            detail: 'Grain is modelled as random silver discs (a Boolean model), redrawn every frame as in real film, with a grain size for each colour layer. It keeps its look at any export size.',
            params: [['amount', 'Amount', 0, 100, 12, pct], ['size', 'Grain size', 30, 300, 100, pct]] },
        { id: 'grade', stage: 'Film', name: 'Torus grade', noDrive: true, where: true,
            detail: 'Torus’s palette: shadows fall to navy, lights to cream, and living greens stay alive. Colour kept sets how much of the original hue survives. With Blender passes, grade only the world (All but group A) so the organism keeps its own colour, and sink the world with Exposure.',
            params: [['amount', 'Amount', 0, 100, 55, pct], ['keepColour', 'Colour kept', 0, 100, 35, pct], ['keepGreen', 'Greens kept', 0, 100, 80, pct],
                ['exposure', 'Exposure where graded', -30, 10, 0, v => (v > 0 ? '+' : '') + (v / 10).toFixed(1) + ' stops']] },
        { id: 'lut', stage: 'Film', name: 'Film look (LUT)', noDrive: true, where: true,
            detail: 'A colour look from a 3D LUT (.cube), the standard used by Premiere, Resolve and film emulations. Load your own, or use the film-print LUTs made with spektrafilm (spectral simulations of real negative and print stocks). Strength mixes it with the picture.',
            params: [['amount', 'Strength', 0, 100, 100, pct]] },
        { id: 'holo', stage: 'Holographic', name: 'Holographic', drive: 'none',
            choices: { kind: [['film', 'Thin film (bubble, oil, nacre)'], ['foil', 'Diffraction foil'], ['projection', 'Projected hologram']] }, defaults: { kind: 'film' },
            detail: 'Interference colour computed from the physics, per wavelength. Thin film: light reflects off both faces of a film a few hundred nanometres thick and the two reflections interfere (Airy summation over 24 wavelengths, the model behind Belcour & Barla 2017), so colour shifts with thickness and angle, as on a soap bubble or nacre. Diffraction foil: a mosaic of microscopic gratings throwing their spectral orders. Projected hologram: scanned, flickering light with bright edges. The picture’s relief (or estimated depth) tilts the surface and a slowly circling light sweeps the colour across it.',
            params: [['mix', 'Colour', 0, 100, 35, pct], ['sheen', 'Sheen', 0, 200, 60, pct], ['thickness', 'Film thickness', 100, 1200, 420, v => v + ' nm'], ['variation', 'Thickness variation', 0, 100, 50, pct],
                ['relief', 'Relief', 0, 100, 50, pct], ['sweep', 'Light sweep', 0, 100, 25, pct], ['scale', 'Pattern scale', 0, 100, 35, pct]] },
        { id: 'dither', stage: 'Digital', name: 'Cyberdither', drive: 'none',
            choices: { pattern: [['bayer', 'Ordered (Bayer)'], ['blue', 'Blue noise'], ['halftone', 'Halftone dots']], palette: [['torus', 'Torus'], ['ink', '1-bit ink'], ['cyber', 'Cyber'], ['phosphor', 'Phosphor green'], ['source', 'Source colour']], stick: [['on', 'Sticks to surfaces'], ['off', 'Fixed to the screen']] },
            defaults: { pattern: 'bayer', palette: 'torus', stick: 'on' },
            detail: 'The picture reduced to a few colours and rebuilt from dots. The dots ride the measured motion, so they stick to moving surfaces instead of swimming over them (after Rune Skovbo Johansen’s surface-stable dithering, here driven by optical flow). Patterns: ordered Bayer, blue noise (void-and-cluster) or halftone dots. Palettes: Torus navy-cyan-green-gold-cream, 1-bit ink, cyber magenta-cyan, phosphor green, or the source colours at a few levels. Glitch slips a few bands sideways each frame.',
            params: [['mix', 'Strength', 0, 100, 100, pct], ['cell', 'Dot size', 1, 16, 3, v => v + ' px at 1080'], ['levels', 'Levels (source colour)', 2, 16, 4, v => v], ['contrast', 'Contrast', -50, 100, 15, pct], ['spread', 'Dither spread', 0, 200, 100, pct], ['glitch', 'Glitch', 0, 100, 0, pct]] },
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
        'Oracle light': { glow: { on: true, intensity: 55, threshold: 65, spread: 60, spectral: 60 }, glare: { on: true, intensity: 40, aperture: 'diatom', size: 18, threshold: 120 }, halation: { on: true, intensity: 40 }, grain: { on: true, amount: 16 } },
        'Living echo': { echo: { on: true, mix: 65 }, glow: { on: true, intensity: 40 }, grain: { on: true, amount: 25 } },
        'Time tissue': { time: { on: true, depth: 20, drive: 'radial' }, refract: { on: true, strength: 22 }, glow: { on: true, intensity: 30 }, grain: { on: true, amount: 22 } },
        'Glory': { glare: { on: true, aperture: 'radiolarian', intensity: 40, size: 14, threshold: 110, sources: 2 }, glow: { on: true, intensity: 35, spectral: 70 }, refract: { on: true, strength: 14, drive: 'edges' }, grain: { on: true, amount: 20 } },
        'Print stock': { halation: { on: true, intensity: 70 }, grain: { on: true, amount: 42, size: 120 }, glow: { on: true, intensity: 22 }, finish: { knee: 72 } },
        'Torus circulation': { field: { on: true }, emanate: { on: true }, glow: { on: true, intensity: 45, threshold: 60 }, grade: { on: true }, grain: { on: true, amount: 12 } },
        'Bubble film': { holo: { on: true, kind: 'film', mix: 35, sheen: 70, thickness: 450 }, glow: { on: true, intensity: 40, spectral: 60 }, grain: { on: true, amount: 12 } },
        'Holo foil': { holo: { on: true, kind: 'foil', mix: 50, sheen: 90, scale: 45 }, glow: { on: true, intensity: 35 }, grade: { on: true, amount: 35 } },
        'Hologram': { holo: { on: true, kind: 'projection', mix: 90, sheen: 80, scale: 20 }, glow: { on: true, intensity: 70, threshold: 40, spread: 70 } },
        'Cyberdither': { dither: { on: true, palette: 'torus', pattern: 'bayer', cell: 3 }, glow: { on: true, intensity: 30 } },
        'VHS memory': { vhs: { on: true, tape: 'lp' }, halation: { on: true, intensity: 30 } },
        'Phosphor monitor': { crt: { on: true, lines: 360, curve: 30 }, vhs: { on: true, mix: 60, tracking: 0, head: 20 }, glow: { on: true, intensity: 30 } },
        'Meltdown': { meltdown: { on: true, hold: 72, smear: 130, blocks: 16, residual: 25, feedback: 35 }, glow: { on: true, intensity: 35 }, grain: { on: true, amount: 14 } },
        'Decimal labyrinth': { numogram: { on: true }, glow: { on: true, intensity: 50, threshold: 45 } },
        'Clean': {}
    };

    // ---------- presets inside each effect (Effect Controls › Preset) ----------
    const FX_PRESETS = {
        time: [['Slow subject', { drive: 'radial', depth: 24, amount: 100 }], ['Light lingers', { drive: 'light', depth: 16, amount: 100 }], ['Falling time', { drive: 'vertical', depth: 30, amount: 100 }], ['Motion trails', { drive: 'motion', depth: 10, amount: 100 }]],
        echo: [['Spore trails', { length: 24, carry: 100, swirl: 30, hue: 20, diffuse: 100, threshold: 78, mix: 80 }], ['Smoke memory', { length: 48, carry: 100, swirl: 80, hue: 10, diffuse: 200, threshold: 60, mix: 60 }],
            ['Warm comet', { length: 18, carry: 120, swirl: 15, hue: -40, diffuse: 80, threshold: 85, mix: 110 }], ['Ghost stream', { length: 96, carry: 150, swirl: 40, hue: 30, diffuse: 150, threshold: 70, mix: 40 }]],
        emanate: [['Aura breath', { style: 'aura', shells: 6, step: 2, grow: 35, soft: 40, hue: 10, decay: 30, mix: 80 }], ['Outline ripples', { style: 'contours', shells: 8, step: 3, grow: 50, hue: 15, decay: 25, mix: 100 }],
            ['Slow halo', { style: 'aura', shells: 4, step: 6, grow: 20, soft: 70, hue: 5, decay: 50, mix: 60 }]],
        refract: [['Cell wall', { strength: 35, dispersion: 60, scale: 20 }], ['Prism edges', { strength: 20, dispersion: 100, scale: 5 }], ['Watery', { strength: 60, dispersion: 30, scale: 35 }]],
        field: [['Quiet circulation', { intensity: 50, speed: 25, rings: 0, lines: 10, twist: 30 }], ['Visible streamlines', { intensity: 80, speed: 30, rings: 70, lines: 12, twist: 30 }], ['Dense flow', { intensity: 90, speed: 50, rings: 20, lines: 30, twist: 60 }]],
        dof: [['Gentle', { size: 25 }], ['Shallow', { size: 60 }], ['Diatom bokeh', { aperture: 'diatom', size: 55 }], ['Radiolarian bokeh', { aperture: 'radiolarian', size: 55 }]],
        glow: [['Soft bloom', { intensity: 35, threshold: 75, spread: 50, spectral: 40 }], ['Oracle light', { intensity: 55, threshold: 65, spread: 60, spectral: 60 }], ['Wide haze', { intensity: 30, threshold: 40, spread: 90, spectral: 30 }], ['Spectral', { intensity: 45, threshold: 70, spread: 55, spectral: 100 }]],
        glare: [['Diatom grating', { aperture: 'diatom', intensity: 40, size: 18, colour: 45, threshold: 120, sources: 3 }], ['Radiolarian glory', { aperture: 'radiolarian', intensity: 40, size: 14, threshold: 110, sources: 2, colour: 45 }],
            ['Hyphae burst', { aperture: 'mycelium', intensity: 35, size: 24, colour: 35, threshold: 120, sources: 3 }], ['Iris star', { aperture: 'iris', intensity: 30, size: 12, colour: 20, threshold: 130, sources: 4 }]],
        halation: [['Subtle', { intensity: 25, threshold: 60, size: 30 }], ['Print', { intensity: 50, threshold: 55, size: 35 }], ['Red bloom', { intensity: 110, threshold: 45, size: 45 }]],
        grain: [['Fine 35mm', { amount: 12, size: 80, colour: 'colour' }], ['Pushed 16mm', { amount: 40, size: 160, colour: 'colour' }], ['Mono 8mm', { amount: 55, size: 250, colour: 'mono' }]],
        grade: [['Gentle', { amount: 30, keepColour: 60, keepGreen: 80, exposure: 0 }], ['Torus classic', { amount: 55, keepColour: 35, keepGreen: 80, exposure: 0 }], ['Deep navy', { amount: 80, keepColour: 20, keepGreen: 70, exposure: -12 }]],
        holo: [['Soap bubble', { kind: 'film', mix: 35, sheen: 70, thickness: 450, variation: 50, relief: 50, sweep: 25, scale: 35 }], ['Oil slick', { kind: 'film', mix: 50, sheen: 40, thickness: 800, variation: 80, relief: 30, sweep: 15, scale: 50 }],
            ['Nacre', { kind: 'film', mix: 25, sheen: 90, thickness: 300, variation: 30, relief: 70, sweep: 20, scale: 60 }], ['Holographic sticker', { kind: 'foil', mix: 50, sheen: 90, thickness: 420, variation: 50, relief: 50, sweep: 30, scale: 45 }],
            ['Fine glitter', { kind: 'foil', mix: 40, sheen: 120, thickness: 420, variation: 40, relief: 60, sweep: 40, scale: 10 }], ['Projection', { kind: 'projection', mix: 90, sheen: 80, variation: 50, relief: 50, sweep: 25, scale: 20 }]],
        dither: [['Torus print', { pattern: 'bayer', palette: 'torus', cell: 3, contrast: 15, spread: 100, glitch: 0 }], ['1-bit ink', { pattern: 'blue', palette: 'ink', cell: 2, contrast: 25, spread: 100, glitch: 0 }],
            ['Cyber magenta', { pattern: 'bayer', palette: 'cyber', cell: 3, contrast: 20, spread: 110, glitch: 15 }], ['Phosphor terminal', { pattern: 'halftone', palette: 'phosphor', cell: 4, contrast: 20, spread: 100, glitch: 0 }],
            ['Eight colours', { pattern: 'bayer', palette: 'source', levels: 2, cell: 2, contrast: 10, spread: 100, glitch: 0 }]],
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
        numogram: [['Syzygy field', { colour: 'syzygy', cell: 22, speed: 40, glow: 80, ground: 35, mix: 85 }], ['Fine labyrinth', { colour: 'syzygy', cell: 10, speed: 40, glow: 60, ground: 60, mix: 70 }],
            ['Glyph portrait', { colour: 'image', cell: 16, speed: 30, glow: 120, ground: 20, mix: 90 }], ['Time-Circuit pulse', { colour: 'syzygy', cell: 24, speed: 90, glow: 140, ground: 30, mix: 85 }]]
    };
    // ---------- layered presets: clip effects plus adjustment layers masked to the subject or the world ----------
    // Layers use the tracked subject (or Blender group A); without one they fall back to a soft ellipse in the centre.
    const LAYERED = {
        'Substrate shift': { detail: 'The world turns cybernetic, dithered into Torus colours, while the subject keeps a living, iridescent membrane.',
            clip: { grade: { on: true, amount: 45 }, glow: { on: true, intensity: 40, threshold: 65 }, grain: { on: true, amount: 12 } },
            layers: [{ name: 'Cyber world', mask: 'outA', fx: { dither: { on: true, palette: 'torus', pattern: 'bayer', cell: 3, mix: 85 } } },
                { name: 'Living membrane', mask: 'inA', fx: { holo: { on: true, kind: 'film', mix: 30, sheen: 80 } } }] },
        'Meltdown halo': { detail: 'The world melts on its own motion while the subject stays whole and lit.',
            clip: { glow: { on: true, intensity: 45, threshold: 65 }, halation: { on: true, intensity: 40 }, grain: { on: true, amount: 14 } },
            layers: [{ name: 'Melting world', mask: 'outA', fx: { meltdown: { on: true, hold: 96, smear: 140, blocks: 16, residual: 25, feedback: 35 }, echo: { on: true, mix: 50 } } }] },
        'Signal ghost': { detail: 'A worn tape world with the subject projected over it as a hologram of light.',
            clip: { vhs: { on: true, tape: 'lp', tracking: 10 }, glow: { on: true, intensity: 35 } },
            layers: [{ name: 'Hologram', mask: 'inA', blend: 'screen', opacity: 75, fx: { holo: { on: true, kind: 'projection', mix: 90, sheen: 80, scale: 20 }, glow: { on: true, intensity: 60, threshold: 40 } } }] },
        'Decimal cathedral': { detail: 'Numerals of the decimal labyrinth glow over a navy world; the subject stays clear of them.',
            clip: { grade: { on: true, amount: 60 }, glow: { on: true, intensity: 50, threshold: 50 } },
            layers: [{ name: 'Numerals', mask: 'outA', blend: 'screen', opacity: 60, fx: { numogram: { on: true, cell: 18, ground: 0, mix: 100, glow: 90 } } }] },
        'Phosphor organism': { detail: 'A holographic-foil subject seen on a Trinitron tube.',
            clip: { glow: { on: true, intensity: 35 } },
            layers: [{ name: 'Foil subject', mask: 'inA', fx: { holo: { on: true, kind: 'foil', mix: 50, sheen: 90, scale: 45 } } },
                { name: 'Tube', mask: 'none', fx: { crt: { on: true, mask: 'grille', lines: 480, curve: 15, glow: 35 } } }] },
        'Membrane circulation': { detail: 'The Torus field circulates round the subject, its membrane iridescent, the whole printed on film.',
            clip: { field: { on: true, follow: 'A' }, emanate: { on: true, mix: 60 }, glow: { on: true, intensity: 45, threshold: 60 }, grade: { on: true, amount: 40 } },
            layers: [{ name: 'Membrane', mask: 'inA', fx: { holo: { on: true, kind: 'film', mix: 30, sheen: 90 } } },
                { name: 'Film', mask: 'none', fx: { halation: { on: true, intensity: 45 }, grain: { on: true, amount: 18 } } }] },
        'Cyber dream': { detail: 'Holographic glitter and soft bloom, half-remembered through a dying tape.',
            clip: { holo: { on: true, kind: 'foil', mix: 30, sheen: 70, scale: 20 }, glow: { on: true, intensity: 40, threshold: 55 } },
            layers: [{ name: 'Signal', mask: 'none', blend: 'screen', opacity: 55, fx: { vhs: { on: true, tape: 'ep', noise: 50, tracking: 35 } } }] }
    };
    // Interface units to engine units.
    function engineFx(fx, t, ctx = {}) {
        const hasDepth = () => !!ctx.depth, depthRange = () => ctx.depth;
        const d = e => ({ drive: e.drive, amount: e.driveAmount / 100, where: e.where || 'all' });
        const o = {};
        if (fx.time.on) o.time = { on: true, depth: fx.time.depth, drive: fx.time.drive, driveAmount: fx.time.driveAmount / 100, strength: fx.time.amount / 100, where: fx.time.where || 'all', centre: [(fx.time.x ?? 50) / 100, 1 - (fx.time.y ?? 50) / 100] };
        if (fx.echo.on) { const e = fx.echo; o.echo = { on: true, length: e.length, carry: e.carry / 100, swirl: e.swirl / 33, hue: e.hue / 20, diffuse: e.diffuse / 100, threshold: 0.2 + 1.3 * e.threshold / 100, mix: e.mix / 100, ...d(e) }; }
        if (fx.refract.on) { const e = fx.refract; o.refract = { on: true, strength: e.strength / 40, dispersion: e.dispersion / 100 * 1.5, scale: e.scale / 10, ...d(e) }; }
        if (fx.dof.on && hasDepth()) { const e = fx.dof, [n0, n1] = depthRange(); o.dof = { on: true, aperture: e.aperture, size: 40 * e.size / 100, focusDistance: n0 + (n1 - n0) * e.focus / 100 }; }
        if (fx.glow.on) { const e = fx.glow; o.glow = { on: true, intensity: e.intensity / 100, threshold: e.threshold / 100, knee: 0.3 * Math.max(0.05, e.threshold / 100), spread: e.spread / 100, spectral: e.spectral / 100, ...d(e) }; }
        if (fx.glare.on) { const e = fx.glare; o.glare = { on: true, intensity: 1.6 * (e.intensity / 100) ** 2, threshold: e.threshold / 100, size: e.size / 100, angle: ((e.angle + e.spin * t) % 360 + 360) % 360, aperture: e.aperture, sources: e.sources, colour: e.colour / 100, ...d(e) }; }
        if (fx.emanate.on) { const e = fx.emanate; o.emanate = { on: true, style: e.style, soft: 0.003 + 0.03 * (e.soft ?? 40) / 100, centre: [e.x / 100, 1 - e.y / 100], shells: Math.round(e.shells), step: e.step, grow: e.grow / 100 * 0.12, radius: e.radius / 200, inner: e.body / 200, threshold: e.style === 'contours' ? 0.02 + 0.3 * e.threshold / 100 : 0.1 + 1.4 * e.threshold / 100, hue: e.hue * Math.PI / 180, decay: e.decay / 100, mix: e.mix / 100, ...d(e) }; }
        if (fx.field.on) o.field = { on: true, intensity: fx.field.intensity / 100 };
        if (fx.grade.on) { const e = fx.grade; o.grade = { on: true, amount: e.amount / 100, keepColour: e.keepColour / 100, keepGreen: e.keepGreen / 100, exposure: (e.exposure ?? 0) / 10, where: e.where || 'all' }; }
        if (fx.halation.on) { const e = fx.halation; o.halation = { on: true, intensity: e.intensity / 100, threshold: e.threshold / 100, size: e.size / 100, range: e.range / 100 }; }
        if (fx.lut?.on) { const e = fx.lut, L = ctx.luts?.get(e.lutId); if (L) o.lut = { on: true, amount: e.amount / 100, data: L.data, size: L.size, min: L.min, max: L.max, key: e.lutId, where: e.where || 'all' }; }
        if (fx.grain.on) { const e = fx.grain; o.grain = { on: true, amount: e.amount / 100, size: e.size / 100, colour: e.colour === 'colour' ? 1 : 0 }; }
        if (fx.holo?.on) { const e = fx.holo; o.holo = { on: true, kind: e.kind, mix: e.mix / 100, sheen: e.sheen / 100, thickness: e.thickness, variation: e.variation / 100, relief: e.relief / 100, sweep: e.sweep / 100, scale: e.scale / 100, fromDepth: hasDepth(), ...d(e) }; }
        if (fx.meltdown?.on) { const e = fx.meltdown; o.meltdown = { on: true, trigger: e.trigger, mix: e.mix / 100, hold: Math.round(e.hold), smear: e.smear / 100, block: e.blocks, residual: e.residual / 100, feedback: e.feedback / 100, ...d(e) }; }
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
