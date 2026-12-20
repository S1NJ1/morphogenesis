/* Texture Lab: Morphogenesis's GPU effects as layers.
   Each effect becomes a layer mode ('fx-glow', 'fx-holo', ...) registered with Treatments, so it gets the
   catalogue entry, the parameter panel, regions, studies and full-resolution export like every other layer.
   The pixels run through the same WebGL2 engine as Morphogenesis (motion-gl.js), in linear light, as a still:
   frame 0, no history, no motion. Opacity is the layer's intensity; blend uses the canvas blend modes. */
(() => {
    'use strict';
    const FX = window.TorusFX, GL = window.TorusMotionGL, Tr = window.Treatments;
    if (!FX || !GL || !Tr?.register) return;

    // Effects that make sense on a still. Time, echoes, emanations, meltdown and the Torus field need a moving clip.
    const STILL = ['glow', 'glare', 'halation', 'refract', 'dof', 'holo', 'grade', 'lut', 'finish', 'grain', 'dither', 'vhs', 'crt', 'cybernetics', 'numogram'];
    const GROUP = { glow: 'Light & lens', glare: 'Light & lens', halation: 'Light & lens', refract: 'Light & lens', dof: 'Light & lens',
        holo: 'Holographic', grade: 'Film', lut: 'Film', finish: 'Film', grain: 'Film', dither: 'Digital', vhs: 'Analog', crt: 'Analog', cybernetics: 'Cybernetic', numogram: 'Cybernetic' };
    const NAMES = { finish: 'Exposure and roll-off' };
    const DRIVES = FX.DRIVES.filter(([k]) => !['motion', 'still', 'sound', 'bass', 'treble', 'beat'].includes(k));
    const BLENDS = FX.BLEND_NAMES;
    // Bundled film-print LUTs (luts/index.json), listed here so studies can validate the choice before the files load.
    const LUTS = [['vision3_500t', 'Kodak Vision3 500T · 2383 print', 'sk_kodak_vision3_500t_kodak_2383_247.cube'],
        ['vision3_250d', 'Kodak Vision3 250D · 2383 print', 'sk_kodak_vision3_250d_kodak_2383_247.cube'],
        ['vision3_50d', 'Kodak Vision3 50D · 2393 print', 'sk_kodak_vision3_50d_kodak_2393_247.cube'],
        ['portra400', 'Kodak Portra 400 · Portra Endura', 'sk_kodak_portra_400_kodak_portra_endura_247.cube'],
        ['portra800p2', 'Kodak Portra 800 push 2 · Portra Endura', 'sk_kodak_portra_800_push2_kodak_portra_endura_247.cube'],
        ['pro400h', 'Fujifilm Pro 400H · Crystal Archive', 'sk_fujifilm_pro_400h_fujifilm_crystal_archive_typeii_247.cube'],
        ['ektar100', 'Kodak Ektar 100 · Endura Premier', 'sk_kodak_ektar_100_kodak_endura_premier_247.cube'],
        ['gold200', 'Kodak Gold 200 · Ultra Endura', 'sk_kodak_gold_200_kodak_ultra_endura_247.cube']];

    const modeOf = id => 'fx-' + id, idOf = mode => mode.slice(3);
    // A layer's intensity is its opacity, so an effect's own 'intensity' (glow, glare, halation) is stored as 'strength'.
    const keyOf = k => k === 'intensity' ? 'strength' : k;
    const toLayer = vals => Object.fromEntries(Object.entries(vals || {}).filter(([k]) => k !== 'on').map(([k, v]) => [keyOf(k), v]));
    const isFx = mode => typeof mode === 'string' && mode.startsWith('fx-') && STILL.includes(mode.slice(3));
    const formats = {};

    for (const id of STILL) {
        const e = FX.EFFECTS.find(x => x.id === id);
        if (!e) continue;
        const choices = {};
        for (const [k, opts] of Object.entries(e.choices || {})) {
            if (k === 'stick') continue; // dots cannot ride motion on a still
            choices[k] = opts;
        }
        if (id === 'lut') choices.lut = LUTS.map(([k, n]) => [k, n]);
        if (!e.noDrive) choices.drive = DRIVES;
        choices.blend = BLENDS;
        const defaults = { intensity: 100, blend: 'normal' };
        for (const [k, , , , d] of e.params) defaults[keyOf(k)] = d;
        Object.assign(defaults, Object.fromEntries(Object.entries(e.defaults || {}).filter(([k]) => choices[k])));
        if (choices.drive) { defaults.drive = e.drive && DRIVES.some(([k]) => k === e.drive) ? e.drive : 'none'; defaults.driveAmount = 100; }
        if (id === 'lut') defaults.lut = 'portra400';
        const fields = e.params.map(([k, label, min, max]) => [keyOf(k), label, min, max]);
        if (choices.drive) fields.push(['driveAmount', 'Drive amount', 0, 100]);
        formats[modeOf(id)] = Object.fromEntries(e.params.map(([k, , , , , f]) => [keyOf(k), f || (v => v + '%')]));
        Tr.register(modeOf(id), {
            name: NAMES[id] || e.name, group: GROUP[id], gpu: true, needs: e.needs,
            detail: e.detail + (id === 'dof' ? ' Needs depth: Estimate depth in Image analysis first.' : ''),
            fields, choices, defaults, presets: (FX.FX_PRESETS[id] || []).map(([n, v]) => [n, Object.fromEntries(Object.entries(toLayer(v)).filter(([k]) => k in defaults))])
        }, run);
    }

    // ---------- LUTs ----------
    const lutData = new Map(), lutLoading = new Map();
    function parseCube(text) {
        let size = 0, min = [0, 0, 0], max = [1, 1, 1];
        const vals = [];
        for (const raw of text.split(/\r?\n/)) {
            const line = raw.trim();
            if (!line || line[0] === '#') continue;
            const parts = line.split(/\s+/), k = parts[0].toUpperCase();
            if (k === 'LUT_3D_SIZE') size = parseInt(parts[1], 10);
            else if (k === 'DOMAIN_MIN') min = parts.slice(1, 4).map(Number);
            else if (k === 'DOMAIN_MAX') max = parts.slice(1, 4).map(Number);
            else if (/^[-+.\deE]/.test(parts[0]) && parts.length >= 3) vals.push(+parts[0], +parts[1], +parts[2]);
        }
        if (!size || vals.length !== size ** 3 * 3) throw Error('Bad .cube');
        return { size, min, max, data: new Float32Array(vals) };
    }
    function loadLut(key) {
        if (lutData.has(key) || lutLoading.has(key)) return;
        const file = LUTS.find(l => l[0] === key)?.[2];
        if (!file) return;
        lutLoading.set(key, fetch('luts/' + file).then(r => r.text()).then(t => {
            lutData.set(key, parseCube(t));
            window.dispatchEvent(new CustomEvent('torus:refresh', { detail: 'lut' }));
        }).catch(() => {}).finally(() => lutLoading.delete(key)));
    }

    // ---------- engine ----------
    // One engine per plate size (the preview, the export, gallery thumbnails); the least recently used goes first.
    const engines = new Map();
    function engineFor(w, h) {
        const key = w + 'x' + h;
        let e = engines.get(key);
        if (e) {
            if (!e.isLost?.()) { engines.delete(key); engines.set(key, e); return e; }
            engines.delete(key); e.destroy?.();
        }
        if (engines.size >= 3) { const [k, old] = engines.entries().next().value; engines.delete(k); old.destroy?.(); }
        e = GL.create(w, h, { historyBudget: 1 });
        engines.set(key, e);
        return e;
    }
    const plain = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
    let inC = null, outC = null;
    function canvases(w, h) {
        if (!inC || inC.width !== w || inC.height !== h) { inC = plain(w, h); outC = plain(w, h); }
        return [inC, outC];
    }
    // Texture Lab depth (nearness 0..1, lighter is nearer) as the engine's pseudo-distance pass.
    function depthPass(a) {
        const src = a?.custom || (a?.estimated !== a?.depth ? a?.depth : null);
        if (!src || !a.w) return null;
        const z = new Float32Array(src.length);
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < src.length; i++) { const v = (a.invert ? 1 - src[i] : src[i]); z[i] = 1 / (0.05 + 0.95 * Math.max(0, Math.min(1, v))); lo = Math.min(lo, z[i]); hi = Math.max(hi, z[i]); }
        return { w: a.w, h: a.h, data: z, range: [lo, hi] };
    }

    // Apply one effect layer to a small ImageData, for the Add gallery's live thumbnails.
    function preview(mode, settings, image, analysis = null) {
        const p = Tr.presets[mode]; if (!p) return image;
        run(image.data, image.width, image.height, { ...p.defaults, ...(settings || {}) }, { analysis }, { mode });
        return image;
    }
    function run(d, w, h, s, env, layer) {
        const id = idOf(layer.mode), fx = FX.defaults();
        const v = fx[id];
        Object.assign(v, s, { on: true, applied: true, where: 'all' });
        if ('strength' in s) v.intensity = s.strength;
        if (id === 'dither') v.stick = 'off';
        if (v.drive && !DRIVES.some(([k]) => k === v.drive)) v.drive = 'none';
        const depth = depthPass(env.analysis);
        if ((id === 'dof' || ['near', 'far'].includes(v.drive)) && !depth) { if (id === 'dof') return; v.drive = 'none'; }
        const luts = new Map();
        if (id === 'lut') {
            const L = lutData.get(s.lut);
            if (!L) { loadLut(s.lut); return; }
            luts.set(s.lut, L); v.lutId = s.lut;
        }
        const ef = FX.engineFx(fx, 0, { luts, depth: depth ? depth.range : null });
        const [cin, cout] = canvases(w, h);
        const before = new ImageData(new Uint8ClampedArray(d), w, h);
        // Opaque copy for the engine: transparent pixels keep their colour hidden behind alpha 0.
        const opaque = new Uint8ClampedArray(d);
        for (let p = 3; p < opaque.length; p += 4) opaque[p] = 255;
        cin.getContext('2d').putImageData(new ImageData(opaque, w, h), 0, 0);
        const E = engineFor(w, h);
        E.reset?.();
        E.frame(cin, null, ef, { t: 0, frameIndex: 0, passes: depth ? { depth } : null });
        const g = cout.getContext('2d', { willReadFrequently: true });
        g.globalCompositeOperation = 'copy'; g.globalAlpha = 1;
        g.putImageData(new ImageData(opaque, w, h), 0, 0);
        g.globalCompositeOperation = FX.BLENDS[s.blend] || 'source-over';
        g.globalAlpha = Math.max(0, Math.min(1, (s.intensity ?? 100) / 100));
        g.drawImage(E.canvas, 0, 0);
        g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
        const out = g.getImageData(0, 0, w, h).data, b = before.data;
        // Effects never change transparency: alpha comes from the plate, and fully transparent pixels stay as they were.
        for (let p = 0; p < out.length; p += 4) {
            const a = b[p + 3];
            if (a === 0) { d[p] = b[p]; d[p + 1] = b[p + 1]; d[p + 2] = b[p + 2]; d[p + 3] = 0; continue; }
            d[p] = out[p]; d[p + 1] = out[p + 1]; d[p + 2] = out[p + 2]; d[p + 3] = a;
        }
    }

    window.TorusGfx = { isFx, modeOf, idOf, formats, toLayer, preview, lutReady: key => lutData.has(key), luts: LUTS, loadLut, looks: FX.STARTS, layered: FX.LAYERED, STILL };
})();
