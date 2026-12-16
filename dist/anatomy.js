// Spatial edits use the artwork coordinate system at every render resolution.
function createAnatomyEngine(engine) {
    const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
    const ease = (t) => {
        t = clamp(t);
        return t * t * (3 - 2 * t);
    };
    const names = ['pigment', 'optics', 'semantic'];
    const skin = createRouteMaterials();
    let cachedKey, cachedRaw, cachedComposition, compositionKey;
    const cachedLocal = new Map();
    function signature(a, s) {
        // Include imported relief and painted instructions so a held patch can
        // survive a changed substrate, as well as changes to the colony seed.
        let hash = 2166136261;
        for (let i = 0; i < a.w * a.h; i++) {
            const value =
                Math.round(a.depth[i] * 1023) +
                1024 * Math.round((a.guide?.feed[i] || 0) * 255) +
                262144 * Math.round((a.guide?.protect[i] || 0) * 255);
            hash = Math.imul(hash ^ value, 16777619);
        }
        return [
            a.w,
            a.h,
            hash,
            s.variant,
            s.origin?.x,
            s.origin?.y,
            s.scale,
            s.depth,
            s.focus,
            s.age,
            s.relief,
            s.finish,
        ].join('/');
    }
    function pathMask(route, a, scale) {
        const points = route.points,
            w = a.w * scale,
            h = a.h * scale;
        const xyz = points.map(([x, y, r]) => [
            (x * (a.w - 1) + 0.5) * scale - 0.5,
            (y * (a.h - 1) + 0.5) * scale - 0.5,
            (2.2 + 1.65 * r) * scale,
        ]);
        // A confluence contains a small swollen lens as well as its centreline.
        const junction = xyz[route.junction];
        if (junction) junction[2] = Math.max(junction[2], 4.6 * scale);
        let left = w - 1,
            right = 0,
            top = h - 1,
            bottom = 0;
        for (const [x, y, r] of xyz) {
            left = Math.min(left, Math.floor(x - r - scale));
            right = Math.max(right, Math.ceil(x + r + scale));
            top = Math.min(top, Math.floor(y - r - scale));
            bottom = Math.max(bottom, Math.ceil(y + r + scale));
        }
        left = clamp(left, 0, w - 1);
        right = clamp(right, 0, w - 1);
        top = clamp(top, 0, h - 1);
        bottom = clamp(bottom, 0, h - 1);
        const width = right - left + 1,
            weights = new Uint8Array(width * (bottom - top + 1));
        for (let j = 1; j < xyz.length; j++) {
            const [x0, y0, r0] = xyz[j - 1],
                [x1, y1, r1] = xyz[j],
                r = Math.max(r0, r1) + scale;
            const dx = x1 - x0,
                dy = y1 - y0,
                denom = dx * dx + dy * dy;
            for (
                let y = Math.max(top, Math.floor(Math.min(y0, y1) - r));
                y <= Math.min(bottom, Math.ceil(Math.max(y0, y1) + r));
                y++
            )
                for (
                    let x = Math.max(left, Math.floor(Math.min(x0, x1) - r));
                    x <= Math.min(right, Math.ceil(Math.max(x0, x1) + r));
                    x++
                ) {
                    const t = denom ? clamp(((x - x0) * dx + (y - y0) * dy) / denom) : 0;
                    const d = Math.hypot(x - x0 - t * dx, y - y0 - t * dy);
                    const v = 255 * ease(1 + (r0 + t * (r1 - r0) - d) / scale),
                        i = (y - top) * width + x - left;
                    if (v > weights[i]) weights[i] = Math.round(v);
                }
        }
        return { left, top, right, bottom, width, weights };
    }
    const bytesToText = (bytes) => {
        let out = '';
        for (let i = 0; i < bytes.length; i += 16384) out += String.fromCharCode(...bytes.subarray(i, i + 16384));
        return btoa(out);
    };
    function capture(mat, a, route) {
        if (!mat?.pigment) return null;
        const m = pathMask(route, a, mat.scale),
            runs = [],
            buf = [];
        for (let y = m.top; y <= m.bottom; y++) {
            for (let x = m.left; x <= m.right; x++) {
                if (!m.weights[(y - m.top) * m.width + x - m.left]) continue;
                const start = x;
                for (; x <= m.right && m.weights[(y - m.top) * m.width + x - m.left]; x++) {
                    const i = 4 * (y * mat.w + x);
                    for (const key of names) for (let k = 0; k < 4; k++) buf.push(mat[key][i + k]);
                }
                runs.push(y, start, x - start);
                x--;
            }
        }
        return { key: mat.foundation, scale: mat.scale, runs, data: bytesToText(Uint8Array.from(buf)) };
    }
    function protectedFields(mat, a, routes, edits, restorePatches = false) {
        const hold = new Uint8Array(mat.w * mat.h);
        for (const route of routes) {
            const m = pathMask(route, a, mat.scale),
                patch = route.imprint;
            // During a side edit the original full-detail pixels are still available.
            // Use the saved strip only if the foundation that supplied it has changed.
            const restore =
                restorePatches &&
                patch &&
                (patch.key !== mat.foundation ||
                    (route.priorEdits &&
                        route.priorEdits !== JSON.stringify(edits.filter((e) => route.priorIds?.includes(e.id)))));
            let source, rows;
            if (restore) {
                const string = atob(patch.data);
                source = Uint8Array.from(string, (c) => c.charCodeAt(0));
                rows = new Map();
                let offset = 0;
                for (let i = 0; i < patch.runs.length; i += 3) {
                    const [y, x, len] = patch.runs.slice(i, i + 3);
                    if (!rows.has(y)) rows.set(y, []);
                    rows.get(y).push([x, len, offset]);
                    offset += len * 12;
                }
            }
            for (let y = m.top; y <= m.bottom; y++)
                for (let x = m.left; x <= m.right; x++) {
                    const weight = m.weights[(y - m.top) * m.width + x - m.left];
                    if (!weight) continue;
                    const p = y * mat.w + x;
                    hold[p] = Math.max(hold[p], weight);
                    if (!restore) continue;
                    const yy = Math.floor(((y + 0.5) * patch.scale) / mat.scale),
                        xx = Math.floor(((x + 0.5) * patch.scale) / mat.scale);
                    const run = rows.get(yy)?.find(([start, len]) => xx >= start && xx < start + len);
                    if (!run) continue;
                    const j = run[2] + 12 * (xx - run[0]);
                    // Protection painted after the lock still governs the held strip.
                    const exposure = Math.min(
                        1,
                        (255 - mat.semantic[p * 4 + 3]) / Math.max(1, 255 - source[j + 11])
                    );
                    for (const [n, key] of names.entries())
                        for (let k = 0; k < 4; k++) {
                            if (key === 'semantic' && k === 3) continue;
                            const value = source[j + n * 4 + k] * (key === 'optics' ? 1 : exposure);
                            mat[key][p * 4 + k] += ((value - mat[key][p * 4 + k]) * weight) / 255;
                        }
                }
        }
        return hold;
    }
    function domain(a, edit) {
        const ax = edit.anchor[0] * (a.w - 1),
            ay = edit.anchor[1] * (a.h - 1);
        const dx = edit.target[0] * (a.w - 1) - ax,
            dy = edit.target[1] * (a.h - 1) - ay;
        const length = Math.max(0.01, Math.hypot(dx, dy)),
            ux = dx / length,
            uy = dy / length;
        const spread = Math.max(4, Math.min(0.19 * Math.min(a.w, a.h), 0.39 * length));
        return (x, y) => {
            const along = (x - ax) * ux + (y - ay) * uy,
                across = Math.abs((x - ax) * uy - (y - ay) * ux);
            if (along <= 0 || along > length + spread) return 0;
            const t = clamp(along / length),
                width = 3 + spread * (0.22 + 0.78 * Math.sin(Math.PI * 0.68 * t));
            return (
                ease(along / 2.2) *
                ease((length + spread - along) / spread) *
                ease((width - across) / Math.max(1.6, width * 0.28))
            );
        };
    }
    function grow(a, s, e, region, detail) {
        const n = a.w * a.h,
            feed = new Float32Array(n),
            protect = new Float32Array(n);
        for (let p = 0; p < n; p++) {
            const x = p % a.w,
                y = Math.floor(p / a.w),
                field = region(x, y);
            const r = Math.hypot(x - e.anchor[0] * (a.w - 1), y - e.anchor[1] * (a.h - 1));
            const open = Math.max(field, clamp(1 - r / 5));
            protect[p] = Math.max(a.guide?.protect[p] || 0, 1 - open);
            feed[p] = Math.max(a.guide?.feed[p] || 0, 0.58 * field);
        }
        const tissue = { ...a, guide: { feed, protect } };
        const local = {
            ...s,
            variant: e.seed,
            origin: { x: e.anchor[0], y: e.anchor[1] },
            target: e.target,
            focus: 100,
        };
        const net = engine.build(tissue, local);
        // Register the new tube's actual (warped) root to the held junction.
        const raw = engine.material(net, tissue, local, detail);
        const origin = raw.candidates?.[0]?.points[0];
        const ox = origin ? (origin[0] - e.anchor[0]) * (a.w - 1) : 0,
            oy = origin ? (origin[1] - e.anchor[1]) * (a.h - 1) : 0;
        return { raw, ox, oy };
    }
    function prepare(network, a, s, detail, key, recipe = {}) {
        if (key !== cachedKey) {
            cachedKey = key;
            cachedRaw = engine.material(network, a, s, detail);
            cachedRaw.foundation = signature(a, s);
            cachedLocal.clear();
            cachedComposition = null;
        }
        const routes = recipe.routes || [],
            edits = recipe.edits || [];
        if (!routes.length && !edits.length) return cachedRaw;
        if (cachedRaw.empty) {
            const n = 4 * a.w * a.h * detail * detail;
            cachedRaw = {
                w: a.w * detail,
                h: a.h * detail,
                scale: detail,
                foundation: signature(a, s),
                candidates: [],
                pigment: new Uint8ClampedArray(n),
                optics: new Uint8ClampedArray(n),
                semantic: new Uint8ClampedArray(n),
            };
        }
        const dress = (base) => {
            const styled = routes.filter((r) => r.styled);
            if (!styled.length) return base;
            const result = { ...base };
            for (const k of names) result[k] = base[k].slice();
            return skin.apply(result, a, styled);
        };
        // Changing a finish or reversing traffic reuses the solved local anatomy.
        const geometry = JSON.stringify([key, edits, routes.map((r) => [r.id, r.junction, r.imprint?.key])]);
        if (cachedComposition && geometry === compositionKey) return dress(cachedComposition);
        const mat = { ...cachedRaw, candidates: [...cachedRaw.candidates] };
        for (const key of names) mat[key] = cachedRaw[key].slice();
        // Apply edits chronologically. Later locks can be taken from earlier growth.
        const masks = new Map();
        for (const e of edits) {
            const region = domain(a, e),
                localKey = JSON.stringify([e.anchor, e.target, e.seed]);
            let local = cachedLocal.get(localKey);
            if (!local) {
                local = grow(a, s, e, region, detail);
                if (cachedLocal.size >= 2) cachedLocal.delete(cachedLocal.keys().next().value);
                cachedLocal.set(localKey, local);
            }
            const { raw, ox, oy } = local;
            if (raw.empty) continue;
            const ids = e.held || [e.routeId],
                maskKey = JSON.stringify(ids);
            if (!masks.has(maskKey))
                masks.set(
                    maskKey,
                    protectedFields(
                        mat,
                        a,
                        routes.filter((r) => ids.includes(r.id)),
                        edits
                    )
                );
            const hold = masks.get(maskKey);
            for (let y = 0; y < mat.h; y++)
                for (let x = 0; x < mat.w; x++) {
                    const p = y * mat.w + x,
                        weight =
                            region((x + 0.5) / detail - 0.5, (y + 0.5) / detail - 0.5) *
                            (1 - hold[p] / 255) *
                            (1 - mat.semantic[p * 4 + 3] / 255);
                    if (weight <= 0) continue;
                    const q =
                        clamp(Math.round(y + oy * detail), 0, mat.h - 1) * mat.w +
                        clamp(Math.round(x + ox * detail), 0, mat.w - 1);
                    for (const field of names)
                        for (let k = 0; k < 4; k++) {
                            if (field === 'semantic' && k === 3) continue;
                            const value = raw[field][q * 4 + k],
                                i = p * 4 + k;
                            mat[field][i] += (value - mat[field][i]) * weight;
                        }
                }
            mat.candidates = mat.candidates.filter(
                (c) => !c.points.some(([x, y]) => region(x * (a.w - 1), y * (a.h - 1)) > 0.78)
            );
            for (const c of raw.candidates) {
                const points = c.points.map(([x, y, r]) => [
                    clamp(x - ox / (a.w - 1 || 1)),
                    clamp(y - oy / (a.h - 1 || 1)),
                    r,
                ]);
                const end = points.at(-1);
                if (region(end[0] * (a.w - 1), end[1] * (a.h - 1)) > 0.4) mat.candidates.push({ ...c, points });
            }
        }
        if (routes.some((r) => r.imprint && (r.imprint.key !== mat.foundation || r.priorEdits)))
            protectedFields(mat, a, routes, edits, true);
        cachedComposition = mat;
        compositionKey = geometry;
        return dress(mat);
    }
    return { prepare, capture };
}
