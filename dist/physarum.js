/* This factory also runs in a local worker. All spatial quantities are in the
   artwork's analysis frame, independent of the preview and export sizes. */
function createPhysarum() {
    const clamp = (x, low = 0, high = 1) => Math.max(low, Math.min(high, x));
    const mix = (a, b, t) => a + (b - a) * t;
    function smooth(lo, hi, x) {
        const t = clamp((x - lo) / (hi - lo));
        return t * t * (3 - 2 * t);
    }
    function random(seed) {
        return () => {
            seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
            return seed / 4294967296;
        };
    }
    function noise(x, y, salt) {
        const ix = Math.floor(x),
            iy = Math.floor(y);
        const u = smooth(0, 1, x - ix),
            v = smooth(0, 1, y - iy);
        function hash(a, b) {
            let z = Math.imul(a, 374761393) + Math.imul(b, 668265263) + salt;
            z = Math.imul(z ^ (z >>> 13), 1274126177);
            return ((z ^ (z >>> 16)) >>> 0) / 4294967296;
        }
        return mix(mix(hash(ix, iy), hash(ix + 1, iy), u), mix(hash(ix, iy + 1), hash(ix + 1, iy + 1), u), v);
    }
    function sample(field, w, h, x, y) {
        x = clamp(x, 0, w - 1);
        y = clamp(y, 0, h - 1);
        const ix = Math.floor(x),
            iy = Math.floor(y),
            p = ix + iy * w;
        const dx = Math.min(1, w - ix - 1),
            dy = iy + 1 < h ? w : 0;
        return mix(
            mix(field[p], field[p + dx], x - ix),
            mix(field[p + dy], field[p + dy + dx], x - ix),
            y - iy,
        );
    }
    function anchors(a, depth, shelter) {
        const { w, h } = a,
            scores = new Float32Array(w * h);
        let best = -1,
            maximum = 0;
        for (let p = 0; p < scores.length; p++) {
            if (a.rgba[4 * p + 3] < 20 || (a.guide?.protect[p] ?? 0) >= .92) continue;
            const x = p % w,
                y = Math.floor(p / w);
            const margin = clamp(Math.min(x + 1, w - x, y + 1, h - y) / Math.max(1, Math.min(w, h) * 0.12));
            const center = 1 - 0.23 * Math.hypot(x / w - 0.5, y / h - 0.5);
            const r = Math.max(1, Math.min(w, h) * 0.045);
            const neighbourhood =
                (sample(a.subject, w, h, x - r, y) +
                    sample(a.subject, w, h, x + r, y) +
                    sample(a.subject, w, h, x, y - r) +
                    sample(a.subject, w, h, x, y + r)) *
                0.25;
            scores[p] =
                (0.012 + (0.43 * a.subject[p] + 0.57 * neighbourhood) * (1 + depth * a.depth[p] * 0.65)) *
                (0.58 + margin * 0.42) *
                center * (1 - .97 * shelter[p]) * (1 + 1.1 * (a.guide?.feed[p] ?? 0));
            if (scores[p] > maximum) {
                best = p;
                maximum = scores[p];
            }
        }
        if (best < 0) return [];
        // A single connected subject gets one point of attachment. A second
        // comparable, disconnected subject can support a separate colony.
        const queue = [best],
            visited = new Uint8Array(scores.length);
        visited[best] = 1;
        for (let k = 0; k < queue.length; k++) {
            const p = queue[k],
                x = p % w;
            for (const n of [x ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
                if (n < 0 || n >= scores.length || visited[n] || scores[n] < maximum * 0.15) continue;
                visited[n] = 1;
                queue.push(n);
            }
        }
        let second = -1,
            secondScore = maximum * 0.86;
        for (let p = 0; p < scores.length; p++) {
            if (visited[p] || scores[p] <= secondScore) continue;
            if (
                Math.hypot((p % w) - (best % w), Math.floor(p / w) - Math.floor(best / w)) <
                Math.min(w, h) * 0.28
            )
                continue;
            second = p;
            secondScore = scores[p];
        }
        return second < 0 ? [best] : [best, second];
    }

    // Shortest travel times over image relief, with a binary heap for the
    // active front. Retain predecessors to route feeding currents on the field.
    function travel(w, h, roots, cost, relief, sensitivity, tissue) {
        const n = w * h,
            time = new Float32Array(n).fill(Infinity);
        const parent = new Int32Array(n).fill(-1),
            taken = new Uint8Array(n);
        const heap = [],
            prices = [];
        function push(p, t) {
            let i = heap.length;
            while (i) {
                const j = (i - 1) >> 1;
                if (prices[j] <= t) break;
                heap[i] = heap[j];
                prices[i] = prices[j];
                i = j;
            }
            heap[i] = p;
            prices[i] = t;
        }
        for (const root of roots) {
            time[root] = 0;
            push(root, 0);
        }
        while (heap.length) {
            const p = heap[0],
                last = heap.pop(),
                price = prices.pop();
            if (heap.length) {
                let i = 0;
                while (2 * i + 1 < heap.length) {
                    let j = 2 * i + 1;
                    if (j + 1 < heap.length && prices[j + 1] < prices[j]) j++;
                    if (prices[j] >= price) break;
                    heap[i] = heap[j];
                    prices[i] = prices[j];
                    i = j;
                }
                heap[i] = last;
                prices[i] = price;
            }
            if (taken[p]) continue;
            taken[p] = 1;
            const x = p % w,
                y = Math.floor(p / w);
            for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++) {
                    if ((!dx && !dy) || x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h) continue;
                    const q = p + dx + dy * w;
                    if (taken[q] || !Number.isFinite(cost[q])) continue;
                    const steepness = sensitivity * Math.abs(relief[p] - relief[q]);
                    const crossFibre = tissue ? Math.abs(dx * tissue.x[p] + dy * tissue.y[p]) : 0;
                    const step =
                        (0.5 * (cost[p] + cost[q]) * (1 + crossFibre) + steepness) *
                        (dx && dy ? Math.SQRT2 : 1);
                    const t = time[p] + step;
                    if (t >= time[q]) continue;
                    time[q] = t;
                    parent[q] = p;
                    push(q, t);
                }
        }
        return { time, parent };
    }

    // Three sensors sample a shared, diffusing attractant. Successful movement
    // deposits trail. Occupancy keeps the population from collapsing to a dot.
    // Jones (2010), doi:10.1162/artl.2010.16.2.16202.
    function trails(a, arrival, density, nutrient, rng, sensorScale = 1) {
        const { w, h } = a,
            n = w * h,
            lut = 512,
            mask = lut - 1;
        const cos = new Float32Array(lut),
            sin = new Float32Array(lut);
        for (let i = 0; i < lut; i++) {
            cos[i] = Math.cos((i * 2 * Math.PI) / lut);
            sin[i] = Math.sin((i * 2 * Math.PI) / lut);
        }
        const xs = [],
            ys = [],
            angles = [],
            occupied = new Uint8Array(n);
        let field = new Float32Array(n),
            next = new Float32Array(n);
        const memory = new Float32Array(n);
        for (let p = 0; p < n; p++) {
            if (arrival[p] > 1.45 || rng() > 0.1 + density * 0.035) continue;
            xs.push((p % w) + 0.5);
            ys.push(Math.floor(p / w) + 0.5);
            angles.push(Math.floor(rng() * lut));
            occupied[p] = 1;
        }
        const probe = sensorScale * (7.6 - density * 4.2) * Math.max(0.6, Math.min(w, h) / 210);
        const sensorAngle = 53,
            turn = 35;
        for (let step = 0; step < 104; step++) {
            for (let i = 0; i < xs.length; i++) {
                const x = xs[i],
                    y = ys[i],
                    p = Math.floor(x) + w * Math.floor(y);
                let d = angles[i];
                const sense = (heading) => {
                    const sx = clamp(Math.floor(x + probe * cos[heading]), 0, w - 1);
                    const sy = clamp(Math.floor(y + probe * sin[heading]), 0, h - 1);
                    const q = sy * w + sx;
                    return field[q] + nutrient[q] * 1.8 - 6 * Math.max(0, arrival[q] - 1.24);
                };
                const l = sense((d - sensorAngle) & mask),
                    f = sense(d),
                    r = sense((d + sensorAngle) & mask);
                if (f < l || f < r)
                    d += (f < Math.min(l, r) ? (rng() < 0.5 ? -1 : 1) : l > r ? -1 : 1) * turn;
                d = (d + Math.round((rng() - 0.5) * 8)) & mask;
                const nx = x + cos[d] * 1.13,
                    ny = y + sin[d] * 1.13;
                const q = Math.floor(nx) + w * Math.floor(ny);
                if (nx < 0 || ny < 0 || nx >= w || ny >= h || arrival[q] > 1.48 || (q !== p && occupied[q])) {
                    angles[i] = (d + 40 + Math.floor(rng() * 430)) & mask;
                    continue;
                }
                occupied[p] = 0;
                occupied[q] = 1;
                xs[i] = nx;
                ys[i] = ny;
                angles[i] = d;
                field[q] += 3.7;
            }
            for (let y = 0; y < h; y++) {
                const above = y ? -w : 0,
                    below = y < h - 1 ? w : 0;
                for (let x = 0, p = y * w; x < w; x++, p++) {
                    const left = x ? -1 : 0,
                        right = x < w - 1 ? 1 : 0;
                    next[p] =
                        0.89 *
                        (0.48 * field[p] +
                            0.13 *
                                (field[p + left] + field[p + right] + field[p + above] + field[p + below]));
                    if (step > 63) memory[p] += next[p];
                }
            }
            [field, next] = [next, field];
        }
        let sum = 0,
            count = 0;
        for (let p = 0; p < n; p++) {
            memory[p] = 0.77 * field[p] + (0.23 * memory[p]) / 40;
            if (arrival[p] < 1.2) {
                sum += memory[p];
                count++;
            }
        }
        const mean = sum / Math.max(1, count);
        for (let p = 0; p < n; p++) memory[p] = Math.min(5, memory[p] / Math.max(0.05, mean));
        return memory;
    }

    function addCurve(out, chain, w, r, order, seed, tips, firstFree, lastFree) {
        const points = [];
        for (let j = 0; j < chain.length; j++) {
            const span = Math.min(order === 2 ? 5 : 2, j, chain.length - 1 - j);
            let x = 0,
                y = 0,
                total = 0;
            for (let k = -span; k <= span; k++) {
                const p = chain[j + k],
                    f = 1 + span - Math.abs(k);
                x += (p % w) * f;
                y += Math.floor(p / w) * f;
                total += f;
            }
            points.push([x / total, y / total]);
        }
        let arc = 0;
        for (let j = 1; j < points.length; j++) {
            const [x, y] = points[j - 1],
                [nx, ny] = points[j],
                length = Math.hypot(nx - x, ny - y);
            if (length < 0.001) continue;
            const width = r * (0.85 + 0.33 * noise(x * 0.14, y * 0.14, seed + 11));
            out.push(x, y, nx, ny, width, arc, order);
            // A free tip can retreat toward its junction. A closed loop has no tip.
            const along = (j-.5)/(points.length-1);
            tips.push(Math.max(firstFree ? 1-along : -1, lastFree ? along : -1));
            arc += length;
        }
    }

    function traceTrails(field, w, h, threshold, radius, order, seed, out, tips) {
        const n = w * h,
            mask = Uint8Array.from(field, (f) => (f >= threshold ? 1 : 0));
        const dx = [0, 1, 1, 1, 0, -1, -1, -1],
            dy = [-1, -1, 0, 1, 1, 1, 0, -1];
        const offset = dx.map((x, i) => x + w * dy[i]);
        for (let y = 0; y < h; y++) {
            mask[y * w] = 0;
            mask[y * w + w - 1] = 0;
        }
        mask.fill(0, 0, w);
        mask.fill(0, Math.max(0, n - w));
        const remove = new Int32Array(n),
            neighbours = new Uint8Array(8);
        for (let pass = 0; pass < 28; pass++) {
            let changed = 0;
            for (let half = 0; half < 2; half++) {
                let count = 0;
                for (let i = w + 1; i < n - w - 1; i++) {
                    if (!mask[i]) continue;
                    let sum = 0,
                        turns = 0;
                    for (let k = 0; k < 8; k++) {
                        neighbours[k] = mask[i + offset[k]];
                        sum += neighbours[k];
                    }
                    if (sum < 2 || sum > 6) continue;
                    for (let k = 0; k < 8; k++) if (!neighbours[k] && neighbours[(k + 1) & 7]) turns++;
                    if (turns !== 1) continue;
                    const [north, , east, , south, , west] = neighbours;
                    if (
                        half
                            ? north * east * west || north * south * west
                            : north * east * south || east * south * west
                    )
                        continue;
                    remove[count++] = i;
                }
                for (let i = 0; i < count; i++) mask[remove[i]] = 0;
                changed += count;
            }
            if (!changed) break;
        }
        const edges = new Uint8Array(n),
            degree = new Uint8Array(n);
        for (let p = 0; p < n; p++)
            if (mask[p]) {
                for (let k = 0; k < 8; k++) {
                    if (!mask[p + offset[k]]) continue;
                    if (k & 1 && (mask[p + offset[(k + 7) & 7]] || mask[p + offset[(k + 1) & 7]])) continue;
                    edges[p] |= 1 << k;
                    degree[p]++;
                }
            }
        for (let pass = 0; pass < 2; pass++)
            for (let p = 0; p < n; p++) {
                if (!edges[p] || (!pass && degree[p] === 2)) continue;
                while (edges[p]) {
                    const chain = [p];
                    let i = p;
                    do {
                        const k = 31 - Math.clz32(edges[i] & -edges[i]),
                            j = i + offset[k];
                        edges[i] &= ~(1 << k);
                        edges[j] &= ~(1 << ((k + 4) & 7));
                        i = j;
                        chain.push(i);
                    } while (degree[i] === 2 && edges[i]);
                    if (chain.length < 4 && (degree[i] === 1 || degree[p] === 1)) continue;
                    const mid = chain[Math.floor(chain.length / 2)];
                    addCurve(
                        out,
                        chain,
                        w,
                        radius * clamp(0.35 + 0.42 * field[mid], 0.67, 1.65),
                        order,
                        seed,
                        tips, degree[p]===1, degree[i]===1,
                    );
                }
            }
    }

    // Allocate a finite volume of tube (length × cross section) among reached
    // segments. Low-throughput veins withdraw only after a local maturation lag.
    function allocateTubes(net, limit, age) {
        const data = net.segments, radii = new Float32Array(data.length / 7);
        let budget = 0, demand = 0;
        for (let j = 0; j < data.length; j += 7) {
            const x = data[j], y = data[j + 1], r = data[j + 4];
            const birth = sample(net.arrival, net.w, net.h, x, y);
            if (birth > limit + .09) continue;
            const length = Math.hypot(data[j + 2] - x, data[j + 3] - y);
            const residence = age - .48 * birth;
            const lag = .16 + .22 * noise(x * .032, y * .032, net.seed + 17);
            const mature = smooth(lag, lag + .39, residence);
            const carrying = data[j + 6] === 2 ? smooth(.16, .86, r) : 0;
            const tip = net.tips[j/7];
            const retreat = mature * (1 - carrying);
            const attached = tip < 0 ? 1 : 1 - smooth(1.12 - retreat, 1.28 - retreat, tip);
            const radius = r * attached * mix(.82, .07 + 1.36 * carrying, mature);
            radii[j / 7] = radius;
            budget += length * r * r * .72;
            demand += length * radius * radius;
        }
        const allocation = Math.min(1.36, Math.sqrt(budget / Math.max(.0001, demand)));
        for (let i = 0; i < radii.length; i++) radii[i] *= allocation;
        return radii;
    }
    function tubeSurface(net, scale, limit, age) {
        const mw = net.w * scale,
            mh = net.h * scale,
            n = mw * mh;
        const height = new Float32Array(n),
            cover = new Float32Array(n),
            core = new Float32Array(n);
        const { segments: data } = net;
        const radii = allocateTubes(net, limit, age);
        for (let j = 0; j < data.length; j += 7) {
            const ax = data[j],
                ay = data[j + 1],
                dx = data[j + 2] - ax,
                dy = data[j + 3] - ay,
                arclength = data[j + 5],
                order = data[j + 6];
            if (radii[j / 7] < .055) continue;
            const pin = noise(ax * 0.048, ay * 0.048, net.seed + 47);
            const r = radii[j / 7] * (order === 2 ? 1 : 0.53 + 0.68 * pin);
            const alpha = smooth(.045, .22, r) * (order === 2 ? 0.99 : (order === 1 ? 0.87 : 0.77) * smooth(0.035, 0.55, pin));
            if (alpha < 0.005) continue;
            const length2 = dx * dx + dy * dy,
                length = Math.sqrt(length2),
                aa = 0.66 / scale;
            const reach = r + aa,
                loX = Math.max(0, Math.floor((Math.min(ax, ax + dx) + 0.5 - reach) * scale));
            const hiX = Math.min(mw - 1, Math.ceil((Math.max(ax, ax + dx) + 0.5 + reach) * scale));
            const loY = Math.max(0, Math.floor((Math.min(ay, ay + dy) + 0.5 - reach) * scale));
            const hiY = Math.min(mh - 1, Math.ceil((Math.max(ay, ay + dy) + 0.5 + reach) * scale));
            for (let y = loY; y <= hiY; y++)
                for (let x = loX; x <= hiX; x++) {
                    const xx = (x + 0.5) / scale - 0.5 - ax,
                        yy = (y + 0.5) / scale - 0.5 - ay;
                    const t = clamp((xx * dx + yy * dy) / length2),
                        d = Math.hypot(xx - t * dx, yy - t * dy);
                    if (d > reach) continue;
                    const p = y * mw + x,
                        ink = alpha * (1 - smooth(r - aa, r + aa, d));
                    cover[p] = Math.max(cover[p], ink);
                    const profile = Math.sqrt(Math.max(0, 1 - (d / r) ** 2));
                    const raised = profile * Math.min(1.35, r * 0.75) * (order === 2 ? 1 : 0.76);
                    if (raised <= height[p]) continue;
                    const across = (xx * dy - yy * dx) / (length * r),
                        phase = arclength + t * length;
                    const strand =
                        0.5 + 0.5 * Math.cos(across * (order === 2 ? 12 : 4) + 0.85 * Math.sin(phase * 0.51));
                    const pulse = (0.5 + 0.5 * Math.cos(phase * 2.2 + across * 1.6)) ** 5;
                    height[p] = raised * (0.95 + 0.05 * strand);
                    core[p] = profile * (0.23 + 0.32 * strand + 0.45 * pulse) * Math.min(1, r * 0.83);
                }
        }
        return { height, cover, core };
    }

    // Estimate the normal to local fibres from the dominant eigenvector
    // of the luminance structure tensor. Ambiguous orientations have little cost.
    function orientation(a, amount) {
        const { w, h, lum } = a,
            nx = new Float32Array(w * h),
            ny = new Float32Array(w * h);
        for (let y = 3; y < h - 3; y++)
            for (let x = 3; x < w - 3; x++) {
                let xx = 0,
                    yy = 0,
                    xy = 0;
                for (let j = -2; j <= 2; j += 2)
                    for (let i = -2; i <= 2; i += 2) {
                        const k = x + i + (y + j) * w,
                            dx = lum[k + 1] - lum[k - 1],
                            dy = lum[k + w] - lum[k - w];
                        xx += dx * dx;
                        yy += dy * dy;
                        xy += dx * dy;
                    }
                const coherence = Math.hypot(xx - yy, 2 * xy) / (xx + yy + 0.018),
                    angle = 0.5 * Math.atan2(2 * xy, xx - yy);
                nx[y * w + x] = amount * coherence * Math.cos(angle);
                ny[y * w + x] = amount * coherence * Math.sin(angle);
            }
        return { x: nx, y: ny };
    }

    // The candidate graph is the union of routes guided by two independent
    // trail fields. Terminals withdraw flow from pinned feeders. Flow is
    // conductance times pressure drop over length; high flow reinforces conductance.
    // Artistic discretisation of Tero et al. (2007), doi:10.1016/j.jtbi.2006.07.015.
    function transport(routes, sinks, roots, w, n) {
        const edges = [],
            seen = new Map(),
            adj = new Map(),
            boundary = new Int8Array(n),
            pressure = new Float64Array(n);
        function connect(i, j) {
            const key = Math.min(i, j) * n + Math.max(i, j);
            if (seen.has(key)) return;
            const length = Math.hypot((i % w) - (j % w), Math.floor(i / w) - Math.floor(j / w));
            const e = { i, j, length, k: 1 / length, flow: 0 };
            seen.set(key, e);
            edges.push(e);
            for (const p of [i, j]) {
                if (!adj.has(p)) adj.set(p, []);
                adj.get(p).push(e);
            }
        }
        for (const parents of routes)
            for (const sink of sinks) {
                for (let p = sink.p; parents[p] >= 0; p = parents[p]) {
                    const q = parents[p];
                    connect(p, q);
                    // A shared edge can lead to a new route farther upstream.
                }
            }
        for (const r of roots) boundary[r] = 1;
        // Remove pinned vertices from the linear system. Sinks withdraw fixed,
        // spatially distributed amounts so a nearby terminal cannot starve a front.
        const nodes = [...adj.keys()].filter((p) => !boundary[p]);
        const demand = new Float64Array(n),
            diagonal = new Float64Array(n);
        const residual = new Float64Array(n),
            search = new Float64Array(n),
            product = new Float64Array(n);
        for (const sink of sinks) demand[sink.p] += sink.demand;
        function multiply(input, result) {
            result.fill(0);
            for (const e of edges) {
                const q = e.k * (input[e.i] - input[e.j]);
                result[e.i] += q;
                result[e.j] -= q;
            }
        }
        for (let epoch = 0; epoch < 3; epoch++) {
            diagonal.fill(0);
            for (const e of edges) {
                diagonal[e.i] += e.k;
                diagonal[e.j] += e.k;
            }
            multiply(pressure, product);
            let rr = 0;
            for (const i of nodes) {
                residual[i] = demand[i] - product[i];
                search[i] = residual[i] / diagonal[i];
                rr += residual[i] * search[i];
            }
            const tolerance = Math.max(1e-11, rr * 1e-8);
            for (let step = 0; step < 420 && rr > tolerance; step++) {
                multiply(search, product);
                let norm = 0;
                for (const i of nodes) norm += search[i] * product[i];
                if (norm < 1e-15) break;
                const alpha = rr / norm;
                let next = 0;
                for (const i of nodes) {
                    pressure[i] += search[i] * alpha;
                    residual[i] -= product[i] * alpha;
                    next += (residual[i] * residual[i]) / diagonal[i];
                }
                const beta = next / rr;
                for (const i of nodes) search[i] = residual[i] / diagonal[i] + beta * search[i];
                rr = next;
            }
            for (const e of edges) {
                e.flow = e.k * Math.abs(pressure[e.i] - pressure[e.j]);
                if (epoch < 2) e.k = mix(e.k, (0.32 + Math.min(9, e.flow ** 0.6)) / e.length, 0.48);
            }
        }
        // Tube radius responds sublinearly to flux, consistent with a tube's
        // strongly nonlinear hydraulic conductance. Keep quiet capillaries visible.
        for (const e of edges) e.radius = 0.12 + 0.3 * Math.pow(e.flow, 0.445);
        return { edges, adj };
    }

    function transportCurves(network, w, seed, segments, tips, roots) {
        const { edges, adj } = network;
        for (const edge of edges) {
            if (edge.used) continue;
            const chain = [edge.i, edge.j],
                radii = [edge.radius];
            edge.used = true;
            for (const forward of [true, false]) {
                if (!forward) chain.reverse();
                let p = chain[chain.length - 1];
                while (adj.get(p).length === 2) {
                    const next = adj.get(p).find((e) => !e.used);
                    if (!next) break;
                    next.used = true;
                    p = next.i === p ? next.j : next.i;
                    chain.push(p);
                    radii.push(next.radius);
                }
            }
            const r = radii.reduce((sum, r) => sum + r, 0) / radii.length;
            const isFree = p => adj.get(p).length===1 && !roots.includes(p);
            addCurve(segments, chain, w, r, 2, seed, tips, isFree(chain[0]), isFree(chain.at(-1)));
        }
    }

    function displacement(x, y, seed, vertical) {
        return vertical
            ? 4.7 * (noise(x * .056, y * .056, seed + 811) - .5) + 1.1 * (noise(x * .18, y * .18, seed + 183) - .5)
            : 4.7 * (noise(x * .055, y * .055, seed + 601) - .5) + 1.1 * (noise(x * .18, y * .18, seed + 93) - .5);
    }

    // Follow a solved supply route from its root to a real sink. Record confluences
    // before the material warp, then invert that warp to register picks on the plate.
    function selectableRoutes(network, parents, sinks, roots, arrival, w, h, seed) {
        const paths = [], spacing = Math.max(3, Math.min(w,h) * .042);
        for (const sink of [...sinks].sort((a,b) => b.demand - a.demand)) {
            if (paths.length >= 90) break;
            const x = sink.p % w, y = Math.floor(sink.p / w);
            if (paths.some(r => Math.hypot(r.x-x,r.y-y) < spacing)) continue;
            const nodes = [];
            for (let p=sink.p; p >= 0; p=parents[p]) nodes.push(p);
            if (nodes.length < 5 || !roots.includes(nodes.at(-1))) continue;
            nodes.reverse();
            const points=[], times=[], junctions=[];
            const barriers=nodes.map((p,i)=>i===0 || i===nodes.length-1 || (network.adj.get(p)?.length || 0)!==2);
            for (let j=0; j<nodes.length; j++) {
                const p=nodes[j], edges=network.adj.get(p) || [];
                const junction=edges.length >= 3;
                if (j && j<nodes.length-1 && !junction && j%2) continue;
                const neighbour=nodes[j+1] ?? nodes[j-1];
                const edge=edges.find(e => e.i === neighbour || e.j === neighbour);
                let span=0;
                while(!barriers[j] && span<5 && !barriers[j-span] && !barriers[j+span]) span++;
                let gx=0,gy=0,total=0;
                for(let k=-span;k<=span;k++) {
                    const f=1+span-Math.abs(k),q=nodes[j+k]; gx+=(q%w)*f;gy+=Math.floor(q/w)*f;total+=f;
                }
                gx/=total;gy/=total;
                let px=gx, py=gy;
                for (let k=0;k<5;k++) {
                    const nx=gx-displacement(px,py,seed,false), ny=gy-displacement(px,py,seed,true);
                    px=nx; py=ny;
                }
                if (junction) junctions.push(points.length);
                points.push([clamp(px/Math.max(1,w-1)), clamp(py/Math.max(1,h-1)), edge?.radius || .5]);
                times.push(arrival[p]);
            }
            paths.push({x,y,points,times,junctions});
        }
        return paths;
    }

    function build(a, settings) {
        const { w, h } = a,
            n = w * h,
            density = settings.scale / 100,
            depth = settings.depth / 100;
        const seed = 17917 + (settings.variant || 0) * 13933;
        const rx = Math.round(clamp(settings.origin?.x ?? 0) * (w - 1)),
            ry = Math.round(clamp(settings.origin?.y ?? 0) * (h - 1));
        const shelter = a.shelter.slice();
        for (let p = 0; p < n; p++) {
            shelter[p] = Math.max(a.guide?.protect[p] ?? 0, shelter[p] * (1 - (a.guide?.feed[p] ?? 0)));
        }
        const automatic = anchors(a, depth, shelter);
        let placedRoot = rx + ry * w;
        if (settings.origin && (a.guide?.protect[placedRoot] ?? 0) >= .92) {
            let distance = Infinity;
            for (let p = 0; p < n; p++) {
                if (a.guide.protect[p] >= .92 || a.rgba[p * 4 + 3] < 20) continue;
                const d = ((p % w) - rx) ** 2 + (Math.floor(p / w) - ry) ** 2;
                if (d < distance) { distance = d; placedRoot = p; }
            }
        }
        const rng = random(seed),
            // An existing fibre can extend beyond a transparent source silhouette.
            // Its held junction is itself a substrate for this directed edit.
            roots = settings.origin && (automatic.length || settings.target) ? [placedRoot] : automatic,
            unit = Math.max(3, Math.min(w, h));
        if (!roots.length) return { empty: true };
        const terrain = new Float32Array(n),
            nutrient = new Float32Array(n);
        const peak = Math.max(0.08, ...roots.map((p) => a.subject[p]));
        for (let p = 0; p < n; p++) {
            const x = p % w,
                y = Math.floor(p / w);
            const patch = noise(x / (unit * 0.15), y / (unit * 0.15), seed);
            const host = clamp(a.subject[p] / peak);
            const feed = a.guide?.feed[p] ?? 0;
            nutrient[p] = (0.55 * host + 0.22 * a.edges[p] + 0.23 * patch + 1.4 * feed) * (1 - .84 * shelter[p]);
            const substrate =
                (0.58 + 1.32 * (1 - host) ** 2 + 0.62 * (1 - patch)) * (1 + depth * (1 - a.depth[p]) * 0.46) +
                0.24 * (1 - a.rgba[4 * p + 3] / 255);
            terrain[p] = (a.guide?.protect[p] ?? 0) >= .92 ? Infinity :
                substrate * (1 + 4.8 * shelter[p] ** 2) / (1 + 2.6 * feed);
        }
        const fibres = orientation(a, 0.6 + 2.4 * depth);
        const { time: arrival } = travel(w, h, roots, terrain, a.depth, 8 * depth, fibres);
        for (let p = 0; p < n; p++) arrival[p] = Math.min(8, arrival[p] / (unit * 1.45));
        const trail = trails(a, arrival, density, nutrient, rng);
        const capillaries = trails(a, arrival, density, nutrient, rng, 0.37);
        const sinks = [],
            tile = Math.max(3, Math.round(unit * (0.081 - 0.035 * density)));
        for (let y = 0; y < h; y += tile)
            for (let x = 0; x < w; x += tile) {
                let best = -1,
                    bestScore = 0;
                for (let i = 0; i < 9; i++) {
                    const q =
                        Math.min(w - 1, x + Math.floor(rng() * tile)) +
                        Math.min(h - 1, y + Math.floor(rng() * tile)) * w;
                    if (arrival[q] > 1.07 || arrival[q] < 0.025) continue;
                    const score = (0.21 + nutrient[q]) * (0.45 + trail[q]) * (0.6 + rng() * 0.4);
                    if (score > bestScore) {
                        bestScore = score;
                        best = q;
                    }
                }
                if (best >= 0) sinks.push({ p: best, demand: (0.45 + nutrient[best] + 0.65 * rng()) * (1 + 3 * (a.guide?.feed[best] ?? 0)) });
            }
        // Concentrate transport around a few feeding fronts. Peripheral
        // terminals retain much smaller demand and form tapering collector veins.
        const fronts = [];
        if (settings.target) {
            const x = Math.round(settings.target[0]*(w-1)), y = Math.round(settings.target[1]*(h-1));
            const p=x+y*w;
            if (Number.isFinite(terrain[p])) {
                sinks.push({p, demand:8});
                fronts.push({x,y,p});
            }
        }
        for (const wanted of [0.4, 0.22, 0.71, 0.94]) {
            let best = null,
                rank = -Infinity;
            for (const sink of sinks) {
                const x = sink.p % w,
                    y = Math.floor(sink.p / w);
                if (fronts.some((f) => Math.hypot(x - f.x, y - f.y) < unit * 0.19)) continue;
                const margin = Math.min(x, w - x - 1, y, h - y - 1) / unit;
                const s =
                    1.1 * nutrient[sink.p] +
                    0.29 * Math.min(1, margin * 7) +
                    0.21 * noise(x * 0.029, y * 0.029, seed + 12) -
                    2.7 * Math.abs(arrival[sink.p] - wanted);
                if (s > rank) {
                    rank = s;
                    best = sink;
                }
            }
            if (best) fronts.push({ x: best.p % w, y: Math.floor(best.p / w), p: best.p });
        }
        for (const sink of sinks) {
            let feed = 0.055;
            for (let f = 0; f < fronts.length; f++) {
                const dx = (sink.p % w) - fronts[f].x,
                    dy = Math.floor(sink.p / w) - fronts[f].y;
                feed += (f === 0 ? 3.1 : 1.65) * Math.exp(-(dx * dx + dy * dy) / (unit * unit * 0.012));
            }
            sink.demand *= feed;
        }
        const cost = new Float32Array(n);
        const routes = [trail, capillaries].map((field) => {
            for (let p = 0; p < n; p++) cost[p] = (0.27 + terrain[p] * 0.63) / (0.34 + 0.72 * field[p]);
            return travel(w, h, roots, cost, a.depth, 3.5 * depth, fibres).parent;
        });
        const parents = routes[0],
            segments = [], tips = [];
        const network = transport(routes, sinks, roots, w, n);
        transportCurves(network, w, seed, segments, tips, roots);
        // Only confluences with appreciable through-flow form a swollen,
        // transparent junction. Its long axis follows its supplying tube.
        const lenses = [];
        const candidatesByFlow = [...network.adj.entries()]
            .filter(([p, edges]) => edges.length >= 3 && arrival[p] > 0.04)
            .sort((a, b) => Math.max(...b[1].map((e) => e.flow)) - Math.max(...a[1].map((e) => e.flow)));
        for (const [p, edges] of candidatesByFlow) {
            const feed = edges.reduce((best, e) => (e.flow > best.flow ? e : best));
            const x = p % w,
                y = Math.floor(p / w);
            if (feed.flow < 2 || lenses.some((l) => Math.hypot(x - l.x, y - l.y) < unit * 0.15)) continue;
            const q = feed.i === p ? feed.j : feed.i;
            const angle = Math.atan2(Math.floor(q / w) - y, (q % w) - x);
            const r = Math.min(4.1, 0.72 + feed.radius * 1.38);
            lenses.push({ x, y, r, angle });
            if (lenses.length === 6) break;
        }
        // The deposited field retains loops after thinning. Recover continuous
        // centrelines so even the finest tubes render at the output resolution.
        traceTrails(trail, w, h, 0.89, 0.34, 1, seed, segments, tips);
        traceTrails(capillaries, w, h, 0.9, 0.23, 0, seed, segments, tips);
        let red = 0,
            green = 0,
            blue = 0,
            mass = 0;
        for (let p = 0; p < n; p++) {
            const f = (Math.max(0, 1 - arrival[p] / 0.4) * a.rgba[p * 4 + 3]) / 255;
            red += a.rgba[4 * p] * f;
            green += a.rgba[4 * p + 1] * f;
            blue += a.rgba[4 * p + 2] * f;
            mass += f;
        }
        const fans = [];
        for (const [index, front] of fronts.entries()) {
            const { p, x, y } = front;
            let back = p;
            for (let n = 0; n < 12 && parents[back] >= 0; n++) back = parents[back];
            const angle = Math.atan2(y - Math.floor(back / w), x - (back % w));
            const span = unit * (index === 0 ? 0.172 : 0.082 + 0.037 * rng());
            fans.push({
                x,
                y,
                angle,
                span,
                width: span * (0.58 + 0.25 * rng()),
                twist: (rng() - 0.5) * 0.81,
                phase: 6.28 * rng(),
                birth: arrival[p],
            });
        }
        return {
            w,
            h,
            roots,
            shelter,
            selectable: selectableRoutes(network, parents, sinks, roots, arrival, w, h, seed),
            arrival,
            trail,
            capillaries,
            segments: new Float32Array(segments),
            tips: new Float32Array(tips),
            fans,
            lenses,
            seed,
            tint: [red, green, blue].map((c) => c / Math.max(0.001, mass)),
        };
    }

    // A terminal tube opens into a sheet. Polar ribs branch as the sheet
    // widens; distal lobes expose a thin, porous margin in the same coordinates.
    function fanMembranes(net, width, height, limit) {
        const film = new Float32Array(width * height);
        const fibre = new Float32Array(width * height);
        const size = width / net.w;
        for (const f of net.fans) {
            const opening = smooth(f.birth - 0.025, f.birth + 0.15, limit);
            if (opening < 0.015) continue;
            const span = f.span * (0.32 + 0.68 * opening),
                spread = f.width * opening;
            const cx = (f.x + 0.5) * size,
                cy = (f.y + 0.5) * size;
            const dx = Math.cos(f.angle),
                dy = Math.sin(f.angle);
            const extent = (1.5 * span + spread) * size;
            for (let y = Math.max(0, Math.floor(cy - extent)); y < Math.min(height, cy + extent); y++) {
                for (let x = Math.max(0, Math.floor(cx - extent)); x < Math.min(width, cx + extent); x++) {
                    const xx = (x - cx) / size,
                        yy = (y - cy) / size;
                    const axial = (xx * dx + yy * dy) / span;
                    if (axial < -0.03 || axial > 1.22) continue;
                    const lateral = (-xx * dy + yy * dx) / Math.max(0.01, spread) - f.twist * axial ** 2;
                    const radius = Math.hypot(axial, 0.86 * lateral);
                    const angle = Math.atan2(lateral, Math.max(0.002, axial));
                    const lobe =
                        Math.sin(4.7 * angle + f.phase) +
                        0.52 * Math.sin(10.3 * angle - 0.7 * f.phase) +
                        0.24 * Math.cos(18 * angle + f.phase);
                    const edge = 0.84 + 0.15 * lobe + 0.06 * Math.sin(angle * 2.1 + 0.4 * f.phase);
                    const side =
                        0.55 +
                        0.28 * Math.sin(Math.min(1, radius) * 2.6) +
                        0.13 * Math.sin(8 * radius + f.phase);
                    const flank = side - Math.abs(angle + 0.14 * Math.sin(radius * 3 + f.phase));
                    const skin =
                        smooth(-0.012, 0.025, edge - radius) * smooth(-0.028, 0.046, flank) * opening;
                    if (skin < 0.002) continue;
                    const phase =
                        angle +
                        0.091 * Math.sin(radius * 5 + angle * 3 + f.phase) +
                        0.042 * Math.sin(10 * angle - 4 * radius);
                    const rib = (0.5 + 0.5 * Math.cos(phase * 31 + f.phase)) ** 6;
                    const small =
                        (0.5 +
                            0.5 *
                                Math.cos(phase * 73 + 1.5 * f.phase + 2.4 * Math.sin(radius * 8 + angle))) **
                        7;
                    const channels = Math.max(rib, small * smooth(0.19, 0.76, radius) * 0.69);
                    // Anisotropic cells are elongated along the incoming stream.
                    // Their walls broaden and merge into a continuous advancing lip.
                    const cu = phase * (4.4 + radius * 1.8) + 0.42 * Math.sin(radius * 6 + phase * 3);
                    const cv = radius * 3.6 + 0.38 * Math.sin(phase * 5 + f.phase);
                    let first = 8,
                        second = 8;
                    for (let j = -1; j <= 1; j++)
                        for (let i = -1; i <= 1; i++) {
                            const ix = Math.floor(cu) + i,
                                iy = Math.floor(cv) + j;
                            const du = ix + 0.14 + 0.72 * noise(ix * 2.35, iy * 1.49, net.seed + 31) - cu;
                            const dv = iy + 0.14 + 0.72 * noise(ix * 2.19, iy * 1.76, net.seed + 53) - cv;
                            const dist = du * du + dv * dv;
                            if (dist < first) {
                                second = first;
                                first = dist;
                            } else if (dist < second) second = dist;
                        }
                    const wall = 1 - smooth(0.02, 0.25, Math.sqrt(second) - Math.sqrt(first));
                    const advancing = smooth(0.56, 0.96, radius / Math.max(0.3, edge));
                    const pore = smooth(0.23, 0.68, wall + 0.38 * channels + 0.49 * advancing);
                    const lip = Math.exp(-((edge - radius - 0.036) ** 2) / 0.0015);
                    const edgeVeins = wall * (0.28 + 0.65 * advancing);
                    const p = y * width + x;
                    film[p] = Math.max(film[p], skin * (0.26 + 0.66 * advancing + 0.15 * lip) * pore);
                    fibre[p] = Math.max(
                        fibre[p],
                        skin * (0.56 * channels * (1 - 0.54 * radius) + 0.38 * edgeVeins + 0.3 * lip),
                    );
                }
            }
        }
        return { film, fibre };
    }

    function material(net, a, settings, detail = 3) {
        if (net.empty) return { empty: true };
        const { w, h, arrival, trail, capillaries, seed } = net;
        const scale = Math.max(1, Math.min(6, Math.ceil(detail)));
        const mw = w * scale,
            mh = h * scale,
            level = new Float32Array(mw * mh);
        const pigment = new Uint8ClampedArray(mw * mh * 4);
        const semantic = new Uint8ClampedArray(pigment.length);
        const age = (settings.age ?? 64) / 100;
        const limit = 0.035 + 1.05 * (settings.focus / 100) ** 1.22 * (.19 + .81 * smooth(0, .68, age));
        const relief = (settings.relief ?? 65) / 100,
            strength = settings.depth / 100;
        const { film, fibre } = fanMembranes(net, mw, mh, limit);
        const tubes = tubeSurface(net, scale, limit, age);
        const lens = new Float32Array(mw * mh);
        for (const l of net.lenses) {
            const opening = smooth(-0.015, 0.07, limit - net.arrival[Math.round(l.y) * w + Math.round(l.x)]);
            if (!opening) continue;
            const radius = l.r * opening,
                ex = Math.cos(l.angle),
                ey = Math.sin(l.angle),
                extent = radius * 1.7;
            for (
                let y = Math.max(0, Math.floor((l.y + 0.5 - extent) * scale));
                y < Math.min(mh, (l.y + 0.5 + extent) * scale);
                y++
            )
                for (
                    let x = Math.max(0, Math.floor((l.x + 0.5 - extent) * scale));
                    x < Math.min(mw, (l.x + 0.5 + extent) * scale);
                    x++
                ) {
                    const xx = (x + 0.5) / scale - 0.5 - l.x,
                        yy = (y + 0.5) / scale - 0.5 - l.y;
                    const d =
                        ((xx * ex + yy * ey) / (1.55 * radius)) ** 2 +
                        ((yy * ex - xx * ey) / (0.82 * radius)) ** 2;
                    if (d < 1) lens[y * mw + x] = Math.max(lens[y * mw + x], Math.sqrt(1 - d));
                }
        }
        const optics = new Uint8ClampedArray(pigment.length);
        for (let y = 0, p = 0; y < mh; y++)
            for (let x = 0; x < mw; x++, p++) {
                const gx = (x + 0.5) / scale - 0.5,
                    gy = (y + 0.5) / scale - 0.5;
                const t = sample(arrival, w, h, gx, gy);
                if (t > limit + 0.07 && !film[p] && !fibre[p]) continue;
                const grain = noise(gx * 0.23, gy * 0.23, seed + 5);
                const edge = limit - t + (grain - 0.5) * 0.064;
                const inside = smooth(-0.027, 0.075, edge);
                const v = sample(trail, w, h, gx, gy),
                    fine = sample(capillaries, w, h, gx, gy);
                const tube = tubes.height[p];
                const lifted = smooth(
                    0.018,
                    0.15,
                    sample(a.depth, w, h, gx + 2, gy - 2) - sample(a.depth, w, h, gx, gy),
                );
                const contact = (1 - 0.68 * strength * lifted) * (0.4 + 0.6 * smooth(0, 0.051, t));
                const capillaryBed = 0.14 * smooth(0.7, 2.4, v) * smooth(0.85, 2.7, fine) * (1 - .86 * smooth(.26, .8, age - .48 * t));
                const micro = noise(gx * 1.3, gy * 1.3, seed + 731);
                level[p] =
                    contact *
                    (inside * (tube + capillaryBed) + 0.65 * film[p] + fibre[p]) *
                    (0.985 + 0.035 * micro);
                level[p] = Math.max(level[p], lens[p] * 1.95);
                semantic[4*p] = 255 * clamp(contact * (inside * (tubes.cover[p] + .45*capillaryBed) + fibre[p]));
                semantic[4*p+1] = 255 * clamp(contact * film[p] + lens[p]);
                semantic[4*p+2] = 255 * clamp(contact * inside * tubes.core[p]);
                pigment[p * 4 + 3] =
                    255 *
                    contact *
                    clamp(
                        inside * (tubes.cover[p] + capillaryBed * 0.45) +
                            film[p] +
                            fibre[p] * 1.2 +
                            lens[p] * 3,
                    );
            }
        const tint = net.tint,
            maxChannel = Math.max(35, ...tint);
        let sumX = 0,
            sumY = 0;
        for (let y = 1; y < h - 1; y++)
            for (let x = 1, p = y * w + 1; x < w - 1; x++, p++) {
                const f = Math.max(0, 1 - arrival[p] / limit);
                sumX += f * (a.light[p + 1] - a.light[p - 1]);
                sumY += f * (a.light[p + w] - a.light[p - w]);
            }
        const mag = Math.hypot(sumX, sumY);
        let lx = -0.71,
            ly = -0.71;
        if (mag > 1) {
            lx = mix(lx, sumX / mag, 0.52);
            ly = mix(ly, sumY / mag, 0.52);
        }
        const len = Math.max(0.01, Math.hypot(lx, ly));
        lx /= len;
        ly /= len;
        const finish = settings.finish || 'nacre';
        const amber = finish === 'amber',
            darkfield = finish === 'darkfield';
        const warmth = amber ? [91, 28, -66] : [44, 22, -24];
        const sheen = amber ? [251, 221, 160] : [208, 248, 238];
        for (let y = 0, p = 0; y < mh; y++)
            for (let x = 0; x < mw; x++, p++) {
                const i = p * 4,
                    coverage = pigment[i + 3] / 255;
                const shadow = sample(level, mw, mh, x + lx * 1.15 * scale, y + ly * 1.15 * scale);
                if (!coverage && shadow < 0.015) continue;
                const gx =
                    (level[p + (x ? -1 : 0)] - level[p + (x < mw - 1 ? 1 : 0)]) *
                    scale *
                    (1.05 + relief * 1.9);
                const gy =
                    (level[p - (y ? mw : 0)] - level[p + (y < mh - 1 ? mw : 0)]) *
                    scale *
                    (1.05 + relief * 1.9);
                const norm = 1 / Math.sqrt(1 + gx * gx + gy * gy),
                    slope = (gx * lx + gy * ly) * norm;
                const diffuse = clamp(0.56 + 0.47 * (0.64 * norm + 0.77 * slope), 0.3, 1.2);
                const specular = (0.22 + 0.85 * relief) * Math.max(0, 0.91 * norm + 0.41 * slope) ** 19;
                const q = Math.floor(y / scale) * w + Math.floor(x / scale);
                const lit = 0.48 + 0.57 * a.light[q] + 0.065 * norm;
                const transmission = film[p] * (0.35 + 0.74 * (1 - norm)) + 0.33 * fibre[p];
                const occlusion =
                    (clamp((shadow - level[p] * 0.25) * (0.15 + relief * 0.33), 0, 0.54) *
                        a.rgba[q * 4 + 3]) /
                    255;
                const alpha = coverage + (1 - coverage) * occlusion;
                const liquid = clamp(lens[p] * 1.32 + 0.76 * film[p] + 0.18 * tubes.core[p]) * coverage;
                optics[i] = 128 + 124 * gx * norm;
                optics[i + 1] = 128 + 124 * gy * norm;
                optics[i + 2] = liquid * (darkfield ? 28 : amber ? 140 : 207);
                optics[i + 3] = 255 * clamp(0.38 * specular + 0.43 * (1 - norm) + 0.2 * lens[p]);
                for (let k = 0; k < 3; k++) {
                    const local =
                        a.rgba[q * 4 + k] / Math.max(48, a.rgba[q * 4], a.rgba[q * 4 + 1], a.rgba[q * 4 + 2]);
                    const chroma = (0.69 * tint[k]) / maxChannel + 0.31 * local;
                    const tissue = (23 + 167 * chroma + warmth[k] * (0.44 + 0.44 * clamp(level[p]))) * lit;
                    const lumen = tubes.core[p] * (0.72 + 0.28 * a.light[q]);
                    const surface = tissue * diffuse + specular * (58 + 49 * chroma);
                    const rim = (1 - norm) ** 1.6;
                    const nacre =
                        transmission * (sheen[k] - tissue) +
                        (amber ? 0 : rim * (k === 2 ? 31 : k === 1 ? 15 : -6));
                    const glaze = surface + nacre + lumen * (k === 2 ? 7 : k === 1 ? 28 : 49);
                    const filmColour = k === 0 ? -9 : k === 1 ? 22 : 45;
                    const reflectedSky = (lens[p] + film[p]) * (rim + 0.35 * specular) * filmColour;
                    const emission = (0.68 * rim + 0.83 * lumen + 0.67 * fibre[p]) * (100 + 155 * chroma);
                    const colour = darkfield
                        ? 0.27 * surface + emission + specular * 77 + 0.25 * nacre
                        : glaze + (amber ? 0 : reflectedSky);
                    pigment[i + k] =
                        clamp(colour, 0, 255) * coverage + (1 - coverage) * occlusion * (0.12 * tint[k]);
                }
                pigment[i + 3] = alpha * 255;
            }
        const warped = new Uint8ClampedArray(pigment.length),
            warpedOptics = new Uint8ClampedArray(pigment.length),
            warpedSemantic = new Uint8ClampedArray(pigment.length);
        for (let y = 0, p = 0; y < mh; y++)
            for (let x = 0; x < mw; x++, p++) {
                const gx = x / scale,
                    gy = y / scale;
                const ox = displacement(gx,gy,seed,false), oy = displacement(gx,gy,seed,true);
                const sx = clamp(x + ox * scale, 0, mw - 1),
                    sy = clamp(y + oy * scale, 0, mh - 1);
                const ix = Math.floor(sx),
                    iy = Math.floor(sy),
                    p0 = (iy * mw + ix) * 4,
                    p1 = p0 + (ix < mw - 1 ? 4 : 0),
                    by = iy < mh - 1 ? mw * 4 : 0;
                // Apply protection after optical warping, including cast shadows.
                const exposure = 1 - sample(net.shelter, w, h, (x + .5) / scale - .5, (y + .5) / scale - .5);
                for (let k = 0; k < 4; k++) {
                    warpedSemantic[4*p+k] = k === 3 ? 255*(1-exposure) : mix(
                        mix(semantic[p0+k],semantic[p1+k],sx-ix),
                        mix(semantic[p0+by+k],semantic[p1+by+k],sx-ix),sy-iy) * exposure;
                    warped[4 * p + k] = mix(
                        mix(pigment[p0 + k], pigment[p1 + k], sx - ix),
                        mix(pigment[p0 + by + k], pigment[p1 + by + k], sx - ix),
                        sy - iy,
                    ) * exposure;
                    warpedOptics[4 * p + k] = mix(
                        mix(optics[p0 + k], optics[p1 + k], sx - ix),
                        mix(optics[p0 + by + k], optics[p1 + by + k], sx - ix),
                        sy - iy,
                    );
                }
            }
        const candidates = [];
        for (const path of net.selectable || []) {
            const end = path.times.findIndex(t => t > limit);
            const points = path.points.slice(0, end < 0 ? undefined : end);
            if (points.length < 4) continue;
            const last = points.at(-1);
            if (candidates.some(r => Math.hypot((r.points.at(-1)[0]-last[0])*w,(r.points.at(-1)[1]-last[1])*h)<2.5)) continue;
            candidates.push({points,junctions:path.junctions.filter(j=>j<points.length)});
        }
        return { w: mw, h: mh, pigment: warped, optics: warpedOptics, semantic:warpedSemantic, candidates, seed, scale };
    }
    function composite(pixels, w, h, yStart, mat, intensity, source) {
        if (mat.empty || !intensity) return;
        const d = pixels.data,
            ink = mat.pigment,
            aw = mat.w,
            ah = mat.h;
        const sx = aw / w,
            sy = ah / h,
            opacity = intensity / 100;
        const glass = mat.optics,
            bend = Math.max(w / aw, h / ah) * mat.scale * 2.4;
        // Export supplies an unmodified source strip with a sampling halo.
        const plate = source || { data: pixels.data.slice(), top: yStart, height: pixels.height };
        function refracted(x, y, channel) {
            x = clamp(x, 0, w - 1);
            y = clamp(y - plate.top, 0, plate.height - 1);
            const ix = Math.floor(x),
                iy = Math.floor(y),
                k = (iy * w + ix) * 4,
                dx = ix < w - 1 ? 4 : 0,
                dy = iy < plate.height - 1 ? w * 4 : 0;
            const src = plate.data;
            return mix(
                mix(src[k + channel], src[k + dx + channel], x - ix),
                mix(src[k + dy + channel], src[k + dy + dx + channel], x - ix),
                y - iy,
            );
        }
        for (let row = 0; row < pixels.height; row++) {
            const y = yStart + row,
                fy = clamp((y + 0.5) * sy - 0.5, 0, ah - 1),
                iy = Math.floor(fy);
            for (let x = 0; x < w; x++) {
                const fx = clamp((x + 0.5) * sx - 0.5, 0, aw - 1),
                    ix = Math.floor(fx);
                const p = (iy * aw + ix) * 4,
                    q = p + (ix < aw - 1 ? 4 : 0);
                const below = iy < ah - 1 ? aw * 4 : 0,
                    u = fx - ix,
                    v = fy - iy;
                const a0 = (1 - u) * (1 - v),
                    a1 = u * (1 - v),
                    a2 = (1 - u) * v,
                    a3 = u * v;
                const alpha =
                    ((ink[p + 3] * a0 + ink[q + 3] * a1 + ink[p + below + 3] * a2 + ink[q + below + 3] * a3) *
                        opacity) /
                    255;
                if (alpha < 0.0001) continue;
                const i = (row * w + x) * 4,
                    retained = (d[i + 3] / 255) * (1 - alpha);
                const outAlpha = alpha + retained;
                const at = (v >= 0.5 ? below : 0) + (u >= 0.5 ? q : p);
                const clear = glass[at + 2] / 255;
                const offsetX = ((glass[at] - 128) / 124) * bend,
                    offsetY = ((glass[at + 1] - 128) / 124) * bend;
                for (let k = 0; k < 3; k++) {
                    let col =
                        ink[p + k] * a0 + ink[q + k] * a1 + ink[p + below + k] * a2 + ink[q + below + k] * a3;
                    if (clear > 0.012) {
                        const dispersion = 1 + ((k - 1) * 0.16 * glass[at + 3]) / 255;
                        const rx = x + offsetX * dispersion,
                            ry = y + offsetY * dispersion;
                        const trans = (clear * refracted(rx, ry, 3)) / 255;
                        col = mix(
                            col,
                            ((refracted(rx, ry, k) * 0.93 + glass[at + 3] * 0.15) * alpha) / opacity,
                            trans,
                        );
                    }
                    d[i + k] = (d[i + k] * retained + col * opacity) / outAlpha;
                }
                d[i + 3] = outAlpha * 255;
            }
        }
    }
    return { build, material, composite };
}
window.Physarum = createPhysarum();

