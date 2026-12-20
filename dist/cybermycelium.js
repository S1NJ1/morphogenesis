/* Torus Labs — Live Cybermycelium (cybermycelium.js)
   Footage-guided living fungal-circuit organism shared across Texture Lab (Grow layer)
   and Morphogenesis (live frame-memory & beat-reactive overlay).
   Matches Torus FX AE Cybermycelium plugin: Murray's-law tapering, anastomosis,
   bioluminescent traveling data-spores, glowing junction nodes, 100% deterministic. */
window.TorusCybermycelium = (() => {
    'use strict';

    const clamp = (x, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x);
    const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0 || 1e-6)); return t * t * (3 - 2 * t); };

    function makeRNG(seed) {
        let s = (seed >>> 0) || 7;
        return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
    }

    const netCache = new Map();

    // Extract 160x90 attraction field from RGBA ImageData
    function buildField(rgba, w, h, growAlong = 'edges') {
        const FW = 160, FH = 90, field = new Float32Array(FW * FH);
        const lumAt = (x, y) => {
            const cx = Math.max(0, Math.min(w - 1, x)), cy = Math.max(0, Math.min(h - 1, y));
            const o = 4 * (cy * w + cx);
            return (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255;
        };
        const step = Math.max(2, Math.round(h / 180));
        let hash = 2166136261;
        for (let fy = 0; fy < FH; fy++) {
            const sy = Math.floor(((fy + 0.5) / FH) * h);
            for (let fx = 0; fx < FW; fx++) {
                const sx = Math.floor(((fx + 0.5) / FW) * w);
                let v = 0.5;
                if (growAlong === 'edges') {
                    const gx = lumAt(sx + step, sy) - lumAt(sx - step, sy);
                    const gy = lumAt(sx, sy + step) - lumAt(sx, sy - step);
                    v = clamp(Math.hypot(gx, gy) * 3.5);
                } else if (growAlong === 'lights') {
                    v = smooth(0.25, 0.90, lumAt(sx, sy));
                } else if (growAlong === 'shadows') {
                    v = 1 - smooth(0.05, 0.65, lumAt(sx, sy));
                }
                field[fy * FW + fx] = v;
                if (((fx | fy) & 3) === 0) hash = Math.imul(hash ^ Math.round(v * 32), 16777619);
            }
        }
        return { field, FW, FH, hash: hash >>> 0 };
    }

    function growNetwork(fieldObj, aspect, opts = {}) {
        const {
            model = 'torus',
            density = 0.60,
            branching = 0.60,
            guidance = 0.80,
            originX = 0.5,
            originY = 0.55,
            seed = 7,
        } = opts;

        const key = `${model}|${Math.round(density*20)}|${Math.round(branching*20)}|${Math.round(guidance*20)}|${Math.round(originX*40)}|${Math.round(originY*40)}|${seed}|${fieldObj.hash}`;
        if (netCache.has(key)) return netCache.get(key);

        const { field, FW, FH } = fieldObj;
        const rng = makeRNG(seed * 747796405 + 2891336453);
        const isCircuit = (model === 'circuit');
        const visited = new Uint8Array(FW * FH);
        const sampleF = (u, v) => field[Math.max(0, Math.min(FH - 1, Math.floor(v * FH))) * FW + Math.max(0, Math.min(FW - 1, Math.floor(u * FW)))];
        const idxOf = (u, v) => Math.max(0, Math.min(FH - 1, Math.floor(v * FH))) * FW + Math.max(0, Math.min(FW - 1, Math.floor(u * FW)));

        const tips = [];
        const roots = 4 + Math.floor(density * 5);
        for (let i = 0; i < roots; i++) {
            let a = (i / roots) * Math.PI * 2 + (rng() - 0.5) * 0.45;
            if (isCircuit) a = Math.round(a / (Math.PI * 0.25)) * (Math.PI * 0.25);
            tips.push({ x: originX, y: originY, ang: a, dist: 0, birth: 0, radius: 1.0, gen: 0, age: 0 });
        }

        if (guidance > 0.15) {
            const colonies = 2 + Math.floor(density * 4);
            for (let c = 0; c < colonies; c++) {
                let bestV = -1, bx = 0.5, by = 0.5;
                for (let k = 0; k < 26; k++) {
                    const tu = 0.08 + 0.84 * rng(), tv = 0.08 + 0.84 * rng();
                    const fv = sampleF(tu, tv);
                    if (fv > bestV) { bestV = fv; bx = tu; by = tv; }
                }
                if (bestV > 0.12) {
                    const arms = 3 + Math.floor(rng() * 3);
                    const b0 = 0.06 + 0.18 * (c / colonies);
                    for (let a = 0; a < arms; a++) {
                        let ang = (a / arms) * Math.PI * 2 + rng() * 0.6;
                        if (isCircuit) ang = Math.round(ang / (Math.PI * 0.25)) * (Math.PI * 0.25);
                        tips.push({ x: bx, y: by, ang, dist: 0, birth: b0, radius: 0.85, gen: 0, age: 0 });
                    }
                }
            }
        }

        const segs = [];
        const maxSegs = Math.floor(650 + 2100 * density);
        const step = 0.012, invA = 1 / Math.max(0.25, aspect);

        for (let iter = 0; iter < maxSegs * 2 && tips.length && segs.length < maxSegs; iter++) {
            const idx = iter % tips.length;
            const t = tips[idx];
            let bestAng = t.ang, bestScore = -1e9;
            const probes = isCircuit ? 3 : 5;
            const spread = isCircuit ? Math.PI * 0.25 : 0.58;

            for (let pr = 0; pr < probes; pr++) {
                const frac = probes > 1 ? (pr / (probes - 1) - 0.5) * 2 : 0;
                let ca = t.ang + frac * spread;
                if (isCircuit) ca = Math.round(ca / (Math.PI * 0.25)) * (Math.PI * 0.25);
                const nu = t.x + Math.cos(ca) * step * invA * 1.8;
                const nv = t.y + Math.sin(ca) * step * 1.8;
                if (nu < 0.01 || nu > 0.99 || nv < 0.01 || nv > 0.99) continue;
                const fv = sampleF(nu, nv);
                const vis = visited[idxOf(nu, nv)];
                const score = fv * (1.6 * guidance) + (1 - Math.abs(frac) * 0.35) * 0.45 - (vis ? 0.55 * Math.min(vis, 4) : 0) + (rng() - 0.5) * (isCircuit ? 0.15 : 0.42);
                if (score > bestScore) { bestScore = score; bestAng = ca; }
            }

            const nx = t.x + Math.cos(bestAng) * step * invA;
            const ny = t.y + Math.sin(bestAng) * step;
            if (nx < 0.005 || nx > 0.995 || ny < 0.005 || ny > 0.995 || t.age > 90 || t.radius < 0.16) {
                if (segs.length) segs[segs.length - 1].flag = 2;
                tips.splice(idx, 1);
                continue;
            }
            const nextBirth = Math.min(0.99, t.birth + 0.014 + 0.006 * t.gen);
            let flag = 0;
            if (t.age > 3 && tips.length < 220 && t.gen < 5 && rng() < (0.045 + 0.13 * branching) * (0.65 + 0.65 * sampleF(nx, ny))) {
                const dir = rng() < 0.5 ? 1 : -1;
                const ba = bestAng + dir * (isCircuit ? Math.PI * 0.25 : (0.42 + 0.38 * rng()));
                tips.push({ x: nx, y: ny, ang: ba, dist: t.dist + step, birth: nextBirth, radius: t.radius * 0.76, gen: t.gen + 1, age: 0 });
                flag = 1;
            }
            segs.push({ x0: t.x, y0: t.y, x1: nx, y1: ny, r: t.radius, birth: nextBirth, dist: t.dist, flag });
            const vi = idxOf(nx, ny);
            visited[vi] = Math.min(255, visited[vi] + 1);
            t.x = nx; t.y = ny; t.ang = bestAng; t.dist += step; t.birth = nextBirth; t.radius *= 0.986; t.age++;
            if (t.age > 10 && visited[vi] >= 3 && rng() < 0.45) { segs[segs.length - 1].flag = 1; tips.splice(idx, 1); }
        }

        let maxB = 0.01;
        for (const s of segs) if (s.birth > maxB) maxB = s.birth;
        for (const s of segs) s.birth = clamp(s.birth / maxB);

        if (netCache.size > 12) netCache.delete(netCache.keys().next().value);
        netCache.set(key, segs);
        return segs;
    }

    // Render Cybermycelium onto a transparent RGBA canvas (w x h)
    function renderCanvas(segs, w, h, opts = {}) {
        const {
            growth = 0.85,
            thickness = 2.2,
            pulseTime = 0,
            pulseGlow = 0.85,
            beatBoost = 0,
            veinColor = '#5ce6d6',
            sporeColor = '#f5df98',
        } = opts;

        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d');
        g.clearRect(0, 0, w, h);
        const pxScale = h / 1080;
        const baseW = Math.max(0.75, thickness * pxScale);

        g.lineCap = 'round';
        // Pass 1: Rich bioluminescent halo
        g.globalCompositeOperation = 'lighter';
        g.strokeStyle = veinColor;
        g.globalAlpha = 0.42 + 0.18 * beatBoost;
        for (const s of segs) {
            if (s.birth > growth) continue;
            const vis = smooth(s.birth, Math.min(1, s.birth + 0.045), growth);
            const x0 = s.x0 * w, y0 = s.y0 * h;
            const x1 = x0 + (s.x1 * w - x0) * vis, y1 = y0 + (s.y1 * h - y0) * vis;
            g.lineWidth = Math.max(2.0, baseW * s.r * 4.4);
            g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
        }
        // Pass 2: Crisp glowing filament core
        g.globalAlpha = 0.96;
        for (const s of segs) {
            if (s.birth > growth) continue;
            const vis = smooth(s.birth, Math.min(1, s.birth + 0.045), growth);
            const x0 = s.x0 * w, y0 = s.y0 * h;
            const x1 = x0 + (s.x1 * w - x0) * vis, y1 = y0 + (s.y1 * h - y0) * vis;
            g.lineWidth = Math.max(1.0, baseW * s.r * 1.25);
            g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
        }
        // Pass 3: Traveling bioluminescent data-spores & fruiting junction nodes
        g.fillStyle = sporeColor;
        for (const s of segs) {
            if (s.birth > growth) continue;
            const vis = smooth(s.birth, Math.min(1, s.birth + 0.045), growth);
            const x0 = s.x0 * w, y0 = s.y0 * h;
            const x1 = x0 + (s.x1 * w - x0) * vis, y1 = y0 + (s.y1 * h - y0) * vis;
            if (s.flag > 0) {
                const nr = Math.max(1.6, baseW * s.r * (s.flag === 2 ? 2.2 : 1.7));
                g.globalAlpha = 0.95 * vis;
                g.beginPath(); g.arc(x1, y1, nr, 0, Math.PI * 2); g.fill();
            }
            const wave = ((s.dist * 5.2 - pulseTime * 0.45) % 1 + 1) % 1;
            const pk = Math.exp(-Math.pow((wave - 0.5) / 0.08, 2)) * (pulseGlow + beatBoost * 0.8);
            if (pk > 0.15) {
                g.globalAlpha = clamp(pk * 0.95 * vis);
                g.beginPath(); g.arc((x0 + x1) * 0.5, (y0 + y1) * 0.5, Math.max(1.6, baseW * s.r * 1.9), 0, Math.PI * 2); g.fill();
            }
        }
        return c;
    }

    // Register as a first-class Grow layer in Texture Lab!
    if (window.Treatments && window.Treatments.register) {
        window.Treatments.register('cybermycelium', {
            name: 'Cybermycelium',
            group: 'Grow',
            detail: 'Living bioluminescent fungal-circuit network guided by edges, lights or shadows. Matches the Torus FX After Effects plugin.',
            choices: {
                style: [['torus', 'Organic bio-mycelium'], ['circuit', 'Cyber-circuit hybrid']],
                along: [['edges', 'Edges & contours'], ['lights', 'Bright highlights'], ['shadows', 'Shadows / crevices'], ['all', 'Everywhere']],
                palette: [['biolume', 'Biolume cyan-gold'], ['gold', 'Golden root'], ['neural', 'Neural jade'], ['abyss', 'Abyssal indigo']],
            },
            fields: [
                ['growth', 'Growth evolution'],
                ['density', 'Network density'],
                ['branching', 'Branching'],
                ['scale', 'Filament width'],
                ['guidance', 'Footage attraction'],
            ],
            defaults: { intensity: 95, growth: 88, density: 76, branching: 68, scale: 48, guidance: 82, style: 'torus', along: 'edges', palette: 'biolume' },
        }, (d, w, h, s, env, layer) => {
            const palMap = {
                biolume: ['#5ce6d6', '#f5df98'],
                gold: ['#e8c270', '#fff6de'],
                neural: ['#8cebbe', '#ebf5e1'],
                abyss: ['#4691f5', '#73f8eb'],
            };
            const [veinColor, sporeColor] = palMap[s.palette] || palMap.biolume;
            const fObj = buildField(d, w, h, s.along || 'edges');
            let seed = 7;
            if (layer?.id) { let h0 = 2166136261; for (const ch of String(layer.id)) h0 = Math.imul(h0 ^ ch.charCodeAt(0), 16777619); seed = (h0 >>> 0) % 9999 + 1; }
            const segs = growNetwork(fObj, w / Math.max(1, h), {
                model: s.style || 'torus',
                density: (s.density ?? 76) / 100,
                branching: (s.branching ?? 68) / 100,
                guidance: (s.guidance ?? 82) / 100,
                seed,
            });
            const ov = renderCanvas(segs, w, h, {
                growth: (s.growth ?? 88) / 100,
                thickness: 1.0 + ((s.scale ?? 48) / 100) * 5.8,
                veinColor, sporeColor,
            });
            const lay = ov.getContext('2d').getImageData(0, 0, w, h).data;
            ov.width = ov.height = 1;
            const op = ((s.intensity ?? 95) / 100) * 1.45;
            for (let i = 0; i < d.length; i += 4) {
                const a = (lay[i + 3] / 255) * op;
                if (a <= 0) continue;
                d[i]     = Math.min(255, d[i]     + lay[i] * op);
                d[i + 1] = Math.min(255, d[i + 1] + lay[i + 1] * op);
                d[i + 2] = Math.min(255, d[i + 2] + lay[i + 2] * op);
                d[i + 3] = Math.max(d[i + 3], Math.round(a * 255));
            }
        });
    }

    return { buildField, growNetwork, renderCanvas };
})();
