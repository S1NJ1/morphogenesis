/* Torus Texture Lab v9: regions, compositing and the guide's treatments.
   Every treatment works in plate coordinates (unit = long side / 1150), so the
   preview and the native-size export draw the same marks. Region fields live
   at up to 1024 px and stay registered to the original plate. */
window.Treatments = (() => {
    'use strict';
    const clamp = (x, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x);
    const mix = (a, b, t) => a + (b - a) * t;
    const smooth = (e0, e1, x) => {
        const t = clamp((x - e0) / (e1 - e0 || 1e-6));
        return t * t * (3 - 2 * t);
    };
    function hash(ix, iy, salt) {
        let z = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + salt;
        z = Math.imul(z ^ (z >>> 13), 1274126177);
        return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
    }
    function vnoise(x, y, salt) {
        const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
        const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
        return mix(mix(hash(ix, iy, salt), hash(ix + 1, iy, salt), u), mix(hash(ix, iy + 1, salt), hash(ix + 1, iy + 1, salt), u), v);
    }
    const fbm = (x, y, salt) => 0.5 * vnoise(x, y, salt) + 0.3 * vnoise(x * 2.07 + 5.3, y * 2.07 + 1.7, salt + 17) + 0.2 * vnoise(x * 4.3 + 9.1, y * 4.3 + 3.3, salt + 41);
    const seedOf = (text) => { let h = 2166136261; for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
    function boxBlur(src, w, h, r) {
        r = Math.max(0, Math.round(r));
        if (!r) return Float32Array.from(src);
        const tmp = new Float32Array(src.length), out = new Float32Array(src.length), n = 2 * r + 1;
        for (let y = 0; y < h; y++) {
            const o = y * w;
            let s = 0;
            for (let x = -r; x <= r; x++) s += src[o + clamp(x, 0, w - 1)];
            for (let x = 0; x < w; x++) {
                tmp[o + x] = s / n;
                s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
            }
        }
        for (let x = 0; x < w; x++) {
            let s = 0;
            for (let y = -r; y <= r; y++) s += tmp[clamp(y, 0, h - 1) * w + x];
            for (let y = 0; y < h; y++) {
                out[y * w + x] = s / n;
                s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
            }
        }
        return out;
    }
    const gauss = (f, w, h, r) => (r < 1 ? Float32Array.from(f) : boxBlur(boxBlur(boxBlur(f, w, h, r / 1.7), w, h, r / 1.7), w, h, r / 1.7));
    // He, Sun & Tang guided filter: the output follows edges of the guide image.
    function guided(I, p, w, h, r, eps) {
        const n = w * h, Ip = new Float32Array(n), II = new Float32Array(n);
        for (let i = 0; i < n; i++) { Ip[i] = I[i] * p[i]; II[i] = I[i] * I[i]; }
        const mI = boxBlur(I, w, h, r), mP = boxBlur(p, w, h, r), mIp = boxBlur(Ip, w, h, r), mII = boxBlur(II, w, h, r);
        const A = new Float32Array(n), B = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            const a = (mIp[i] - mI[i] * mP[i]) / (mII[i] - mI[i] * mI[i] + eps);
            A[i] = a; B[i] = mP[i] - a * mI[i];
        }
        const mA = boxBlur(A, w, h, r), mB = boxBlur(B, w, h, r), q = new Float32Array(n);
        for (let i = 0; i < n; i++) q[i] = mA[i] * I[i] + mB[i];
        return q;
    }
    function sampleF(f, w, h, x, y) {
        x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
        const ix = Math.min(w - 2, Math.floor(x)), iy = Math.min(h - 2, Math.floor(y));
        if (w < 2 || h < 2) return f[0];
        const fx = x - ix, fy = y - iy, p = iy * w + ix;
        return (f[p] * (1 - fx) + f[p + 1] * fx) * (1 - fy) + (f[p + w] * (1 - fx) + f[p + w + 1] * fx) * fy;
    }
    // Bilinear RGBA read from straight-alpha pixels; writes into out[0..3].
    function sampleRGBA(d, w, h, x, y, out) {
        x = clamp(x, 0, w - 1.001); y = clamp(y, 0, h - 1.001);
        const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
        const ix1 = Math.min(w - 1, ix + 1), iy1 = Math.min(h - 1, iy + 1);
        const p00 = 4 * (iy * w + ix), p10 = 4 * (iy * w + ix1), p01 = 4 * (iy1 * w + ix), p11 = 4 * (iy1 * w + ix1);
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        for (let k = 0; k < 4; k++) out[k] = d[p00 + k] * w00 + d[p10 + k] * w10 + d[p01 + k] * w01 + d[p11 + k] * w11;
        return out;
    }
    const lumOf = (d, i) => (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    function lumField(d, w, h) {
        const L = new Float32Array(w * h);
        for (let p = 0, i = 0; p < L.length; p++, i += 4) L[p] = lumOf(d, i);
        return L;
    }
    const toLin = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const c = i / 255; toLin[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
    const srgbLut = new Uint8ClampedArray(4097);
    for (let i = 0; i <= 4096; i++) { const c = i / 4096; srgbLut[i] = Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)); }
    const toSrgb = (v) => srgbLut[Math.round(clamp(v) * 4096)];
    const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx2d = (c) => c.getContext('2d', { willReadFrequently: true });
    const dims = (w, h, limit) => { const k = Math.min(1, limit / Math.max(w, h)); return [Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k))]; };
    const identities = new WeakMap(); let serial = 0;
    const identity = (o) => { if (!o || typeof o !== 'object') return 0; if (!identities.has(o)) identities.set(o, ++serial); return identities.get(o); };

    // ---------- layer catalogue ----------
    const presets = {
        engrave: { name: 'Copperplate engraving', group: 'Surface', detail: 'Turns the artwork into an engraved plate. Lines follow the artwork’s own fibres, thicken in shadow and cross-hatch in the deepest tones. Give it a region and a junction seam to show where drawing becomes tissue.',
            fields: [['scale', 'Line pitch'], ['depth', 'Tonal contrast'], ['focus', 'Contour weight'], ['burnish', 'Gilt burnish']],
            choices: { style: [['inkgold', 'Ink gold'], ['indigo', 'Indigo'], ['oxblood', 'Oxblood']], hatch: [['single', 'Single'], ['cross', 'Cross']] },
            defaults: { intensity: 82, scale: 34, depth: 60, focus: 55, burnish: 45, style: 'inkgold', hatch: 'cross' } },
        darkfield: { name: 'Darkfield micrograph', group: 'Surface', detail: 'Flat areas fall to a stained ground while edges and fine structure catch the light, as on a darkfield microscope slide. Strongest inside a region, with living structure crossing it untouched.',
            fields: [['scale', 'Halo radius'], ['depth', 'Scatter'], ['focus', 'Specimen colour']],
            choices: { style: [['cyan', 'Cyan stain'], ['amber', 'Amber'], ['violet', 'Violet']] },
            defaults: { intensity: 85, scale: 30, depth: 62, focus: 35, style: 'cyan' } },
        marble: { name: 'Marbled flow', group: 'Surface', detail: 'Combs the artwork into marbled flow, like paint on water. Every branch stays connected and continues through the new substrate; nothing is torn or duplicated.',
            fields: [['scale', 'Comb pitch'], ['depth', 'Drag'], ['focus', 'Swirl'], ['waves', 'Waves'], ['angle', 'Rake angle', 0, 180]],
            choices: { style: [['carry', 'Plate colours'], ['inkbands', 'Ink bands']] },
            defaults: { intensity: 100, scale: 40, depth: 45, focus: 30, waves: 35, angle: 90, style: 'carry' } },
        invent: { name: 'Invented colour', group: 'Colour & light', detail: 'Colours a screen can’t show directly, built from how we perceive them: shimmering gilt, a teal glow as its surround sinks below black, a rose that drains the colour around it. Follows the layer’s region, or the subject when no region is set.',
            fields: [['scale', 'Pattern scale'], ['depth', 'Surround effect'], ['focus', 'Glow']],
            choices: { style: [['mnemonic', 'Mnemonic gold'], ['stygian', 'Stygian teal'], ['rose', 'Hyperbolic rose'], ['pearlblack', 'Pearl black'], ['chlorofire', 'Chlorophyll fire']] },
            defaults: { intensity: 80, scale: 30, depth: 60, focus: 55, style: 'mnemonic' } },
        optics: { name: 'Lens-plane optics', group: 'Colour & light', detail: 'Light behaving like a real lens: halos grow wider and stronger around brighter sources, red spreads furthest, ghosts appear only opposite real bright sources, and colour fringes toward the frame edge. Choose the glow family by what is glowing.',
            fields: [['scale', 'Halation radius'], ['depth', 'Source threshold'], ['focus', 'Chromatic edge'], ['ghost', 'Ghosts']],
            choices: { style: [['heavenly', 'Heavenly'], ['cyber', 'Cybernetic'], ['warm', 'Film warm']] },
            defaults: { intensity: 70, scale: 45, depth: 55, focus: 30, ghost: 25, style: 'heavenly' } },
        print: { name: 'Torus print finish', group: 'Colour & light', detail: 'Torus’s print finish: navy and cream, one living green kept alive, highlights rolled off softly, halftone in the midtones, fine scanlines and grain. Invert a region to protect the focal point.',
            fields: [['scale', 'Dot size'], ['depth', 'Halftone'], ['focus', 'Scanlines'], ['grain', 'Grain'], ['green', 'Keep living green']],
            choices: { style: [['navy', 'Navy / cream'], ['pearl', 'Pearl ground'], ['ink', 'Ink gold']] },
            defaults: { intensity: 75, scale: 30, depth: 45, focus: 25, grain: 30, green: 70, style: 'navy' } },
        attention: { name: 'Attention lens', group: 'Perception', detail: 'Shows attention as resolution. Where the organism attends, the image stays fine; away from it, the world coarsens into blocks or terraces. Place the focus on the event.',
            fields: [['scale', 'Attention radius'], ['depth', 'Coarseness'], ['focus', 'Ring']],
            choices: { style: [['blocks', 'Blocks'], ['terraces', 'Terraces']] },
            defaults: { intensity: 85, scale: 30, depth: 55, focus: 35, style: 'blocks', origin: null } },
        colony: { name: 'Primordial colony', group: 'Grow', detail: 'A living colony of particles. Walls are bead chains in one to three strands. Cells feed on the artwork, outgrow their bodies and fold, divide by pinching, bud compartments inside themselves, grow hairs, prey on other species through their walls and die into debris that others eat. Offspring inherit a small genome with mutation; enough drift founds a species with its own palette. Place a target and species follow or avoid its scent. Give it a region to choose where life starts.',
            fields: [['seeds', 'Founders'], ['size', 'Cell size'], ['hair', 'Hairs'], ['nest', 'Compartments'], ['feed', 'Feeding'], ['predation', 'Predation'], ['mutation', 'Mutation'], ['age', 'Colony age']],
            choices: { walls: [['1', 'Single wall'], ['2', 'Lamella'], ['3', 'Triple']], food: [['light', 'Feeds on light'], ['subject', 'On prominence'], ['depth', 'On depth']], style: [['species', 'Species palettes'], ['host', 'Host colours']] },
            defaults: { intensity: 100, seeds: 45, size: 60, hair: 45, nest: 45, feed: 55, predation: 35, mutation: 40, age: 55, walls: '3', food: 'light', style: 'species', variant: 0, origin: null } },
        image: { name: 'Cut-out image', group: 'Composite', detail: 'Composite another render, frame or photo. Key out its background, soften the edge, add a soft white rim, and use Belong to pull its colours toward the artwork underneath. Drag it on the artwork to move it, scroll to scale, Shift and scroll to rotate.',
            fields: [['size', 'Size', 2, 300], ['x', 'Position X', -50, 150], ['y', 'Position Y', -50, 150], ['rotate', 'Rotation', -180, 180], ['threshold', 'Key threshold'], ['softness', 'Key softness'], ['feather', 'Edge feather'], ['rim', 'White rim'], ['belong', 'Belong']],
            choices: { key: [['luma', 'Keep bright'], ['dark', 'Keep dark'], ['none', 'No key']], blend: [['normal', 'Normal'], ['screen', 'Screen'], ['add', 'Add'], ['multiply', 'Multiply'], ['overlay', 'Overlay'], ['soft', 'Soft light']], mirror: [['none', 'Original'], ['h', 'Mirror ↔'], ['v', 'Mirror ↕']] },
            defaults: { intensity: 100, size: 40, x: 50, y: 50, rotate: 0, threshold: 28, softness: 20, feather: 18, rim: 25, belong: 35, key: 'luma', blend: 'normal', mirror: 'none' } },
    };
    const own = new Set(Object.keys(presets));

    // ---------- regions ----------
    const REGION_SOURCES = ['all', 'depth', 'light', 'subject', 'mask', 'paint'];
    const SEAMS = { gold: [242, 188, 92], pearl: [238, 236, 252], green: [196, 255, 186], cyan: [120, 240, 255] };
    const regionDefault = () => ({ source: 'all', lo: 55, hi: 100, soft: 18, edge: 35, snap: 60, invert: false, seam: 0, seamColour: 'gold', mask: null, strokes: [] });
    function readRegion(r) {
        const out = regionDefault();
        if (!r || typeof r !== 'object') return out;
        if (REGION_SOURCES.includes(r.source)) out.source = r.source;
        for (const k of ['lo', 'hi', 'soft', 'edge', 'snap', 'seam']) if (Number.isFinite(r[k])) out[k] = clamp(Math.round(r[k]), 0, 100);
        out.invert = r.invert === true;
        if (SEAMS[r.seamColour]) out.seamColour = r.seamColour;
        if (typeof r.mask === 'string' && r.mask) out.mask = r.mask;
        if (Array.isArray(r.strokes)) out.strokes = r.strokes.filter(validStroke).slice(0, 400).map((s) => ({ mode: s.mode, r: s.r, pts: s.pts.slice(0, 4000) }));
        return out;
    }
    function validStroke(s) {
        return s && ['add', 'erase'].includes(s.mode) && Number.isFinite(s.r) && s.r > 0 && s.r <= 0.5 && Array.isArray(s.pts) && s.pts.length > 0 &&
            s.pts.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0] >= -0.1 && p[0] <= 1.1 && p[1] >= -0.1 && p[1] <= 1.1);
    }
    const hasRegion = (layer) => !!layer.region && layer.region.source !== 'all' && !(layer.region.source === 'mask' && !layer.region.mask);
    const plateCache = new Map(), fieldCache = new Map();
    function remember(map, key, value, size = 6) { map.delete(key); map.set(key, value); if (map.size > size) map.delete(map.keys().next().value); return value; }
    // Luminance of the original plate at region resolution: the guide image for edge snapping.
    function plateField(plate) {
        const key = identity(plate);
        if (plateCache.has(key)) return plateCache.get(key);
        const [mw, mh] = dims(plate.naturalWidth || plate.width, plate.naturalHeight || plate.height, 1024);
        const c = canvas(mw, mh), g = ctx2d(c);
        g.drawImage(plate, 0, 0, mw, mh);
        const d = g.getImageData(0, 0, mw, mh).data, L = new Float32Array(mw * mh), A = new Float32Array(mw * mh);
        for (let p = 0; p < L.length; p++) { A[p] = d[4 * p + 3] / 255; L[p] = lumOf(d, 4 * p) * A[p]; }
        return remember(plateCache, key, { w: mw, h: mh, L, A }, 3);
    }
    function upsample(field, fw, fh, w, h) {
        const out = new Float32Array(w * h), kx = fw / w, ky = fh / h;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = sampleF(field, fw, fh, (x + 0.5) * kx - 0.5, (y + 0.5) * ky - 0.5);
        return out;
    }
    function rasterStrokes(strokes, w, h) {
        const c = canvas(w, h), g = ctx2d(c), s = Math.min(w, h);
        g.lineCap = g.lineJoin = 'round';
        for (const st of strokes) {
            g.globalCompositeOperation = st.mode === 'erase' ? 'destination-out' : 'source-over';
            g.strokeStyle = g.fillStyle = '#fff';
            g.lineWidth = 2 * st.r * s;
            g.beginPath();
            if (st.pts.length === 1) { g.arc(st.pts[0][0] * w, st.pts[0][1] * h, st.r * s, 0, 7); g.fill(); continue; }
            g.moveTo(st.pts[0][0] * w, st.pts[0][1] * h);
            for (const p of st.pts.slice(1)) g.lineTo(p[0] * w, p[1] * h);
            g.stroke();
        }
        const d = g.getImageData(0, 0, w, h).data, v = new Float32Array(w * h);
        for (let p = 0; p < v.length; p++) v[p] = d[4 * p + 3] / 255;
        return v;
    }
    function maskValues(img, w, h) {
        const c = canvas(w, h), g = ctx2d(c);
        g.drawImage(img, 0, 0, w, h);
        const d = g.getImageData(0, 0, w, h).data, v = new Float32Array(w * h);
        for (let p = 0; p < v.length; p++) v[p] = lumOf(d, 4 * p) * d[4 * p + 3] / 255;
        return v;
    }
    // Raw source values (before banding), for display and for picking a band on click.
    function regionValues(region, env, w, h) {
        const a = env.analysis;
        if (region.source === 'light') return plateField(env.plate).L;
        if (region.source === 'depth') return upsample(a.depth, a.w, a.h, w, h);
        if (region.source === 'subject') { const s = upsample(a.subject, a.w, a.h, w, h); for (let i = 0; i < s.length; i++) s[i] = clamp(s[i] * 1.38); return s; }
        if (region.source === 'mask') { const asset = env.assets?.get(region.mask); return asset?.image ? maskValues(asset.image, w, h) : new Float32Array(w * h); }
        if (region.source === 'paint') return rasterStrokes(region.strokes, w, h);
        return new Float32Array(w * h).fill(1);
    }
    function regionField(layer, env) {
        if (!hasRegion(layer)) return null;
        const r = layer.region, pf = plateField(env.plate), w = pf.w, h = pf.h;
        const assetKey = r.source === 'mask' ? identity(env.assets?.get(r.mask)?.image) : 0;
        const key = JSON.stringify([r, layer.id]) + '|' + identity(env.plate) + '|' + identity(env.analysis.depth) + '|' + identity(env.analysis.subject) + '|' + assetKey;
        if (fieldCache.has(key)) return fieldCache.get(key);
        const v = regionValues(r, env, w, h), m = new Float32Array(w * h), salt = seedOf(layer.id) & 0xffff;
        const s = 0.004 + (r.soft / 100) * 0.22, e = (r.edge / 100) * 0.42, painted = r.source === 'paint';
        let lo = r.lo / 100, hi = r.hi / 100;
        if (painted) { lo = 0.5; hi = 1.01; }
        if (lo > hi) [lo, hi] = [hi, lo];
        const fq = 7 / Math.max(w, h);
        for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
            const n = e ? (fbm(x * fq, y * fq, salt) - 0.5) * e + (vnoise(x * fq * 6, y * fq * 6, salt + 99) - 0.5) * e * 0.35 : 0;
            const val = v[p] + n;
            m[p] = smooth(lo - s, lo + s, val) * (hi >= 0.999 ? 1 : 1 - smooth(hi - s, hi + s, val));
        }
        let out = m;
        if (r.snap > 0) {
            // Snap the boundary to the plate's own edges; a small radius keeps fine anatomy.
            const rad = Math.max(1, Math.round(1 + (r.snap / 100) * 7 * (w / 1024))), eps = mix(0.02, 0.0004, r.snap / 100);
            const q = guided(pf.L, m, w, h, rad, eps);
            out = new Float32Array(m.length);
            for (let i = 0; i < m.length; i++) out[i] = clamp(mix(m[i], q[i], 0.92));
        }
        if (r.invert) for (let i = 0; i < out.length; i++) out[i] = 1 - out[i];
        return remember(fieldCache, key, { w, h, m: out }, 10);
    }
    // Lerp a finished effect back toward the untouched plate outside the region,
    // then lay a gilt seam where the two substrates meet.
    function finishRegion(layer, before, d, w, h, field) {
        if (!field) return;
        const r = layer.region, seam = (r.seam / 100) * 1.25 * (layer.settings.intensity / 100), col = SEAMS[r.seamColour] || SEAMS.gold;
        const kx = field.w / w, ky = field.h / h, unit = Math.max(w, h) / 1150;
        for (let y = 0; y < h; y++) {
            const fy = (y + 0.5) * ky - 0.5;
            for (let x = 0; x < w; x++) {
                const i = 4 * (y * w + x), m = sampleF(field.m, field.w, field.h, (x + 0.5) * kx - 0.5, fy);
                if (m < 0.999) for (let k = 0; k < 4; k++) d[i + k] = before[i + k] + (d[i + k] - before[i + k]) * m;
                if (seam > 0 && m > 0.02 && m < 0.98 && d[i + 3]) {
                    // A fine gilt line at the junction: narrow, unevenly laid like leaf on a seam.
                    const t = Math.pow(4 * m * (1 - m), 6) * seam, fl = 0.45 + 0.9 * vnoise(x / (6 * unit), y / (6 * unit), 7);
                    for (let k = 0; k < 3; k++) d[i + k] = 255 - (255 - d[i + k]) * (1 - (col[k] / 255) * clamp(t * fl));
                }
            }
        }
    }

    // ---------- shared fields ----------
    const orientCache = new WeakMap();
    // Doubled-angle smoothing of the analysis structure tensor: a calm flow field.
    function orientation(a, radius) {
        let entry = orientCache.get(a.fibres);
        if (!entry) orientCache.set(a.fibres, (entry = {}));
        if (entry[radius]) return entry[radius];
        const n = a.w * a.h, c2 = new Float32Array(n), s2 = new Float32Array(n);
        for (let p = 0; p < n; p++) {
            const vx = a.fibres[4 * p], vy = a.fibres[4 * p + 1], k = 0.15 + a.fibres[4 * p + 2];
            c2[p] = (vx * vx - vy * vy) * k; s2[p] = 2 * vx * vy * k;
        }
        return (entry[radius] = { c: gauss(c2, a.w, a.h, radius), s: gauss(s2, a.w, a.h, radius) });
    }
    function tangentAt(o, a, x, y, out) {
        const c = sampleF(o.c, a.w, a.h, x, y), s = sampleF(o.s, a.w, a.h, x, y);
        const th = 0.5 * Math.atan2(s, c);
        out[0] = Math.cos(th); out[1] = Math.sin(th); out[2] = Math.min(1, Math.hypot(c, s) * 1.6);
        return out;
    }

    // ---------- treatments ----------
    const INKS = { inkgold: { ink: [52, 32, 18], paper: [242, 229, 199], gilt: [214, 160, 62] }, indigo: { ink: [20, 28, 68], paper: [234, 230, 216], gilt: [188, 172, 120] }, oxblood: { ink: [74, 18, 22], paper: [240, 226, 206], gilt: [222, 150, 86] } };
    function engrave(d, w, h, s, env, layer) {
        const a = env.analysis, src = d.slice(), L = lumField(src, w, h), unit = Math.max(w, h) / 1150;
        const pal = INKS[s.style] || INKS.inkgold, I = s.intensity / 100;
        const o = orientation(a, 3), oCalm = orientation(a, 9), kx = a.w / w, ky = a.h / h;
        // XDoG across the flow (Winnemöller 2012), then smoothing along it (Kang 2009).
        const sc = unit * 0.9, ss = sc * 1.6, pXD = 18 + s.focus * 0.4, taps = 4;
        const t = [0, 0, 0], H = new Float32Array(w * h);
        const g1 = [], g2 = [];
        for (let j = -taps; j <= taps; j++) { const u = j * sc * 0.75; g1.push(Math.exp(-u * u / (2 * sc * sc))); g2.push(Math.exp(-u * u / (2 * ss * ss))); }
        const n1 = g1.reduce((x, y) => x + y), n2 = g2.reduce((x, y) => x + y);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            tangentAt(o, a, (x + 0.5) * kx - 0.5, (y + 0.5) * ky - 0.5, t);
            const gx = -t[1], gy = t[0];
            let a1 = 0, a2 = 0;
            for (let j = -taps; j <= taps; j++) {
                const u = j * sc * 0.75, v = sampleF(L, w, h, x + gx * u, y + gy * u);
                a1 += v * g1[j + taps]; a2 += v * g2[j + taps];
            }
            a1 /= n1; a2 /= n2;
            H[y * w + x] = (1 + pXD) * a1 - pXD * a2;
        }
        // Hatching: straight engraved lines per cell, measured from the cell centre and
        // blended with neighbours (texture bombing), so curving flow never causes moiré.
        const cpitch = unit * (1.7 + s.scale * 0.055), cross = s.hatch === 'cross';
        const S = cpitch * 7, gw = Math.ceil(w / S) + 2, gh = Math.ceil(h / S) + 2, cn = new Float32Array(gw * gh * 2);
        const oc = orientation(a, 6), tt = [0, 0, 0];
        for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
            tangentAt(oc, a, ((gx - 0.5) * S + 0.5) * kx - 0.5, ((gy - 0.5) * S + 0.5) * ky - 0.5, tt);
            // Where the flow is incoherent (flat ground), relax toward one engraver's angle.
            const k = smooth(0.12, 0.55, tt[2]), th0 = 0.5 * Math.atan2(2 * tt[0] * tt[1], tt[0] * tt[0] - tt[1] * tt[1]), g = 0.62;
            const th = 0.5 * Math.atan2(Math.sin(2 * th0) * k + Math.sin(2 * g) * (1 - k), Math.cos(2 * th0) * k + Math.cos(2 * g) * (1 - k));
            cn[2 * (gy * gw + gx)] = -Math.sin(th); cn[2 * (gy * gw + gx) + 1] = Math.cos(th);
        }
        const ca = Math.cos(1.05), sa = Math.sin(1.05);
        function hatchInk(x, y, cover, rot) {
            const fx = x / S + 0.5, fy = y / S + 0.5, ix = Math.floor(fx), iy = Math.floor(fy), u = fx - ix, v = fy - iy;
            let ink = 0, wsum = 0;
            for (let j = 0; j < 4; j++) {
                const cx = ix + (j & 1), cy = iy + (j >> 1), wt0 = ((j & 1) ? u : 1 - u) * ((j >> 1) ? v : 1 - v), wt = wt0 * wt0 * wt0;
                if (wt < 1e-5) continue;
                const q = 2 * (Math.min(gh - 1, cy) * gw + Math.min(gw - 1, cx));
                let nx = cn[q], ny = cn[q + 1];
                if (rot) { const r1 = nx * ca - ny * sa; ny = nx * sa + ny * ca; nx = r1; }
                const tx = -ny, ty = nx;
                const along = x * tx + y * ty;
                const c = clamp(cover * (1 + 0.22 * Math.sin(along / (cpitch * 5.1))));
                const ph = (x * nx + y * ny) / cpitch, dist = Math.abs(ph - Math.round(ph)) * 2;
                ink += wt * clamp((c - dist) / Math.min(0.6, 1.5 / cpitch) + 0.5); wsum += wt;
            }
            return wsum ? ink / wsum : 0;
        }
        const contrast = 0.7 + s.depth / 50, burn = s.burnish / 100;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const p = y * w + x, i = 4 * p;
            if (!src[i + 3]) continue;
            tangentAt(o, a, (x + 0.5) * kx - 0.5, (y + 0.5) * ky - 0.5, t);
            const e = (H[p] + sampleF(H, w, h, x + t[0] * unit * 1.2, y + t[1] * unit * 1.2) + sampleF(H, w, h, x - t[0] * unit * 1.2, y - t[1] * unit * 1.2)) / 3;
            const edgeInk = clamp(1 - (1 + Math.tanh(14 * (e - 0.985)))) * (0.35 + s.focus / 120);
            const tone = clamp((Math.pow(L[p], 0.62) - 0.5) * contrast + 0.5);
            let ink = tone > 0.97 ? 0 : hatchInk(x, y, clamp((1 - tone) * 1.08), false);
            if (cross && tone < 0.45) ink = Math.max(ink, hatchInk(x, y, clamp((0.45 - tone) / 0.45 * 0.95), true));
            ink = Math.max(ink, edgeInk);
            const gilt = burn * Math.pow(tone, 3) * (1 - ink);
            for (let k = 0; k < 3; k++) {
                const paper = mix(pal.paper[k], src[i + k], 0.12), inkC = mix(pal.ink[k], pal.gilt[k], burn * 0.35 * tone);
                let c = mix(paper, inkC, ink);
                c = mix(c, pal.gilt[k] * 1.08, gilt * 0.45);
                d[i + k] = mix(src[i + k], c, I);
            }
        }
    }
    const STAINS = { cyan: { ground: [7, 26, 34], light: [176, 255, 242] }, amber: { ground: [30, 17, 7], light: [255, 216, 150] }, violet: { ground: [20, 11, 36], light: [226, 196, 255] } };
    function darkfield(d, w, h, s) {
        const src = d.slice(), L = lumField(src, w, h), unit = Math.max(w, h) / 1150, st = STAINS[s.style] || STAINS.cyan, I = s.intensity / 100;
        const B = gauss(L, w, h, unit * (1.5 + s.scale * 0.12)), gain = 2 + s.depth / 14, tint = s.focus / 100;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const p = y * w + x, i = 4 * p;
            if (!src[i + 3]) continue;
            const gx = L[y * w + Math.min(w - 1, x + 1)] - L[y * w + Math.max(0, x - 1)], gy = L[Math.min(h - 1, y + 1) * w + x] - L[Math.max(0, y - 1) * w + x];
            const sc = clamp(Math.pow(clamp(Math.hypot(gx, gy) * gain * 1.6 / unit ** 0.5 + Math.abs(L[p] - B[p]) * gain * 1.4), 0.8));
            const halo = clamp((B[p] - L[p]) * gain * 0.6) * 0.35;
            for (let k = 0; k < 3; k++) {
                const lit = mix(st.light[k], src[i + k] * 1.15, tint);
                const c = st.ground[k] * (1 + L[p] * 1.4) + lit * sc + st.light[k] * halo * 0.5;
                d[i + k] = mix(src[i + k], c, I);
            }
        }
    }
    const MARBLE_INKS = [[42, 52, 88], [92, 104, 118], [118, 34, 38], [196, 184, 160], [26, 30, 44], [150, 142, 126]];
    function marble(d, w, h, s, env, layer) {
        const src = d.slice(), I = s.intensity / 100, unit = Math.max(w, h) / 1150, side = Math.min(w, h);
        const ang = (s.angle / 180) * Math.PI, ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
        const pitch = unit * (18 + s.scale * 1.6), z = unit * (3 + s.depth * 0.9), lam = pitch * 0.12;
        const waveA = unit * s.waves * 0.55, waveP = pitch * 3.1;
        const seed = seedOf(layer.id), rnd = (k) => hash(seed & 0xffff, k, 31);
        const vort = [];
        if (s.focus > 0) for (let k = 0; k < 2; k++) vort.push({ x: (0.2 + 0.6 * rnd(k)) * w, y: (0.2 + 0.6 * rnd(k + 9)) * h, g: (rnd(k + 20) > 0.5 ? 1 : -1) * (s.focus / 100) * 2.6, rc: side * (0.08 + 0.1 * rnd(k + 30)) });
        const bands = s.style === 'inkbands';
        const out = [0, 0, 0, 0];
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = 4 * (y * w + x);
            if (!src[i + 3]) continue;
            // Backward map: undo each operation in reverse order. Each step is exact.
            let px = x, py = y;
            for (let k = vort.length - 1; k >= 0; k--) { // Lamb-Oseen vortex: rotation depends only on radius
                const v = vort[k], dx = px - v.x, dy = py - v.y, r2 = dx * dx + dy * dy;
                const th = -v.g * (v.rc * v.rc / (r2 + 1)) * (1 - Math.exp(-r2 / (v.rc * v.rc)));
                const c = Math.cos(th), sn = Math.sin(th);
                px = v.x + dx * c - dy * sn; py = v.y + dx * sn + dy * c;
            }
            // unwave → rake → wave, inverted: wave⁻¹ last, so apply wave (+) then rake⁻¹ then wave⁻¹ (−)
            let along = px * ux + py * uy, across = px * nx + py * ny;
            along += waveA * Math.sin((2 * Math.PI * across) / waveP);
            // Two combs (forward, then back at half-pitch offset): undo the second, then the first.
            const tine = (off) => { const m = (((across - off) % pitch) + pitch) % pitch; return Math.min(m, pitch - m); };
            along += z * 0.8 * (lam / (tine(pitch / 2) + lam));
            along -= z * (lam / (tine(0) + lam));
            along -= waveA * Math.sin((2 * Math.PI * across) / waveP);
            px = along * ux + across * nx; py = along * uy + across * ny;
            sampleRGBA(src, w, h, px, py, out);
            if (bands) {
                const l = (0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2]) / 255, b = Math.min(MARBLE_INKS.length - 1, Math.floor(l * MARBLE_INKS.length * 0.999)), f = l * MARBLE_INKS.length - b;
                const c1 = MARBLE_INKS[b], c2 = MARBLE_INKS[Math.min(MARBLE_INKS.length - 1, b + 1)], t = smooth(0.82, 1, f);
                for (let k = 0; k < 3; k++) out[k] = mix(mix(c1[k], c2[k], t), out[k], 0.22);
            }
            for (let k = 0; k < 3; k++) d[i + k] = mix(src[i + k], out[k], I);
        }
    }
    function invent(d, w, h, s, env, layer, field) {
        const src = d.slice(), I = s.intensity / 100, unit = Math.max(w, h) / 1150, glow = s.focus / 100, sur = s.depth / 100;
        let fm = field, fw, fh;
        if (!fm) { const a = env.analysis; fm = { w: a.w, h: a.h, m: Float32Array.from(a.subject, (v) => smooth(0.25, 0.6, v * 1.38)) }; }
        fw = fm.w; fh = fm.h;
        const halo = gauss(fm.m, fw, fh, Math.max(2, Math.round(fw * (0.015 + s.scale * 0.0006)))), kx = fw / w, ky = fh / h;
        const stripe = Math.max(1, Math.round(unit * (0.6 + s.scale * 0.03)));
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = 4 * (y * w + x);
            if (!src[i + 3]) continue;
            const fx = (x + 0.5) * kx - 0.5, fy = (y + 0.5) * ky - 0.5, m = sampleF(fm.m, fw, fh, fx, fy), hm = clamp((sampleF(halo, fw, fh, fx, fy) - m) * 3);
            const R = src[i], G = src[i + 1], B = src[i + 2], l = (0.2126 * R + 0.7152 * G + 0.0722 * B) / 255;
            let r = R, g = G, b = B;
            if (s.style === 'mnemonic') {
                const on = (Math.floor((x + y) / stripe) & 1) === 0, lift = 0.35 + 1.1 * Math.pow(l, 0.8) + glow * 0.25;
                const c = on ? [238, 186, 72] : [146, 94, 218];
                r = mix(R, c[0] * lift, m); g = mix(G, c[1] * lift, m); b = mix(B, c[2] * lift, m);
                const warm = hm * sur * 0.25; r += 40 * warm; g += 26 * warm;
            } else if (s.style === 'stygian') {
                const lift = 0.25 + 1.35 * Math.pow(l, 0.7) + glow * 0.4;
                r = mix(R, 0, m); g = mix(G, 235 * lift, m); b = mix(B, 205 * lift, m);
                const dark = 1 - sur * hm * 0.92; r *= dark; g *= dark; b *= dark;
            } else if (s.style === 'rose') {
                const lift = 0.3 + 1.2 * Math.pow(l, 0.75) + glow * 0.35;
                r = mix(R, 255 * lift, m); g = mix(G, 74 * lift, m); b = mix(B, 150 * lift, m);
                const grey = l * 255, k = sur * hm * 0.95; r = mix(r, grey, k); g = mix(g, grey, k); b = mix(b, grey, k);
            } else if (s.style === 'pearlblack') {
                const ring = Math.abs(((m * (6 + s.scale * 0.2)) % 1) - 0.5) * 2;
                const fleck = hash(Math.floor(x / Math.max(1, unit * 0.9)), Math.floor(y / Math.max(1, unit * 0.9)), 13) > 0.985 - glow * 0.02 ? 1 : 0;
                const hue = hash(Math.floor(x / unit), Math.floor(y / unit), 71) * 6.283;
                const fr = 160 + 95 * Math.cos(hue), fg = 160 + 95 * Math.cos(hue - 2.09), fb = 160 + 95 * Math.cos(hue + 2.09);
                const base = 6 + 18 * smooth(0.6, 1, ring) * glow;
                r = mix(R, base + fleck * fr, m); g = mix(G, base + fleck * fg, m); b = mix(B, base + 4 + fleck * fb, m);
                const ringOut = sur * hm * 0.6; r *= 1 - ringOut * 0.5; g *= 1 - ringOut * 0.5; b *= 1 - ringOut * 0.4;
            } else { // chlorophyll fire: interference bands bending through green into white-gold
                const ph = l * (3 + s.scale * 0.06) + m * 1.3;
                const band = 0.5 + 0.5 * Math.cos(ph * 6.283), up = smooth(0.35, 1, l);
                const cr = mix(40, 255, up) * (0.55 + 0.45 * band), cg = mix(205, 246, up) * (0.7 + 0.3 * band), cb = mix(80, 170, up) * (0.45 + 0.55 * (1 - band));
                const lift = 0.7 + glow * 0.6;
                r = mix(R, cr * lift, m); g = mix(G, cg * lift, m); b = mix(B, cb * lift, m);
                const k = sur * hm * 0.35; r = mix(r, r * 0.8, k); b = mix(b, b * 0.7, k);
            }
            d[i] = mix(R, r, I); d[i + 1] = mix(G, g, I); d[i + 2] = mix(B, b, I);
        }
    }
    const FAMILIES = { heavenly: [0.86, 1, 0.84], cyber: [0.5, 0.88, 1], warm: [1, 0.72, 0.42] };
    function optics(d, w, h, s, env, layer) {
        const src = d.slice(), I = s.intensity / 100, fam = FAMILIES[s.style] || FAMILIES.heavenly;
        const k = Math.min(1, 384 / Math.max(w, h)), sw = Math.max(2, Math.round(w * k)), sh = Math.max(2, Math.round(h * k));
        const thr = 0.12 + (s.depth / 100) * 0.62, energy = new Float32Array(sw * sh), bR = new Float32Array(sw * sh), bG = new Float32Array(sw * sh), bB = new Float32Array(sw * sh);
        const bx = w / sw, by = h / sh;
        for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
            let r = 0, g = 0, b = 0, n = 0;
            const x0 = Math.floor(x * bx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * bx)), y0 = Math.floor(y * by), y1 = Math.max(y0 + 1, Math.floor((y + 1) * by));
            const step = Math.max(1, Math.floor((x1 - x0) / 3));
            for (let yy = y0; yy < y1; yy += step) for (let xx = x0; xx < x1; xx += step) {
                const i = 4 * (yy * w + xx), al = src[i + 3] / 255;
                r += toLin[src[i]] * al; g += toLin[src[i + 1]] * al; b += toLin[src[i + 2]] * al; n++;
            }
            r /= n; g /= n; b /= n;
            const l = 0.2126 * r + 0.7152 * g + 0.0722 * b, e = clamp((l - thr * thr) / (1 - thr * thr + 1e-3)), p = y * sw + x;
            energy[p] = e; bR[p] = r * e; bG[p] = g * e; bB[p] = b * e;
        }
        // Brighter sources reach the wider kernels (size and strength both scale with brightness).
        const base = 1 + (s.scale / 100) * sw * 0.032, salt = seedOf(layer.id) & 0xffff;
        const e2 = Float32Array.from(energy, (v) => v * v), e3 = Float32Array.from(energy, (v) => v * v * v);
        const mulF = (A, B) => Float32Array.from(A, (v, i) => v * B[i]);
        const chan = (bc, spread) => {
            const r1 = gauss(bc, sw, sh, base * spread), r2 = gauss(mulF(bc, e2), sw, sh, base * 2.6 * spread), r3 = gauss(mulF(bc, e3), sw, sh, base * 6 * spread);
            return Float32Array.from(r1, (v, i) => 0.55 * v + 0.9 * r2[i] + 1.4 * r3[i]);
        };
        const hR = chan(bR, 1.55), hG = chan(bG, 1.1), hB = chan(bB, 0.8);
        const ghostAmt = (s.ghost / 100) * 0.9, gb = gauss(energy, sw, sh, base * 1.4);
        const chroma = (s.focus / 100) * 0.012, out = [0, 0, 0, 0], kx = sw / w, ky = sh / h;
        for (let y = 0; y < h; y++) {
            const v = y / h - 0.5;
            for (let x = 0; x < w; x++) {
                const i = 4 * (y * w + x);
                if (!src[i + 3]) continue;
                const u = x / w - 0.5, rr = u * u + v * v, sh2 = chroma * rr * 4;
                let r = toLin[src[i]], g = toLin[src[i + 1]], b = toLin[src[i + 2]];
                if (chroma > 0) {
                    sampleRGBA(src, w, h, x + u * sh2 * w, y + v * sh2 * h, out); r = toLin[Math.round(out[0])];
                    sampleRGBA(src, w, h, x - u * sh2 * w, y - v * sh2 * h, out); b = toLin[Math.round(out[2])];
                }
                const fx = (x + 0.5) * kx - 0.5, fy = (y + 0.5) * ky - 0.5;
                const uneven = 0.6 + 0.8 * fbm(fx / sw * 3.2, fy / sh * 3.2, salt);
                let hr = sampleF(hR, sw, sh, fx, fy) * uneven, hg = sampleF(hG, sw, sh, fx, fy) * uneven, hb = sampleF(hB, sw, sh, fx, fy) * uneven;
                if (ghostAmt > 0) {
                    // Ghosts: reflections of real sources through the optical centre, each a different coating colour.
                    const g1 = sampleF(gb, sw, sh, (0.5 - 0.55 * u) * sw, (0.5 - 0.55 * v) * sh), g2 = sampleF(gb, sw, sh, (0.5 - 1.25 * u) * sw, (0.5 - 1.25 * v) * sh), g3 = sampleF(gb, sw, sh, (0.5 + 0.35 * u) * sw, (0.5 + 0.35 * v) * sh);
                    hr += ghostAmt * (0.25 * g1 + 0.12 * g2 + 0.2 * g3); hg += ghostAmt * (0.12 * g1 + 0.22 * g2 + 0.14 * g3); hb += ghostAmt * (0.3 * g1 + 0.24 * g2 + 0.06 * g3);
                }
                const gain = I * 4.4;
                r += hr * fam[0] * gain; g += hg * fam[1] * gain; b += hb * fam[2] * gain;
                // Highlight shoulder so stacked light rolls off instead of clipping.
                const sh3 = (c) => (c <= 0.8 ? c : 0.8 + 0.2 * (1 - Math.exp(-(c - 0.8) / 0.2)));
                d[i] = toSrgb(sh3(r)); d[i + 1] = toSrgb(sh3(g)); d[i + 2] = toSrgb(sh3(b));
            }
        }
    }
    const PRINT = { navy: [[14, 22, 46], [70, 92, 122], [241, 232, 210]], pearl: [[244, 238, 226], [178, 184, 200], [24, 30, 56]], ink: [[22, 16, 12], [150, 112, 58], [246, 230, 190]] };
    function print(d, w, h, s, env, layer) {
        const src = d.slice(), I = s.intensity / 100, unit = Math.max(w, h) / 1150, stops = PRINT[s.style] || PRINT.navy;
        const pitch = unit * (2.2 + s.scale * 0.09), ht = s.depth / 100, scan = s.focus / 100, grain = s.grain / 100, keep = s.green / 100;
        const c45 = Math.SQRT1_2, salt = seedOf(layer.id) & 0xffff, scanP = Math.max(2, unit * 3);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = 4 * (y * w + x);
            if (!src[i + 3]) continue;
            const R = src[i], G = src[i + 1], B = src[i + 2];
            let l = (0.2126 * R + 0.7152 * G + 0.0722 * B) / 255;
            l = l < 0.78 ? l : 0.78 + 0.22 * (1 - Math.exp(-(l - 0.78) / 0.22)); // highlight roll-off
            // Halftone in the midtones on a 45° screen.
            const u = (x * c45 + y * c45) / pitch, v = (y * c45 - x * c45) / pitch, du = u - Math.round(u), dv = v - Math.round(v);
            const dot = Math.hypot(du, dv) * 1.414, rad = Math.sqrt(clamp(1 - l)) * 1.05, mid = 4 * l * (1 - l);
            const inked = clamp((rad - dot) / Math.min(0.5, 1.4 / pitch) + 0.5);
            const tone = clamp(l - ht * mid * (inked - (1 - l)) * 0.9);
            const st = tone < 0.5 ? 0 : 1, f = tone < 0.5 ? tone * 2 : tone * 2 - 1;
            let r = mix(stops[st][0], stops[st + 1][0], f), g = mix(stops[st][1], stops[st + 1][1], f), b = mix(stops[st][2], stops[st + 1][2], f);
            // Keep one living-green accent.
            const greenness = clamp((G - Math.max(R, B)) / 50) * clamp((G - 40) / 90);
            const k = greenness * keep;
            r = mix(r, R * 1.04, k); g = mix(g, Math.min(255, G * 1.1), k); b = mix(b, B * 1.02, k);
            const sl = 1 - scan * 0.16 * (0.5 + 0.5 * Math.cos((2 * Math.PI * y) / scanP));
            const n = (hash(x, y, salt) - 0.5) * grain * 34;
            d[i] = mix(R, r * sl + n, I); d[i + 1] = mix(G, g * sl + n, I); d[i + 2] = mix(B, b * sl + n, I);
        }
    }
    // Weighted centre of the strongest prominence, pulled toward bright detail.
    function autoFocus(a) {
        const sub = gauss(a.subject, a.w, a.h, Math.max(2, Math.round(a.w * 0.06)));
        let mx = 0; for (const v of sub) mx = Math.max(mx, v);
        let sx = 0, sy = 0, sw = 0;
        for (let p = 0; p < sub.length; p++) {
            const wt = Math.pow(sub[p] / (mx || 1), 8) * (0.4 + a.light[p]);
            sx += wt * (p % a.w); sy += wt * Math.floor(p / a.w); sw += wt;
        }
        return sw ? { x: (sx / sw + 0.5) / a.w, y: (sy / sw + 0.5) / a.h } : { x: 0.5, y: 0.5 };
    }
    function attention(d, w, h, s, env) {
        const src = d.slice(), I = s.intensity / 100, unit = Math.max(w, h) / 1150, side = Math.min(w, h);
        const o = s.origin || autoFocus(env.analysis), ox = o.x * w, oy = o.y * h;
        const R = side * (0.05 + s.scale * 0.006), span = R * 1.8, levels = 1 + Math.round(s.depth / 16), ring = s.focus / 100;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = 4 * (y * w + x);
            if (!src[i + 3]) continue;
            const r = Math.hypot(x - ox, y - oy), t = smooth(R, R + span, r);
            let cr = src[i], cg = src[i + 1], cb = src[i + 2];
            if (t > 0.001) {
                const lv = Math.min(levels, Math.round(t * levels)), bs = Math.max(1, Math.round(unit * Math.pow(2, lv)));
                if (bs > 1) {
                    const sx = Math.min(w - 1, Math.floor(x / bs) * bs + (bs >> 1)), sy = Math.min(h - 1, Math.floor(y / bs) * bs + (bs >> 1)), j = 4 * (sy * w + sx);
                    cr = src[j]; cg = src[j + 1]; cb = src[j + 2];
                }
                if (s.style === 'terraces') {
                    const q = Math.max(3, Math.round(16 - t * 12));
                    cr = Math.round((cr / 255) * q) / q * 255; cg = Math.round((cg / 255) * q) / q * 255; cb = Math.round((cb / 255) * q) / q * 255;
                }
            } else {
                // Inside attention: local contrast lift (unsharp) so the attended event resolves finely.
                const xm = Math.max(0, x - 1), xp = Math.min(w - 1, x + 1), ym = Math.max(0, y - 1), yp = Math.min(h - 1, y + 1);
                for (let k = 0; k < 3; k++) {
                    const avg = (src[4 * (y * w + xm) + k] + src[4 * (y * w + xp) + k] + src[4 * (ym * w + x) + k] + src[4 * (yp * w + x) + k]) / 4;
                    const v = src[i + k] + (src[i + k] - avg) * 0.7;
                    if (k === 0) cr = v; else if (k === 1) cg = v; else cb = v;
                }
            }
            if (ring > 0) {
                const rw = unit * 1.1, rg = Math.exp(-((r - R) * (r - R)) / (2 * rw * rw)) * ring, halo = Math.exp(-((r - R) * (r - R)) / (2 * (rw * 9) ** 2)) * ring * 0.18;
                cr = 255 - (255 - cr) * (1 - 0.96 * rg - 0.5 * halo); cg = 255 - (255 - cg) * (1 - 0.78 * rg - 0.4 * halo); cb = 255 - (255 - cb) * (1 - 0.45 * rg - 0.2 * halo);
            }
            d[i] = mix(src[i], cr, I); d[i + 1] = mix(src[i + 1], cg, I); d[i + 2] = mix(src[i + 2], cb, I);
        }
    }
    // ---------- cut-out image ----------
    const assetCache = new Map();
    function assetPixels(image, tw) {
        const nw = image.naturalWidth || image.width, nh = image.naturalHeight || image.height;
        const cw = Math.max(2, Math.min(nw, Math.ceil(tw), 8192)), ch = Math.max(2, Math.round(nh * cw / nw));
        const key = identity(image) + '/' + cw;
        if (assetCache.has(key)) return assetCache.get(key);
        const c = canvas(cw, ch), g = ctx2d(c);
        g.imageSmoothingQuality = 'high';
        g.drawImage(image, 0, 0, cw, ch);
        const data = g.getImageData(0, 0, cw, ch).data;
        c.width = c.height = 1;
        return remember(assetCache, key, { w: cw, h: ch, data, L: lumField(data, cw, ch) }, 4);
    }
    const toYcc = (r, g, b) => [0.299 * r + 0.587 * g + 0.114 * b, -0.1687 * r - 0.3313 * g + 0.5 * b, 0.5 * r - 0.4187 * g - 0.0813 * b];
    function blendC(mode, cb, cs) {
        if (mode === 'screen') return cb + cs - cb * cs;
        if (mode === 'add') return Math.min(1, cb + cs);
        if (mode === 'multiply') return cb * cs;
        if (mode === 'overlay') return cb < 0.5 ? 2 * cb * cs : 1 - 2 * (1 - cb) * (1 - cs);
        if (mode === 'soft') return cs < 0.5 ? cb - (1 - 2 * cs) * cb * (1 - cb) : cb + (2 * cs - 1) * ((cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb)) - cb);
        return cs;
    }
    function image(d, w, h, s, env, layer) {
        const asset = env.assets?.get(layer.asset);
        if (!asset?.image) return;
        const nw = asset.image.naturalWidth || asset.image.width, nh = asset.image.naturalHeight || asset.image.height;
        const dw = (s.size / 100) * w, dh = dw * nh / nw, A = assetPixels(asset.image, dw), sw = A.w, sh = A.h;
        // Key: soft threshold, then snap the matte to the cut-out's own edges (guided filter).
        const thr = s.threshold / 100, soft = 0.01 + (s.softness / 100) * 0.3, n = sw * sh, alpha = new Float32Array(n);
        for (let p = 0; p < n; p++) {
            const l = A.L[p], al = A.data[4 * p + 3] / 255;
            const k = s.key === 'luma' ? smooth(thr - soft, thr + soft, l) : s.key === 'dark' ? 1 - smooth(1 - thr - soft, 1 - thr + soft, l) : 1;
            alpha[p] = k * al;
        }
        let matte = alpha;
        if (s.key !== 'none') {
            const q = guided(A.L, alpha, sw, sh, Math.max(1, Math.round(Math.max(sw, sh) / 500)), 0.002);
            matte = Float32Array.from(q, (v, i) => clamp(mix(alpha[i], v, 0.7)));
        }
        const rimField = s.rim > 0 ? gauss(matte, sw, sh, Math.max(1, Math.max(sw, sh) * 0.006)) : null;
        const ft = (s.feather / 100) * 0.5, ang = (s.rotate * Math.PI) / 180, ca = Math.cos(ang), sa = Math.sin(ang);
        const cx = (s.x / 100) * w, cy = (s.y / 100) * h, op = s.intensity / 100, belong = s.belong / 100;
        const hx = (Math.abs(dw * ca) + Math.abs(dh * sa)) / 2, hy = (Math.abs(dw * sa) + Math.abs(dh * ca)) / 2;
        const x0 = Math.max(0, Math.floor(cx - hx)), x1 = Math.min(w - 1, Math.ceil(cx + hx)), y0 = Math.max(0, Math.floor(cy - hy)), y1 = Math.min(h - 1, Math.ceil(cy + hy));
        if (x1 < x0 || y1 < y0) return;
        const mapUV = (x, y, out) => {
            const rx = x + 0.5 - cx, ry = y + 0.5 - cy;
            let u = (rx * ca + ry * sa) / dw + 0.5, v = (-rx * sa + ry * ca) / dh + 0.5;
            if (s.mirror === 'h') u = 1 - u;
            if (s.mirror === 'v') v = 1 - v;
            out[0] = u; out[1] = v;
            return out;
        };
        // Belong: Reinhard-style transfer of mean and spread (in YCbCr) from the plate underneath.
        let tr = null;
        if (belong > 0) {
            const ps = [0, 0, 0], ps2 = [0, 0, 0], is = [0, 0, 0], is2 = [0, 0, 0];
            let pw = 0, iw = 0;
            const uv = [0, 0], c = [0, 0, 0, 0], step = Math.max(1, Math.round(Math.max(x1 - x0, y1 - y0) / 160));
            for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
                mapUV(x, y, uv);
                if (uv[0] < 0 || uv[0] > 1 || uv[1] < 0 || uv[1] > 1) continue;
                const m = sampleF(matte, sw, sh, uv[0] * sw - 0.5, uv[1] * sh - 0.5);
                const i = 4 * (y * w + x), dyc = toYcc(d[i], d[i + 1], d[i + 2]), wp = d[i + 3] / 255;
                sampleRGBA(A.data, sw, sh, uv[0] * sw - 0.5, uv[1] * sh - 0.5, c);
                const syc = toYcc(c[0], c[1], c[2]);
                for (let k = 0; k < 3; k++) { ps[k] += dyc[k] * wp; ps2[k] += dyc[k] * dyc[k] * wp; is[k] += syc[k] * m; is2[k] += syc[k] * syc[k] * m; }
                pw += wp; iw += m;
            }
            if (pw > 4 && iw > 4) {
                tr = [0, 1, 2].map((k) => {
                    const pm = ps[k] / pw, im = is[k] / iw, psd = Math.sqrt(Math.max(1, ps2[k] / pw - pm * pm)), isd = Math.sqrt(Math.max(1, is2[k] / iw - im * im));
                    return { pm, im, g: clamp(psd / isd, 0.35, 2.5) };
                });
            }
        }
        const uv = [0, 0], c = [0, 0, 0, 0], rimAmt = s.rim / 100;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            mapUV(x, y, uv);
            const u = uv[0], v = uv[1];
            if (u < 0 || u > 1 || v < 0 || v > 1) continue;
            let fa = 1;
            if (ft > 0) fa = smooth(0, ft, u) * smooth(0, ft, 1 - u) * smooth(0, ft * dw / dh, v) * smooth(0, ft * dw / dh, 1 - v);
            const sx = u * sw - 0.5, sy = v * sh - 0.5, m = sampleF(matte, sw, sh, sx, sy) * fa;
            const sa_ = m * op;
            if (sa_ <= 0.002) continue;
            sampleRGBA(A.data, sw, sh, sx, sy, c);
            let r = c[0], g = c[1], b = c[2];
            if (tr) {
                const yc = toYcc(r, g, b);
                for (let k = 0; k < 3; k++) { const t = tr[k], amt = k === 0 ? belong * 0.65 : belong; yc[k] = mix(yc[k], (yc[k] - t.im) * t.g + t.pm, amt); }
                r = yc[0] + 1.402 * yc[2]; g = yc[0] - 0.344136 * yc[1] - 0.714136 * yc[2]; b = yc[0] + 1.772 * yc[1];
            }
            if (rimField) {
                const rim = clamp((m - sampleF(rimField, sw, sh, sx, sy)) * 3.2) * rimAmt;
                r = mix(r, 252, rim); g = mix(g, 250, rim); b = mix(b, 242, rim);
            }
            const i = 4 * (y * w + x), da = d[i + 3] / 255;
            const cs = [clamp(r / 255), clamp(g / 255), clamp(b / 255)];
            const oa = sa_ + da * (1 - sa_);
            for (let k = 0; k < 3; k++) {
                const cb = d[i + k] / 255, bl = (1 - da) * cs[k] + da * blendC(s.blend, cb, cs[k]);
                d[i + k] = Math.round(255 * ((bl * sa_ + cb * da * (1 - sa_)) / (oa || 1)));
            }
            d[i + 3] = Math.round(255 * oa);
        }
    }

    // ---------- primordial colony ----------
    function colonyBuild(layer, env, field) {
        const s = layer.settings, a = env.analysis, pf = plateField(env.plate);
        let food, fw, fh;
        if (s.food === 'depth') { food = a.depth; fw = a.w; fh = a.h; }
        else if (s.food === 'subject') { food = Float32Array.from(a.subject, (v) => clamp(v * 1.38)); fw = a.w; fh = a.h; }
        else { food = pf.L; fw = pf.w; fh = pf.h; }
        const mask = field ? (u, v) => sampleF(field.m, field.w, field.h, u * field.w - 0.5, v * field.h - 0.5) : null;
        const aspect = (env.plate.naturalWidth || env.plate.width) / (env.plate.naturalHeight || env.plate.height);
        const { intensity, style, age, steps, ...grow } = s;
        const key = JSON.stringify([layer.id, grow, hasRegion(layer) ? layer.region : null, identity(env.plate), s.food === 'depth' ? identity(a.depth) : 0]);
        return { key, make: () => Colony.create({ food, fw, fh, mask, aspect, seed: (seedOf(layer.id) ^ Math.imul(s.variant + 1, 2654435761)) >>> 0, s }) };
    }
    async function colony(d, w, h, s, env, layer, field) {
        const e = await Colony.state(layer, env, colonyBuild(layer, env, field), !!env.exporting);
        if (!e.world || !e.world.cells.length) return;
        const sample = (sp) => {
            const cl = e.world.cells.find((c) => c.species === sp && c.strands.length) || e.world.cells[0];
            const ring = cl.strands[0] || [];
            let mx = 0, my = 0;
            for (const b of ring) { mx += e.world.x[b]; my += e.world.y[b]; }
            const k = w / e.world.W, px = clamp(Math.round((mx / (ring.length || 1)) * k), 0, w - 1), py = clamp(Math.round((my / (ring.length || 1)) * k), 0, h - 1), i = 4 * (py * w + px);
            return [d[i] || 200, d[i + 1] || 190, d[i + 2] || 160];
        };
        const c = Colony.render(e, w, h, s.style, sample), lay = c.getContext('2d').getImageData(0, 0, w, h).data;
        c.width = c.height = 1;
        const op = s.intensity / 100;
        for (let i = 0; i < d.length; i += 4) {
            const sa = (lay[i + 3] / 255) * op;
            if (sa <= 0) continue;
            const da = d[i + 3] / 255, oa = sa + da * (1 - sa);
            for (let k = 0; k < 3; k++) d[i + k] = (lay[i + k] * sa + d[i + k] * da * (1 - sa)) / (oa || 1);
            d[i + 3] = 255 * oa;
        }
    }

    const runners = { engrave, darkfield, marble, invent, optics, print, attention, image, colony };
    // Apply one layer to a full straight-alpha frame in place.
    function run(layer, frame, env) {
        const { width: w, height: h, data: d } = frame;
        const field = regionField(layer, env);
        if (layer.mode === 'invent') { runners.invent(d, w, h, layer.settings, env, layer, field); return; }
        if (layer.mode === 'colony') return colony(d, w, h, layer.settings, env, layer, field);
        const before = field ? d.slice() : null;
        // Interactive GPU preview acceleration (4K in <40ms); full-res export stays bit-identical CPU!
        const gpu = window.TorusTreatmentsGL;
        const isPreview = env && env.plate && (w < (env.plate.naturalWidth || env.plate.width) || !env.exporting);
        if (isPreview && gpu?.enabled && gpu.supported(layer.mode) && !env?.forceCPU) {
            const tmp = canvas(w, h);
            ctx2d(tmp).putImageData(frame, 0, 0);
            const salt = seedOf(layer.id) & 0xffff;
            const vort = [];
            if (layer.mode === 'marble' && layer.settings.focus > 0) {
                const seed = seedOf(layer.id), rnd = (k) => hash(seed & 0xffff, k, 31), side = Math.min(w, h);
                for (let k = 0; k < 2; k++) vort.push({ x: (0.2 + 0.6 * rnd(k)) * w, y: (0.2 + 0.6 * rnd(k + 9)) * h, g: (rnd(k + 20) > 0.5 ? 1 : -1) * (layer.settings.focus / 100) * 2.6, rc: side * (0.08 + 0.1 * rnd(k + 30)) });
            }
            const outC = gpu.runGPU(layer.mode, tmp, layer.settings, salt, vort);
            if (outC) {
                const gOut = canvas(w, h), gCtx = ctx2d(gOut);
                gCtx.drawImage(outC, 0, 0);
                d.set(gCtx.getImageData(0, 0, w, h).data);
                tmp.width = tmp.height = gOut.width = gOut.height = 1;
                if (field) finishRegion(layer, before, d, w, h, field);
                return;
            }
            tmp.width = tmp.height = 1;
        }
        runners[layer.mode](d, w, h, layer.settings, env, layer);
        if (field) finishRegion(layer, before, d, w, h, field);
    }
    // Region preview for the viewport overlay (0..1 at region resolution).
    function regionPreview(layer, env) {
        const f = regionField(layer, env);
        if (f) return f;
        const pf = plateField(env.plate);
        return { w: pf.w, h: pf.h, m: new Float32Array(pf.w * pf.h).fill(1) };
    }
    function valueAt(layer, env, x, y) {
        const pf = plateField(env.plate), v = regionValues({ ...layer.region }, env, pf.w, pf.h);
        return sampleF(v, pf.w, pf.h, x * pf.w - 0.5, y * pf.h - 0.5);
    }

    // ---------- alignment diagnostics ----------
    // Guide §8 and §11: empty dark areas, broad clipping, value hierarchy. Diagnostics, not a score.
    function diagnose(c) {
        const [w, h] = dims(c.width, c.height, 320), t = canvas(w, h), g = ctx2d(t);
        g.drawImage(c, 0, 0, w, h);
        const d = g.getImageData(0, 0, w, h).data, L = lumField(d, w, h), r = Math.max(2, Math.round(w / 40));
        const m = boxBlur(L, w, h, r), L2 = Float32Array.from(L, (v) => v * v), m2 = boxBlur(L2, w, h, r);
        const empty = new Float32Array(w * h), clip = new Float32Array(w * h);
        let ne = 0, nc = 0, nv = 0;
        for (let p = 0; p < L.length; p++) {
            const a = d[4 * p + 3] / 255;
            if (a < 0.1) continue;
            nv++;
            const sd = Math.sqrt(Math.max(0, m2[p] - m[p] * m[p]));
            empty[p] = smooth(0.16, 0.08, m[p]) * smooth(0.05, 0.02, sd);
            if (empty[p] > 0.5) ne++;
            const mx = Math.max(d[4 * p], d[4 * p + 1], d[4 * p + 2]);
            clip[p] = mx >= 252 ? 1 : 0;
        }
        const clipBroad = boxBlur(clip, w, h, Math.max(1, r >> 1));
        for (let p = 0; p < L.length; p++) { clip[p] = clipBroad[p] > 0.85 ? 1 : 0; nc += clip[p]; }
        return { w, h, L, empty, clip, emptyShare: ne / Math.max(1, nv), clipShare: nc / Math.max(1, nv) };
    }

    // Other modules add layer modes here (gfx.js: Morphogenesis's GPU effects).
    function register(mode, preset, runner) { presets[mode] = preset; own.add(mode); runners[mode] = runner; }
    return { register, presets, colonyVersion: (layer) => (layer.mode === 'colony' ? Colony.version(layer.id) : 0), isOwn: (mode) => own.has(mode), regionDefault, readRegion, hasRegion, regionField, finishRegion, run, regionPreview, valueAt, diagnose, sources: REGION_SOURCES, seams: Object.keys(SEAMS), validStroke };
})();
