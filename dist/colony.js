/* Primordial colony: a particle-based living layer.
   Beads (particles) are linked into spring chains: cell walls are 1–3 parallel
   closed strands joined by rungs (lamellae), hairs are open chains. Each cell
   runs an energy budget: it feeds on the plate (light, prominence or depth),
   pays metabolism for every bead, grows its walls by inserting beads where they
   bend most (differential growth: walls outgrow their area and fold), divides by
   pinching a contractile seam, and dies into debris that others can eat.
   Offspring inherit a small genome with mutation; enough drift founds a species.
   The simulation is deterministic (seeded, fixed order), so preview and export
   of the same settings agree; studies store settings, not particles. */
window.Colony = (() => {
    'use strict';
    const clamp = (x, lo = 0, hi = 1) => (x < lo ? lo : x > hi ? hi : x);
    function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
    const WALL = 0, INNER = 1, HAIR = 2, CYTO = 3, DEBRIS = 4;
    const R = 1.0, D0 = 1.75, CONTACT = 2.3, GAP = 2.35; // bead radius, chain spacing and contact distance (plate width = 1000 units)
    const MAX = 36000, STEPS = 1600;

    // ---------- world ----------
    function create(opts) {
        const { food: foodSrc, fw, fh, mask, aspect, seed, s } = opts;
        const W = 1000, H = 1000 / aspect, rand = rng(seed);
        const x = new Float32Array(MAX), y = new Float32Array(MAX), px = new Float32Array(MAX), py = new Float32Array(MAX);
        const type = new Uint8Array(MAX), alive = new Uint8Array(MAX), cellOf = new Int32Array(MAX).fill(-1), life = new Float32Array(MAX), rpos = new Int32Array(MAX).fill(-1), rlen = new Int32Array(MAX);
        const free = [];
        let top = 0, count = 0;
        function bead(bx, by, t, c) {
            const i = free.length ? free.pop() : top < MAX ? top++ : -1;
            if (i < 0) return -1;
            x[i] = px[i] = bx; y[i] = py[i] = by; type[i] = t; alive[i] = 1; cellOf[i] = c; life[i] = 0; rpos[i] = -1; count++;
            return i;
        }
        function kill(i) { if (!alive[i]) return; alive[i] = 0; cellOf[i] = -1; rpos[i] = -1; free.push(i); count--; }
        // Food grid from the plate, regenerating toward its source.
        const gw = 220, gh = Math.max(8, Math.round(220 / aspect)), food = new Float32Array(gw * gh), base = new Float32Array(gw * gh);
        for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
            const fx = Math.min(fw - 1, Math.floor((gx + 0.5) / gw * fw)), fy = Math.min(fh - 1, Math.floor((gy + 0.5) / gh * fh));
            const m = mask ? mask(gx / gw, gy / gh) : 1;
            base[gy * gw + gx] = food[gy * gw + gx] = Math.max(0, foodSrc[fy * fw + fx] * m) || 0;
        }
        const gi = (bx, by) => Math.min(gh - 1, Math.max(0, Math.floor(by / H * gh))) * gw + Math.min(gw - 1, Math.max(0, Math.floor(bx / W * gw)));
        // A placed target emits a pheromone that species follow or avoid by taste.
        let targetField = null;
        if (s.origin && Number.isFinite(s.origin.x)) {
            targetField = new Float32Array(gw * gh);
            const tx = s.origin.x * W, ty = s.origin.y * H;
            for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) targetField[gy * gw + gx] = Math.exp(-Math.hypot((gx + 0.5) / gw * W - tx, (gy + 0.5) / gh * H - ty) / (0.28 * W));
        }
        const world = { W, H, x, y, px, py, type, alive, cellOf, life, rpos, rlen, contacts: [], eats: [], prey: new Uint8Array(81), trail: new Float32Array(gw * gh), target: targetField, cells: [], species: [], step: 0, rand, food, gw, gh, gi, bead, kill, get count() { return count; }, get top() { return top; }, s };
        // Founders: sample positions weighted by food inside the region.
        const founders = Math.round(4 + s.seeds * 0.32), cdf = new Float64Array(gw * gh);
        let acc = 0;
        for (let k = 0; k < cdf.length; k++) { acc += Math.pow(base[k], 2.2) + 1e-6; cdf[k] = acc; }
        const baseGenome = { size: 7 + s.size * 0.2, strands: Number(s.walls) || 2, hair: s.hair / 100, grow: 0.6 + s.feed / 100, motility: 0.4, turgor: 0.62, stiff: 0.05, nest: (s.nest ?? 40) / 100, taste: 0.6, hue: 0 };
        for (let f = 0; f < founders; f++) {
            const t = rand() * acc;
            let lo = 0, hi = cdf.length - 1;
            while (lo < hi) { const mid = (lo + hi) >> 1; if (cdf[mid] < t) lo = mid + 1; else hi = mid; }
            const cx = ((lo % gw) + rand()) / gw * W, cy = ((Math.floor(lo / gw)) + rand()) / gh * H;
            const sp = f % Math.max(1, Math.round(1 + s.mutation / 25));
            if (!world.species[sp]) {
                // Habits: folding species (low turgor, stiff lamellae, divide late) and budding ones.
                const fold = sp % 2 === 0, g0 = mutate(baseGenome, rand, 0.35, sp);
                world.species[sp] = { id: sp, founder: { ...g0, turgor: fold ? 0.36 + rand() * 0.1 : 0.62 + rand() * 0.18, stiff: fold ? 0.09 + rand() * 0.04 : 0.03 + rand() * 0.03, nest: clamp(g0.nest * (fold ? 0.6 : 1.4)), taste: fold ? 0.9 : rand() * 1.6 - 0.6 }, parent: -1 };
                relate(world, sp, rand);
            }
            spawnCell(world, cx, cy, mutate(world.species[sp].founder, rand, 0.08, sp), sp, 1.5);
        }
        return world;
    }
    // Who eats whom: each species preys on some others (asymmetric), set when it appears.
    function relate(world, sp, rand) {
        const p = world.s.predation ?? 35;
        for (let o = 0; o < 9; o++) if (o !== sp) {
            if (rand() < p / 100) world.prey[sp * 9 + o] = 1;
            if (rand() < p / 160 && !world.prey[sp * 9 + o]) world.prey[o * 9 + sp] = 1;
        }
    }
    function mutate(g, rand, amount, hue) {
        const j = () => 1 + (rand() - 0.5) * 2 * amount;
        return { size: clamp(g.size * j(), 4, 40), strands: g.strands, hair: clamp(g.hair * j() + (rand() - 0.5) * amount * 0.2), grow: clamp(g.grow * j(), 0.2, 2.5), motility: clamp(g.motility * j(), 0, 1.5), turgor: clamp((g.turgor ?? 0.62) * j(), 0.34, 0.9), stiff: clamp((g.stiff ?? 0.05) * j(), 0.02, 0.14), nest: clamp((g.nest ?? 0) * j(), 0, 1), taste: clamp((g.taste ?? 0) + (rand() - 0.5) * amount, -1, 1), hue: hue ?? g.hue };
    }
    function spawnCell(world, cx, cy, genome, species, energy) {
        const c = { id: world.cells.length, strands: [], rest: [], hairs: [], cyto: [], genome, species, energy, alive: true, age: 0, heading: world.rand() * Math.PI * 2, area0: 0, host: -1, nested: 0 };
        const n = Math.max(10, Math.round((2 * Math.PI * genome.size) / D0));
        for (let st = 0; st < genome.strands; st++) {
            const rad = genome.size - st * GAP, ring = [], rest = [];
            for (let k = 0; k < n; k++) {
                const a = (k / n) * Math.PI * 2;
                const b = world.bead(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, st === 0 ? WALL : INNER, c.id);
                if (b < 0) return null;
                ring.push(b); rest.push((2 * Math.PI * rad) / n);
            }
            c.strands.push(ring); c.rest.push(rest);
        }
        const inner = genome.size - genome.strands * GAP, fill = Math.round((Math.PI * inner * inner) / (CONTACT * CONTACT * 1.1));
        for (let k = 0; k < fill; k++) {
            const a = world.rand() * Math.PI * 2, r = Math.sqrt(world.rand()) * inner * 0.85;
            const b = world.bead(cx + Math.cos(a) * r, cy + Math.sin(a) * r, CYTO, c.id);
            if (b >= 0) c.cyto.push(b);
        }
        c.area0 = Math.PI * genome.size * genome.size;
        world.cells.push(c);
        return c;
    }

    // ---------- physics ----------
    const cellSize = CONTACT;
    function neighbours(world) {
        const { W, H, x, y, alive, top } = world;
        const cw = Math.ceil(W / cellSize) + 1, ch = Math.ceil(H / cellSize) + 1, n = cw * ch;
        if (!world.hash || world.hash.n !== n) world.hash = { n, cw, ch, head: new Int32Array(n), next: new Int32Array(MAX) };
        const h = world.hash;
        h.head.fill(-1);
        for (let i = 0; i < top; i++) {
            if (!alive[i]) continue;
            const gx = Math.min(cw - 1, Math.max(0, Math.floor(x[i] / cellSize))), gy = Math.min(ch - 1, Math.max(0, Math.floor(y[i] / cellSize)));
            const k = gy * cw + gx;
            h.next[i] = h.head[k]; h.head[k] = i;
        }
        return h;
    }
    // Each pair is visited once: own cell forward, then a half stencil of neighbours.
    const SX = [1, -1, 0, 1], SY = [0, 1, 1, 1];
    function collide(world, h) {
        const { x, y, alive, top, type, cellOf, rpos, rlen } = world, min = CONTACT, min2 = min * min, cw = h.cw, ch = h.ch, head = h.head, next = h.next;
        function pair(i, j) {
            const dx = x[j] - x[i], dy = y[j] - y[i], d2 = dx * dx + dy * dy;
            if (d2 >= min2 || d2 < 1e-9) return;
            const ci = cellOf[i];
            if (ci >= 0 && ci === cellOf[j]) {
                const pi = rpos[i], pj = rpos[j];
                if (pi >= 0 && pj >= 0) { const n = rlen[i], dp = pi > pj ? pi - pj : pj - pi; if ((dp < n - dp ? dp : n - dp) <= 2) return; }
            }
            const soft = ci >= 0 && ci === cellOf[j] && (type[i] === HAIR || type[j] === HAIR) ? 0.15 : 0.5;
            const d = Math.sqrt(d2), push = ((min - d) / d) * soft;
            x[i] -= dx * push; y[i] -= dy * push; x[j] += dx * push; y[j] += dy * push;
            if (ci !== cellOf[j]) {
                if (type[i] === WALL && type[j] === WALL && ci >= 0 && cellOf[j] >= 0) world.contacts.push(ci, cellOf[j]);
                else if (type[i] === WALL && type[j] === DEBRIS) world.eats.push(ci, j);
                else if (type[j] === WALL && type[i] === DEBRIS) world.eats.push(cellOf[j], i);
            }
        }
        for (let gy = 0; gy < ch; gy++) for (let gx = 0; gx < cw; gx++) {
            const k = gy * cw + gx;
            for (let i = head[k]; i >= 0; i = next[i]) {
                for (let j = next[i]; j >= 0; j = next[j]) pair(i, j);
                for (let o = 0; o < 4; o++) {
                    const xx = gx + SX[o], yy = gy + SY[o];
                    if (xx < 0 || xx >= cw || yy >= ch) continue;
                    for (let j = head[yy * cw + xx]; j >= 0; j = next[j]) pair(i, j);
                }
            }
        }
    }
    function dist(world, a, b, rest, k) {
        const { x, y } = world, dx = x[b] - x[a], dy = y[b] - y[a], d = Math.hypot(dx, dy) || 1e-6, c = ((d - rest) / d) * 0.5 * k;
        x[a] += dx * c; y[a] += dy * c; x[b] -= dx * c; y[b] -= dy * c;
    }
    function ringArea(world, ring) {
        const { x, y } = world;
        let a = 0;
        for (let k = 0, n = ring.length; k < n; k++) { const i = ring[k], j = ring[(k + 1) % n]; a += x[i] * y[j] - x[j] * y[i]; }
        return a / 2;
    }
    function constraints(world) {
        const { x, y } = world;
        for (const c of world.cells) {
            if (!c.alive) continue;
            const outer = c.strands[0], n = outer.length;
            for (const ring of c.strands) for (let k = 0; k < n; k++) { world.rpos[ring[k]] = k; world.rlen[ring[k]] = n; }
            for (let st = 0; st < c.strands.length; st++) {
                const ring = c.strands[st], rest = c.rest[st];
                for (let k = 0; k < n; k++) {
                    dist(world, ring[k], ring[(k + 1) % n], rest[k], 0.9);
                    if (rest[k] > (st ? D0 * 0.9 : D0)) rest[k] = Math.max(st ? D0 * 0.9 : D0, rest[k] * 0.985); // contractile seam closes
                }
                if (st) for (let k = 0; k < n; k++) dist(world, c.strands[st - 1][k], ring[k], GAP, 0.6);
                // Bending: each bead drifts toward the midpoint of its neighbours.
                for (let k = 0; k < n; k++) {
                    const a = ring[(k + n - 1) % n], b = ring[k], d = ring[(k + 1) % n], bend = c.genome.stiff;
                    x[b] += ((x[a] + x[d]) / 2 - x[b]) * bend; y[b] += ((y[a] + y[d]) / 2 - y[b]) * bend;
                }
            }
            // Turgor: hold an area that grows slower than the wall, so walls fold.
            // Turgor: a fraction of the area a circle of this wall length would hold.
            // Below 1 the wall outgrows its body and folds into lamellae.
            const area = ringArea(world, outer), per = n * D0, target = Math.max(c.area0 * 0.5, c.genome.turgor * per * per / (4 * Math.PI)), sign = area >= 0 ? 1 : -1;
            const push = clamp(((target - Math.abs(area)) / per) * 0.12, -0.4, 0.4) * sign;
            for (let k = 0; k < n; k++) {
                const a = outer[(k + n - 1) % n], b = outer[(k + 1) % n], nx = y[b] - y[a], ny = -(x[b] - x[a]), l = Math.hypot(nx, ny) || 1;
                for (const ring of c.strands) { const i = ring[k]; x[i] += (nx / l) * push; y[i] += (ny / l) * push; }
            }
            for (const hair of c.hairs) {
                for (let k = 1; k < hair.length; k++) dist(world, hair[k - 1], hair[k], D0 * 0.9, 0.8);
                for (let k = 1; k < hair.length - 1; k++) {
                    const a = hair[k - 1], b = hair[k], d = hair[k + 1];
                    x[b] += ((x[a] + x[d]) / 2 - x[b]) * 0.12; y[b] += ((y[a] + y[d]) / 2 - y[b]) * 0.12;
                }
            }
        }
    }
    function integrate(world) {
        const { x, y, px, py, alive, top, type, W, H, rand } = world;
        for (let i = 0; i < top; i++) {
            if (!alive[i]) continue;
            const damp = type[i] === DEBRIS ? 0.9 : type[i] === HAIR ? 0.86 : 0.8;
            let vx = (x[i] - px[i]) * damp, vy = (y[i] - py[i]) * damp;
            const jit = type[i] === HAIR ? 0.06 : type[i] === CYTO ? 0.05 : type[i] === DEBRIS ? 0.04 : 0.012;
            vx += (rand() - 0.5) * jit; vy += (rand() - 0.5) * jit;
            px[i] = x[i]; py[i] = y[i];
            x[i] = clamp(x[i] + vx, 1, W - 1); y[i] = clamp(y[i] + vy, 1, H - 1);
        }
    }

    // ---------- life ----------
    function curvature(world, ring, k) {
        const { x, y } = world, n = ring.length, a = ring[(k + n - 1) % n], b = ring[k], d = ring[(k + 1) % n];
        return Math.hypot((x[a] + x[d]) / 2 - x[b], (y[a] + y[d]) / 2 - y[b]);
    }
    function insert(world, c) {
        const outer = c.strands[0], n = outer.length, r = world.rand;
        // Prefer where the wall already bends (inconvergent's curvature-weighted insertion).
        let best = Math.floor(r() * n), bestScore = -1;
        for (let t = 0; t < 4; t++) { const k = Math.floor(r() * n), sc = curvature(world, outer, k) + r() * 0.2; if (sc > bestScore) { bestScore = sc; best = k; } }
        const k = best;
        for (let st = 0; st < c.strands.length; st++) {
            const ring = c.strands[st], a = ring[k], b = ring[(k + 1) % n];
            const i = world.bead((world.x[a] + world.x[b]) / 2, (world.y[a] + world.y[b]) / 2, st ? INNER : WALL, c.id);
            if (i < 0) return false;
            ring.splice(k + 1, 0, i);
            const rest = c.rest[st], half = rest[k] / 2;
            rest[k] = Math.max(half, st ? D0 * 0.9 : D0); rest.splice(k + 1, 0, st ? D0 * 0.9 : D0);
        }
        for (const hair of c.hairs) if (hair.anchorIndex > k) hair.anchorIndex++;
        return true;
    }
    function growHair(world, c) {
        const outer = c.strands[0], n = outer.length, k = Math.floor(world.rand() * n);
        const a = outer[(k + n - 1) % n], b = outer[(k + 1) % n], o = outer[k], { x, y } = world;
        let nx = y[b] - y[a], ny = -(x[b] - x[a]); const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
        if (ringArea(world, outer) < 0) { nx = -nx; ny = -ny; }
        const len = 5 + Math.floor(world.rand() * (6 + c.genome.hair * 10)), hair = [o];
        for (let s = 1; s < len; s++) { const i = world.bead(x[o] + nx * D0 * 0.9 * s, y[o] + ny * D0 * 0.9 * s, HAIR, c.id); if (i < 0) break; hair.push(i); }
        hair.anchorIndex = k;
        c.hairs.push(hair);
    }
    function divide(world, c) {
        const n = c.strands[0].length, r = world.rand, i = Math.floor(r() * n), j = (i + Math.floor(n / 2)) % n;
        const lo = Math.min(i, j), hi = Math.max(i, j);
        if (hi - lo < 8 || n - (hi - lo) < 8) return;
        const g = mutate(c.genome, r, world.s.mutation / 260, c.genome.hue);
        const d = spawnShell(world, c, g);
        for (let st = 0; st < c.strands.length; st++) {
            const ring = c.strands[st], rest = c.rest[st];
            const A = ring.slice(lo, hi + 1), B = ring.slice(hi + 1).concat(ring.slice(0, lo));
            const rA = rest.slice(lo, hi + 1), rB = rest.slice(hi + 1).concat(rest.slice(0, lo));
            const { x, y } = world;
            rA[rA.length - 1] = Math.hypot(x[A[0]] - x[A[A.length - 1]], y[A[0]] - y[A[A.length - 1]]);
            rB[rB.length - 1] = Math.hypot(x[B[0]] - x[B[B.length - 1]], y[B[0]] - y[B[B.length - 1]]);
            c.strands[st] = A; c.rest[st] = rA; d.strands.push(B); d.rest.push(rB);
            for (const b of B) world.cellOf[b] = d.id;
        }
        // Hairs and cytoplasm follow the side they sit on.
        const keepH = [], { x, y } = world, set = new Set(d.strands[0]);
        for (const h of c.hairs) { if (set.has(h[0])) { d.hairs.push(h); for (const b of h) world.cellOf[b] = d.id; } else keepH.push(h); }
        c.hairs = keepH;
        const ax = x[c.strands[0][0]], ay = y[c.strands[0][0]], bx = x[c.strands[0][c.strands[0].length - 1]], by = y[c.strands[0][c.strands[0].length - 1]];
        const mx = c.strands[0].reduce((s, b) => s + x[b], 0) / c.strands[0].length, my = c.strands[0].reduce((s, b) => s + y[b], 0) / c.strands[0].length;
        const side = (px, py) => Math.sign((bx - ax) * (py - ay) - (by - ay) * (px - ax));
        const mine = side(mx, my), keepC = [];
        for (const b of c.cyto) { if (side(x[b], y[b]) === mine) keepC.push(b); else { d.cyto.push(b); world.cellOf[b] = d.id; } }
        c.cyto = keepC;
        for (const o of world.cells) if (o.alive && o.host === c.id && o.strands.length) {
            const ox = o.strands[0].reduce((a, b) => a + x[b], 0) / o.strands[0].length, oy = o.strands[0].reduce((a, b) => a + y[b], 0) / o.strands[0].length;
            if (side(ox, oy) !== mine) o.host = d.id;
        }
        for (const h of c.hairs) h.anchorIndex = Math.max(0, c.strands[0].indexOf(h[0]));
        for (const h of d.hairs) h.anchorIndex = Math.max(0, d.strands[0].indexOf(h[0]));
        c.energy *= 0.5; d.energy = c.energy;
        c.area0 *= 0.55; d.area0 = c.area0; c.age = 0;
        // Speciation: enough drift from the founder starts a new species.
        const f = world.species[c.species].founder;
        const drift = Math.abs(Math.log(g.size / f.size)) + Math.abs(g.hair - f.hair) * 2 + Math.abs(Math.log(g.grow / f.grow));
        if (drift > 0.95 && world.species.length < 9) {
            const id = world.species.length;
            world.species.push({ id, founder: { ...g, hue: id }, parent: c.species });
            relate(world, id, r);
            d.genome = { ...g, hue: id }; d.species = id;
        }
    }
    function spawnShell(world, c, g) {
        const d = { id: world.cells.length, strands: [], rest: [], hairs: [], cyto: [], genome: g, species: c.species, energy: 0, alive: true, age: 0, heading: world.rand() * Math.PI * 2, area0: 0, host: c.host, nested: 0 };
        world.cells.push(d);
        return d;
    }
    function die(world, c) {
        c.alive = false;
        for (const o of world.cells) if (o.alive && o.host === c.id) die(world, o);
        const all = c.strands.flat().concat(c.hairs.flat(), c.cyto);
        for (const b of all) if (world.alive[b]) { world.type[b] = DEBRIS; world.cellOf[b] = -1; world.life[b] = 0; world.rpos[b] = -1; }
        c.strands = []; c.hairs = []; c.cyto = [];
    }
    function centroid(world, ring) { let mx = 0, my = 0; for (const i of ring) { mx += world.x[i]; my += world.y[i]; } return [mx / ring.length, my / ring.length]; }
    function nestOrganelle(world, c) {
        const inner = c.strands[c.strands.length - 1], [mx, my] = centroid(world, inner), r = world.rand;
        const size = Math.max(4.5, c.genome.size * (0.26 + r() * 0.12)), cx = mx + (r() - 0.5) * c.genome.size * 0.5, cy = my + (r() - 0.5) * c.genome.size * 0.5;
        const keep = [];
        for (const b of c.cyto) { if (Math.hypot(world.x[b] - cx, world.y[b] - cy) < size + CONTACT) world.kill(b); else keep.push(b); }
        c.cyto = keep;
        const g = { ...c.genome, size, strands: 1, hair: 0, turgor: 0.72, nest: 0, stiff: 0.06 };
        const o = spawnCell(world, cx, cy, g, c.species, 0.6);
        if (o) { o.host = c.id; c.nested++; c.energy -= 1; }
    }
    function metabolise(world) {
        const { x, y, food, gi, rand, s, cells, trail, target } = world, feed = 0.5 + s.feed / 60;
        // Predation through wall contact, and eating debris.
        const ct = world.contacts;
        for (let k = 0; k < ct.length; k += 2) {
            const A = cells[ct[k]], B = cells[ct[k + 1]];
            if (!A.alive || !B.alive) continue;
            if (world.prey[A.species * 9 + B.species]) { B.energy -= 0.012; A.energy += 0.009; }
            if (world.prey[B.species * 9 + A.species]) { A.energy -= 0.012; B.energy += 0.009; }
        }
        const ea = world.eats;
        for (let k = 0; k < ea.length; k += 2) { const j = ea[k + 1]; if (world.alive[j] && world.type[j] === DEBRIS) { world.kill(j); cells[ea[k]].energy += 0.02; } }
        for (const c of cells) {
            if (!c.alive) continue;
            c.age++;
            const outer = c.strands[0], n = outer.length, host = c.host >= 0 ? cells[c.host] : null;
            if (host && !host.alive) { die(world, c); continue; }
            let intake = 0;
            if (host) { const t = Math.min(0.03, Math.max(0, host.energy) * 0.012); host.energy -= t; intake = t / Math.max(0.2, c.genome.grow); }
            else for (let k = 0; k < n; k += 3) {
                const g = gi(x[outer[k]], y[outer[k]]), take = food[g] * 0.034 * feed;
                food[g] -= take * 0.18; intake += take;
            }
            const beads = n * c.strands.length + c.cyto.length + c.hairs.reduce((a, h) => a + h.length, 0);
            c.energy += intake * c.genome.grow - beads * 0.00028 - 0.002;
            if (c.energy > 0.35 && world.count < Math.min(MAX - 400, 5000 + (MAX - 5000) * Math.min(1, world.step / (STEPS * 0.8)))) {
                // Growth rate follows the energy surplus (a rich cell grows several beads a tick).
                const grows = Math.min(3, 1 + Math.floor(c.energy / 2));
                for (let t = 0; t < grows && c.energy > 0.3; t++) if (insert(world, c)) c.energy -= 0.09;
                c.energy = Math.min(c.energy, 6);
                if (rand() < c.genome.hair * 0.25 && c.hairs.length < n / 3) { growHair(world, c); c.energy -= 0.12; }
                const inner = Math.abs(ringArea(world, c.strands[c.strands.length - 1]));
                const mx = outer.reduce((a, i) => a + x[i], 0) / n, my = outer.reduce((a, i) => a + y[i], 0) / n;
                for (let t = 0; t < 4 && c.cyto.length * CONTACT * CONTACT * 0.95 < inner; t++) {
                    const b = c.strands[c.strands.length - 1][Math.floor(rand() * n)];
                    const i = world.bead(x[b] + (mx - x[b]) * (0.15 + rand() * 0.5), y[b] + (my - y[b]) * (0.15 + rand() * 0.5), CYTO, c.id);
                    if (i >= 0) { c.cyto.push(i); c.energy -= 0.012; }
                }
            }
            const limit = c.host >= 0 ? Math.round(((2 * Math.PI * c.genome.size) / D0) * 1.8) : Math.max(60, Math.round(((2 * Math.PI * c.genome.size) / D0) * (c.genome.turgor < 0.5 ? 6 : 2.6)));
            if (n > limit && c.energy > 0.2) divide(world, c);
            if (!host && c.genome.nest > 0 && c.energy > 1.6 && c.nested < 1 + c.genome.nest * 5 && rand() < 0.03 * c.genome.nest
                && Math.abs(ringArea(world, c.strands[c.strands.length - 1])) > 7 * Math.PI * Math.pow(c.genome.size * 0.34, 2)) nestOrganelle(world, c);
            if (c.energy < -0.6) { die(world, c); continue; }
            if (host) continue;
            // Motility: wander, steered up a field of food, the target's pheromone (by taste) and the colony's own trail.
            const [mx, my] = centroid(world, outer), gc = gi(mx, my);
            trail[gc] += 0.05;
            const F = (px, py) => { const g = gi(px, py); return food[g] + (target ? target[g] * 1.6 * c.genome.taste : 0) + trail[g] * 0.25; };
            const dx = F(mx + 9, my) - F(mx - 9, my), dy = F(mx, my + 9) - F(mx, my - 9), gm = Math.hypot(dx, dy);
            if (gm > 1e-4) {
                let turn = Math.atan2(dy, dx) - c.heading;
                turn = Math.atan2(Math.sin(turn), Math.cos(turn));
                c.heading += turn * Math.min(0.2, gm * 4);
            }
            c.heading += (rand() - 0.5) * 0.25;
            const sp = 0.006 * c.genome.motility, fx = Math.cos(c.heading) * sp, fy = Math.sin(c.heading) * sp;
            for (const ring of c.strands) for (const i of ring) { x[i] += fx; y[i] += fy; }
        }
        // The trail diffuses and fades.
        if (world.step % 8 === 0) {
            const gw = world.gw, gh = world.gh, t2 = new Float32Array(trail.length);
            for (let gy = 1; gy < gh - 1; gy++) for (let gx = 1; gx < gw - 1; gx++) {
                const k = gy * gw + gx;
                t2[k] = (trail[k] * 4 + trail[k - 1] + trail[k + 1] + trail[k - gw] + trail[k + gw]) / 8 * 0.94;
            }
            trail.set(t2);
        }
        // Debris drifts, decays and feeds the ground back.
        for (let i = 0; i < world.top; i++) {
            if (!world.alive[i] || world.type[i] !== DEBRIS) continue;
            world.life[i] += 1;
            if (world.life[i] > 240) { food[gi(x[i], y[i])] += 0.05; world.kill(i); }
        }
        if (world.step % 40 === 0) for (const c of world.cells) {
            if (!c.alive || !c.cyto.length) continue;
            const ring = c.strands[c.strands.length - 1], keep = [];
            for (const b of c.cyto) {
                let inside = false;
                for (let k = 0, n = ring.length, j = n - 1; k < n; j = k++) {
                    const xi = x[ring[k]], yi = y[ring[k]], xj = x[ring[j]], yj = y[ring[j]];
                    if ((yi > y[b]) !== (yj > y[b]) && x[b] < ((xj - xi) * (y[b] - yi)) / (yj - yi) + xi) inside = !inside;
                }
                if (inside) keep.push(b); else { world.type[b] = DEBRIS; world.cellOf[b] = -1; world.life[b] = 120; }
            }
            c.cyto = keep;
        }
        for (let g = 0; g < food.length; g++) food[g] += (world.baseFood[g] - food[g]) * 0.008;
    }
    function step(world) {
        integrate(world);
        if (world.step % 2 === 0) metabolise(world);
        world.contacts.length = 0; world.eats.length = 0;
        const h = neighbours(world);
        for (let it = 0; it < 2; it++) { constraints(world); collide(world, h); }
        world.step++;
    }

    // ---------- engines (one per layer) ----------
    const engines = new Map();
    function engineFor(layer, env, build) {
        const key = build.key;
        let e = engines.get(layer.id);
        if (e && e.key === key) return e;
        if (e) e.cancelled = true;
        e = { key, world: null, target: 0, waiters: [], cancelled: false, build, version: 0 };
        engines.set(layer.id, e);
        return e;
    }
    function targetSteps(s) { return Number.isFinite(s.steps) ? s.steps : Math.round((s.age / 100) * STEPS); }
    function advance(e, budgetMs) {
        if (!e.world) { e.world = e.build.make(); e.world.baseFood = Float32Array.from(e.world.food); }
        const t0 = performance.now();
        while (e.world.step < e.target && performance.now() - t0 < budgetMs) step(e.world);
        e.version++;
    }
    function pump(e) {
        if (e.running || e.cancelled) return;
        e.running = true;
        const tick = () => {
            if (e.cancelled) { e.running = false; return; }
            if (e.world && e.world.step > e.target) { e.world = null; } // scrubbed back: regrow from the start
            advance(e, 40);
            window.dispatchEvent(new CustomEvent('torus-colony', { detail: stats(e) }));
            if (e.world.step < e.target) setTimeout(tick, 0);
            else { e.running = false; e.waiters.splice(0).forEach((f) => f()); }
        };
        setTimeout(tick, 0);
    }
    async function state(layer, env, build, wait) {
        const e = engineFor(layer, env, build);
        e.target = targetSteps(layer.settings);
        if (e.world && e.world.step > e.target) e.world = null;
        if (wait) {
            while (!e.world || e.world.step < e.target) { advance(e, 60); await new Promise((r) => setTimeout(r, 0)); if (e.cancelled) break; }
            return e;
        }
        if (!e.world) advance(e, 0);
        if (e.world.step < e.target) pump(e);
        return e;
    }

    // ---------- rendering ----------
    const PALETTES = [
        { wall: [236, 214, 160], inner: [196, 150, 74], cyto: [168, 132, 78], hair: [244, 228, 188] },   // vellum / gilt
        { wall: [176, 236, 162], inner: [92, 170, 104], cyto: [70, 150, 96], hair: [214, 250, 200] },    // living green
        { wall: [206, 178, 240], inner: [138, 96, 196], cyto: [116, 74, 172], hair: [228, 214, 250] },   // pearl violet
        { wall: [150, 226, 222], inner: [58, 150, 156], cyto: [40, 130, 140], hair: [200, 244, 240] },    // teal
        { wall: [240, 170, 176], inner: [176, 70, 92], cyto: [150, 52, 74], hair: [250, 210, 214] },     // oxblood rose
        { wall: [168, 208, 250], inner: [80, 128, 206], cyto: [60, 96, 180], hair: [212, 230, 252] },   // signal blue
        { wall: [246, 198, 124], inner: [200, 120, 44], cyto: [176, 104, 40], hair: [252, 226, 180] },   // amber
        { wall: [232, 232, 236], inner: [150, 156, 176], cyto: [128, 132, 152], hair: [246, 246, 250] },   // pearl
        { wall: [212, 236, 136], inner: [150, 170, 52], cyto: [130, 150, 46], hair: [234, 246, 196] },    // chartreuse
    ];
    function hostPalette(sample) {
        const [r, g, b] = sample, l = 0.2126 * r + 0.7152 * g + 0.0722 * b + 1, lift = (k) => [r, g, b].map((v) => clamp((v / l) * k, 0, 255));
        return { wall: lift(235), inner: lift(160), cyto: lift(80), hair: lift(245) };
    }
    const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
    const lighter = (c, k) => c.map((v) => clamp(v + (255 - v) * k, 0, 255));
    function render(e, w, h, style, plateSample) {
        const world = e.world, { x, y, type, alive, cellOf, top, rpos } = world, k = w / world.W;
        const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = c.getContext('2d');
        const base = world.species.map((s) => (style === 'host' ? hostPalette(plateSample(s.id)) : PALETTES[s.id % PALETTES.length]));
        // Compartments read as lit vesicles inside their host: pale walls, luminous bodies.
        const organelle = base.map((p) => ({ wall: lighter(p.hair, 0.25), inner: p.wall, cyto: lighter(p.cyto, 0.35), hair: p.hair, body: lighter(p.cyto, 0.15) }));
        const palOf = (cl) => (cl ? (cl.host >= 0 ? organelle[cl.species] : base[cl.species]) : base[0]) || base[0];
        const cellPal = (i) => palOf(world.cells[cellOf[i]]);
        const disc = (i, rad, col, hi) => {
            const cx = x[i] * k, cy = y[i] * k, r = rad * k;
            g.fillStyle = css(col); g.beginPath(); g.arc(cx, cy, r, 0, 6.2832); g.fill();
            if (hi && r > 1.1) { g.fillStyle = css(lighter(col, 0.6), 0.9); g.beginPath(); g.arc(cx - r * 0.3, cy - r * 0.32, r * 0.4, 0, 6.2832); g.fill(); }
        };
        const path = (ring, close) => {
            g.beginPath(); g.moveTo(x[ring[0]] * k, y[ring[0]] * k);
            for (let q = 1; q < ring.length; q++) g.lineTo(x[ring[q]] * k, y[ring[q]] * k);
            if (close) g.closePath();
        };
        // Outlines lift the pen across a seam that is still pinching closed.
        const outline = (ring) => {
            g.beginPath();
            const n = ring.length, gap = D0 * 3;
            for (let q = 0; q <= n; q++) {
                const a = ring[q % n], b = ring[(q + n - 1) % n];
                if (q === 0 || Math.hypot(x[a] - x[b], y[a] - y[b]) > gap) g.moveTo(x[a] * k, y[a] * k); else g.lineTo(x[a] * k, y[a] * k);
            }
        };
        const live = world.cells.filter((cl) => cl.alive && cl.strands.length), hosts = live.filter((cl) => cl.host < 0), orgs = live.filter((cl) => cl.host >= 0);
        g.lineCap = g.lineJoin = 'round';
        // Debris
        for (let i = 0; i < top; i++) if (alive[i] && type[i] === DEBRIS) { g.globalAlpha = 0.4 * (1 - world.life[i] / 260); disc(i, R * 0.5, [140, 132, 120], false); }
        g.globalAlpha = 1;
        // Hairs: a soft glow, then the strand
        for (const cl of hosts) {
            const p = palOf(cl);
            for (const hair of cl.hairs) {
                g.strokeStyle = css(p.hair, 0.16); g.lineWidth = R * 2.4 * k; path(hair, false); g.stroke();
                g.strokeStyle = css(p.hair, 0.8); g.lineWidth = Math.max(0.6, R * 0.6 * k); path(hair, false); g.stroke();
            }
        }
        for (let i = 0; i < top; i++) if (alive[i] && type[i] === HAIR) disc(i, R * 0.55, cellPal(i).hair, false);
        // Bodies, cytoplasm, then compartments drawn inside their hosts
        const body = (list) => { for (const cl of list) { const p = palOf(cl), ring = cl.strands[cl.strands.length - 1]; g.fillStyle = css(p.body || p.cyto.map((v) => v * 0.45), cl.host >= 0 ? 0.95 : 0.92); path(ring, true); g.fill(); } };
        body(hosts);
        for (let i = 0; i < top; i++) if (alive[i] && type[i] === CYTO && world.cells[cellOf[i]]?.host < 0) disc(i, R * 0.86, cellPal(i).cyto, true);
        const walls = (list) => {
            for (const cl of list) {
                const p = palOf(cl), n = cl.strands.length;
                // Dark underlay between beads gives each strand its beaded look
                for (let st = n - 1; st >= 0; st--) { g.strokeStyle = css((st ? p.inner : p.wall).map((v) => v * 0.3), 0.9); g.lineWidth = R * 2.1 * k; outline(cl.strands[st]); g.stroke(); }
                for (let st = n - 1; st >= 0; st--) {
                    const t = n > 1 ? st / (n - 1) : 0, col = p.wall.map((v, q) => v + (p.inner[q] - v) * t);
                    for (const i of cl.strands[st]) disc(i, R * (st ? 0.8 : 0.88), col, true);
                }
            }
        };
        walls(hosts);
        body(orgs);
        for (let i = 0; i < top; i++) if (alive[i] && type[i] === CYTO && world.cells[cellOf[i]]?.host >= 0) disc(i, R * 0.7, cellPal(i).cyto, true);
        walls(orgs);
        return c;
    }
    function stats(e) {
        const w = e.world;
        if (!w) return null;
        return { step: w.step, target: e.target, cells: w.cells.filter((c) => c.alive).length, species: w.species.length, beads: w.count };
    }
    function version(id) { const e = engines.get(id); return e && e.world ? e.version * 100000 + e.world.step : 0; }
    return { create, state, render, stats, targetSteps, version, STEPS, _step: step };
})();