// Keep one topology per worker and coalesce slider gestures. Export requests
// keep their own immutable settings and are never discarded as stale previews.
function createGrowthRenderer() {
    const ids = new WeakMap(),
        queue = [];
    let serial = 0,
        running = null,
        last = null,
        worker = null,
        workerDisabled = false;
    let sentAnalysis = 0,
        localKey = '',
        localNet;
    const localEditor=createAnatomyEngine(window.Physarum);
    function runLocally(task) {
        if (localKey !== task.topology) {
            localNet = window.Physarum.build(task.analysis, task.settings);
            localKey = task.topology;
        }
        return localEditor.prepare(localNet, task.analysis, task.settings, task.detail, task.base, task.anatomy);
    }
    function finish(error, result) {
        const task = running;
        running = null;
        if (error) task.reject(error);
        else {
            last = { key: task.key, result };
            task.resolve(result);
        }
        pump();
    }
    function fallback() {
        if (worker) worker.terminate();
        worker = null;
        workerDisabled = true;
        try {
            finish(null, runLocally(running));
        } catch (error) {
            finish(error);
        }
    }
    function pump() {
        if (running || !queue.length) return;
        running = queue.shift();
        if (last?.key === running.key) {
            finish(null, last.result);
            return;
        }
        if (workerDisabled) {
            fallback();
            return;
        }
        try {
            if (!worker) {
                const code =
                    createRouteMaterials.toString() + "\n" + createAnatomyEngine.toString() + "\n" + createPhysarum.toString() +
                    `
                    const engine=createPhysarum(), editor=createAnatomyEngine(engine); let analysis, topology, network;
                    self.onmessage=({data:m})=>{
                        try {
                            if (m.analysis) analysis=m.analysis;
                            if (topology!==m.topology) { network=engine.build(analysis,m.settings); topology=m.topology; }
                            const result=editor.prepare(network,analysis,m.settings,m.detail,m.base,m.anatomy);
                            self.postMessage({result});
                        } catch (error) { self.postMessage({error:String(error)}); }
                    };`;
                const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
                try {
                    worker = new Worker(url);
                } finally {
                    URL.revokeObjectURL(url);
                }
                worker.onmessage = (e) => finish(e.data.error ? Error(e.data.error) : null, e.data.result);
                worker.onerror = (event) => {
                    event.preventDefault();
                    fallback();
                };
            }
            const { analysis, id, detail, topology, settings, base, anatomy } = running;
            worker.postMessage({
                analysis: sentAnalysis === id ? null : analysis, base, anatomy,
                detail,
                topology,
                settings,
            });
            sentAnalysis = id;
        } catch {
            fallback();
        }
    }
    return (analysis, controls, width, height, exporting = false, anatomy) => {
        if (!ids.has(analysis.depth)) ids.set(analysis.depth, ++serial);
        if (analysis.guide && !ids.has(analysis.guide)) ids.set(analysis.guide, ++serial);
        const id = ids.get(analysis.depth) + '/' + (ids.get(analysis.guide) || 0),
            settings = { ...controls };
        const detail = Math.max(1, Math.min(6, Math.ceil(Math.max(width / analysis.w, height / analysis.h))));
        const topology = JSON.stringify([
            id,
            settings.scale,
            settings.depth,
            settings.variant,
            settings.origin,
        ]);
        const base = JSON.stringify([topology, settings.focus, settings.age, settings.relief, settings.finish, detail]);
        if(anatomy && !ids.has(anatomy)) ids.set(anatomy,++serial);
        const key=base+'@'+(ids.get(anatomy)||0);
        if (last?.key === key) return Promise.resolve(last.result);
        const existing = [running, ...queue].find((t) => t?.key === key);
        if (existing) {
            existing.exporting ||= exporting;
            return existing.promise;
        }
        for (let i = queue.length - 1; i >= 0; i--) {
            if (!queue[i].exporting && !exporting) queue.splice(i, 1)[0].resolve(null);
        }
        let resolve, reject;
        const promise = new Promise((ok, fail) => {
            resolve = ok;
            reject = fail;
        });
        queue.push({
            analysis: { ...analysis },
            id,
            settings,
            detail,
            topology,
            key,
            exporting, base, anatomy,
            promise,
            resolve,
            reject,
        });
        pump();
        return promise;
    };
}
