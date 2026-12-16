// Shared by the studio and its local worker. Distances and material frequencies
// are measured in analysis pixels, so a saved fibre has the same finish at export.
function createRouteMaterials() {
    const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
    const mix = (a, b, t) => a + (b - a) * t;
    const step = (lo, hi, x) => {
        const t = clamp((x - lo) / (hi - lo));
        return t * t * (3 - 2 * t);
    };
    const tau = 2 * Math.PI;
    const names = ['organic', 'sacred', 'dither'];

    function makePath(points, w, h) {
        const path = [];
        let length = 0;
        for (const point of points || []) {
            if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
            const x = clamp(point[0]) * (w - 1);
            const y = clamp(point[1]) * (h - 1);
            const r = clamp(Number.isFinite(point[2]) ? point[2] : 1.1, 0.25, 12);
            const prev = path[path.length - 1];
            if (prev) {
                const dist = Math.hypot(x - prev.x, y - prev.y);
                if (dist < 0.001) continue;
                length += dist;
            }
            path.push({ x, y, r, length });
        }
        return path;
    }

    // Bin small portions of the curve. Each pixel is shaded once per route
    // using its closest centreline, including at bends and variable-width joins.
    function fabric(path, mat, coat, visit) {
        const side = 12,
            tilesWide = Math.ceil(mat.w / side),
            tiles = new Map();
        const scale = mat.scale,
            aa = 0.7 / scale;
        for (let k = 1; k < path.length; k++) {
            const first = path[k - 1],
                last = path[k];
            const length = last.length - first.length;
            const tx = (last.x - first.x) / length,
                ty = (last.y - first.y) / length;
            const steps = Math.ceil((length * scale) / side);
            for (let j = 0; j < steps; j++) {
                const t0 = j / steps,
                    t1 = (j + 1) / steps;
                const x0 = mix(first.x, last.x, t0),
                    y0 = mix(first.y, last.y, t0);
                const x1 = mix(first.x, last.x, t1),
                    y1 = mix(first.y, last.y, t1);
                const r0 = mix(first.r, last.r, t0) * coat;
                const r1 = mix(first.r, last.r, t1) * coat;
                const reach = Math.max(r0, r1) + aa;
                const left = Math.max(0, Math.floor(((Math.min(x0, x1) - reach + 0.5) * scale - 0.5) / side));
                const right = Math.min(
                    tilesWide - 1,
                    Math.floor(((Math.max(x0, x1) + reach + 0.5) * scale - 0.5) / side)
                );
                const top = Math.max(0, Math.floor(((Math.min(y0, y1) - reach + 0.5) * scale - 0.5) / side));
                const bottom = Math.min(
                    Math.ceil(mat.h / side) - 1,
                    Math.floor(((Math.max(y0, y1) + reach + 0.5) * scale - 0.5) / side)
                );
                const span = { x0, y0, r0, r1, tx, ty, length: length / steps, start: first.length + length * t0 };
                for (let by = top; by <= bottom; by++)
                    for (let bx = left; bx <= right; bx++) {
                        const key = by * tilesWide + bx;
                        if (!tiles.has(key)) tiles.set(key, []);
                        tiles.get(key).push(span);
                    }
            }
        }
        for (const [key, spans] of tiles) {
            const left = (key % tilesWide) * side,
                top = Math.floor(key / tilesWide) * side;
            for (let y = top; y < Math.min(top + side, mat.h); y++)
                for (let x = left; x < Math.min(left + side, mat.w); x++) {
                    const gx = (x + 0.5) / scale - 0.5,
                        gy = (y + 0.5) / scale - 0.5;
                    let closest = Infinity,
                        arc = 0,
                        cross = 0,
                        radius = 0,
                        tangent = null;
                    for (const span of spans) {
                        const dx = gx - span.x0,
                            dy = gy - span.y0;
                        const along = clamp(dx * span.tx + dy * span.ty, 0, span.length);
                        const r = mix(span.r0, span.r1, along / span.length);
                        const d = Math.hypot(dx - along * span.tx, dy - along * span.ty);
                        const norm = d / r;
                        if (d > r + aa || norm >= closest) continue;
                        closest = norm;
                        arc = span.start + along;
                        cross = (dy * span.tx - dx * span.ty) / r;
                        radius = r;
                        tangent = span;
                    }
                    if (tangent) {
                        const coverage = 1 - step(radius - aa, radius + aa, closest * radius);
                        visit(x, y, gx, gy, arc, clamp(cross, -1, 1), tangent, radius, coverage, closest);
                    }
                }
        }
    }

    function fields(a, x, y) {
        x = clamp(x, 0, a.w - 1);
        y = clamp(y, 0, a.h - 1);
        const ix = Math.floor(x),
            iy = Math.floor(y),
            p = iy * a.w + ix;
        const dx = Number(ix < a.w - 1),
            dy = iy < a.h - 1 ? a.w : 0;
        const u = x - ix,
            v = y - iy;
        function sample(field, stride = 1, channel = 0) {
            if (!field) return 0;
            const i = p * stride + channel,
                xx = dx * stride,
                yy = dy * stride;
            return mix(mix(field[i], field[i + xx], u), mix(field[i + yy], field[i + yy + xx], u), v);
        }
        const protection = Math.max(sample(a.guide?.protect), sample(a.shelter) * (1 - sample(a.guide?.feed)));
        const r = sample(a.rgba, 4, 0),
            g = sample(a.rgba, 4, 1),
            b = sample(a.rgba, 4, 2);
        const light = sample(a.light),
            depth = sample(a.depth);
        const left = p - Number(ix > 0),
            up = p - (iy > 0 ? a.w : 0);
        const lx = -0.65 + 2.5 * (a.light[p + dx] - a.light[left]);
        const ly = -0.8 + 2.5 * (a.light[p + dy] - a.light[up]);
        const inv = 1 / Math.max(0.3, Math.hypot(lx, ly));
        return { r, g, b, light, depth, lx: lx * inv, ly: ly * inv, exposure: 1 - protection };
    }

    // Source-over in the premultiplied representation used by Physarum.composite.
    // Optical normals are intrinsic material properties and mix by coverage.
    function deposit(mat, p, colour, coverage, nx, ny, clear, sheen, fibre, film, signal) {
        if (coverage < 0.0005) return;
        const ink = mat.pigment,
            optical = mat.optics,
            i = p * 4;
        const remain = 1 - coverage;
        const oldAlpha = ink[i + 3] / 255;
        const alpha = oldAlpha * remain + coverage;
        for (let k = 0; k < 3; k++) ink[i + k] = clamp(colour[k], 0, 255) * coverage + ink[i + k] * remain;
        ink[i + 3] = alpha * 255;
        const fraction = coverage / alpha;
        if (optical) {
            optical[i] = mix(optical[i], 128 + 124 * nx, fraction);
            optical[i + 1] = mix(optical[i + 1], 128 + 124 * ny, fraction);
            optical[i + 2] = mix(optical[i + 2], 255 * clamp(clear), fraction);
            optical[i + 3] = mix(optical[i + 3], 255 * clamp(sheen), fraction);
        }
        if (mat.semantic) {
            const channels = [fibre, film, signal];
            for (let k = 0; k < 3; k++) {
                const src = coverage * channels[k];
                mat.semantic[i + k] = 255 * src + mat.semantic[i + k] * remain;
            }
        }
    }

    function finish(name, surface) {
        const {
            arc,
            cross,
            width,
            phase,
            flow,
            packet,
            directional,
            light,
            depth,
            diffuse,
            crest,
            r,
            g,
            b,
            face,
            scale,
        } = surface;
        const along = arc + phase;
        if (name === 'dither') {
            // A staggered mezzotint screen wraps in fibre coordinates. Collapse
            // unresolved dots into their area average at small preview scales.
            const pitch = 1.02 + 0.58 * depth;
            const rowCoord = (cross * width) / (0.68 * pitch);
            const row = Math.floor(rowCoord);
            const col = along / pitch + 0.5 * (row & 1) + 0.18 * cross;
            const u = col - Math.floor(col) - 0.5,
                v = rowCoord - row - 0.5;
            const dot = Math.hypot(u * 0.88, v * 1.2);
            const tone = clamp(0.04 + 0.61 * diffuse + 0.23 * light + 0.15 * crest);
            const aa = 0.37 / (pitch * scale);
            const radius = 0.48 * Math.sqrt(tone);
            const spot = mix(tone * 0.54, 1 - step(radius - aa, radius + aa, dot), step(0.85, 2.6, pitch * scale));
            const lip = Math.pow(Math.abs(cross), 3) * (0.45 + 0.5 * face);
            const line = clamp(0.73 * spot + 0.16 * lip + 0.62 * packet);
            const plate = 9 + 38 * diffuse + 24 * light + 26 * crest;
            const white = 172 + 43 * diffuse + 28 * crest;
            return {
                c: [
                    mix(plate + 0.24 * r, white + 0.13 * r, line) + (directional > 0 ? 21 : 0) * packet,
                    mix(plate + 4 + 0.21 * g, white + 0.13 * g, line) + (directional < 0 ? 16 : 0) * packet,
                    mix(plate + 6 + 0.19 * b, white - 17 + 0.17 * b, line) + (directional < 0 ? 23 : 0) * packet,
                ],
                alpha: 0.94,
                clear: 0.025,
                sheen: 0.09 + 0.22 * crest,
                film: 0,
            };
        }
        if (name === 'sacred') {
            // The optical path varies with the host's relief and with viewing
            // angle around the tube. This puts the colour inside the shell.
            const thickness = 210 + 150 * depth + 14 * Math.sin(along * 0.17 + cross * 2);
            const cosInside = Math.sqrt(1 - (cross * cross) / (1.46 * 1.46));
            const path = 2 * 1.46 * thickness * cosInside;
            const nacre = [630, 535, 458].map((w) => 0.5 - 0.5 * Math.cos((tau * path) / w));
            const shine = 0.29 + 0.51 * crest + 0.33 * Math.abs(cross) ** 2;
            const ridges = (0.5 + 0.5 * Math.cos(7.4 * cross + 0.9 * Math.sin(along * 0.31))) ** 4;
            const pearl = 78 + 49 * diffuse + 34 * light + 41 * crest + 17 * ridges + 16 * packet;
            return {
                c: [
                    pearl + (nacre[0] - 0.35) * (65 + 41 * shine) + 0.1 * r + (directional > 0 ? 34 : 0) * packet,
                    pearl +
                        3 +
                        (nacre[1] - 0.35) * (52 + 32 * shine) +
                        0.09 * g +
                        (directional < 0 ? 24 : 9) * packet,
                    pearl +
                        9 +
                        (nacre[2] - 0.35) * (63 + 39 * shine) +
                        0.11 * b +
                        (directional < 0 ? 37 : 0) * packet,
                ],
                alpha: 0.85 + 0.12 * crest,
                clear: 0.16 + 0.22 * (1 - face),
                sheen: 0.42 + 0.48 * shine,
                film: 0.54,
            };
        }
        const twist = cross + 0.23 * Math.sin(along * 0.47 + 0.44 * Math.sin(along * 0.14));
        const marrow = Math.exp(-8 * twist * twist);
        const fibrils = (0.5 + 0.5 * Math.cos(13.2 * twist + 0.63 * Math.sin(along * 0.62))) ** 3;
        const lightBand = 19 * fibrils * face + 38 * crest;
        return {
            c: [
                48 + 0.33 * r + 45 * diffuse + lightBand + (directional > 0 ? 93 : 32) * (marrow * 0.65 + packet),
                32 + 0.34 * g + 57 * diffuse + lightBand + (directional > 0 ? 42 : 73) * (marrow * 0.65 + packet),
                34 + 0.29 * b + 36 * diffuse + lightBand + (directional > 0 ? 19 : 76) * (marrow * 0.65 + packet),
            ],
            alpha: 0.86 + 0.1 * flow,
            clear: 0.09 + 0.13 * marrow,
            sheen: 0.14 + 0.4 * crest,
            film: 0.1 * marrow,
        };
    }

    function receivingOrgan(mat, a, route, path, palette, flow, phase) {
        const back = route.role === 'return';
        const retired = route.role === 'retired';
        const tip = back ? path[0] : path[path.length - 1];
        const neighbour = back ? path[1] : path[path.length - 2];
        const length = Math.hypot(tip.x - neighbour.x, tip.y - neighbour.y);
        const tx = (tip.x - neighbour.x) / length,
            ty = (tip.y - neighbour.y) / length;
        const open = retired ? 0 : flow;
        const major = Math.min(8.2, (1.1 + 0.88 * tip.r) * (1 + 0.74 * open));
        const minor = major * (0.33 + 0.31 * open);
        const cx = tip.x - 0.18 * major * tx,
            cy = tip.y - 0.18 * major * ty;
        const scale = mat.scale,
            aa = 0.73 / scale;
        const extent = major + aa;
        const left = Math.max(0, Math.floor((cx + 0.5 - extent) * scale));
        const right = Math.min(mat.w - 1, Math.ceil((cx + 0.5 + extent) * scale));
        const top = Math.max(0, Math.floor((cy + 0.5 - extent) * scale));
        const bottom = Math.min(mat.h - 1, Math.ceil((cy + 0.5 + extent) * scale));
        for (let y = top; y <= bottom; y++)
            for (let x = left; x <= right; x++) {
                const gx = (x + 0.5) / scale - 0.5,
                    gy = (y + 0.5) / scale - 0.5;
                const dx = gx - cx,
                    dy = gy - cy;
                const u = (dx * tx + dy * ty) / major,
                    v = (dy * tx - dx * ty) / minor;
                const d = Math.hypot(u, v * (1 - 0.14 * u));
                const coverage = 1 - step(1 - aa / minor, 1 + aa / minor, d);
                if (!coverage) continue;
                const f = fields(a, gx, gy);
                if (f.exposure <= 0) continue;
                const aperture =
                    (1 - step(0.13, 0.43, Math.hypot(u * 1.35, v * (0.84 + 0.45 * (1 - open))))) * open;
                const rim = Math.exp(-((d - 0.64) ** 2) * 36);
                const ribs = (0.5 + 0.5 * Math.cos(18 * Math.atan2(v, u) + phase)) ** 3;
                const nx = clamp(0.68 * (u * tx - v * ty), -0.82, 0.82);
                const ny = clamp(0.68 * (u * ty + v * tx), -0.82, 0.82);
                const gleam = clamp(0.54 + 0.84 * (nx * f.lx + ny * f.ly)) ** 4;
                const lit =
                    (36 + 0.18 * f.light * 100 + (49 * rim + 34 * gleam) * (0.7 + 0.3 * ribs)) *
                    (1 - aperture * 0.73);
                const matName = palette[back ? 0 : 2];
                const accent = back ? [110, 197, 185] : [205, 132, 87];
                const tissue = [f.r, f.g, f.b].map((c, k) => {
                    const host = 0.27 * c + lit + 0.4 * accent[k];
                    const shell =
                        matName === 'sacred' ? 43 + 27 * rim : matName === 'dither' ? (ribs - 0.5) * 40 : 0;
                    return host + shell * (1 - aperture) + 40 * gleam;
                });
                if (retired) {
                    const neutral = 0.25 * tissue[0] + 0.55 * tissue[1] + 0.2 * tissue[2];
                    tissue.forEach((c, i) => (tissue[i] = mix(c, neutral * 0.76, 0.8)));
                }
                deposit(
                    mat,
                    y * mat.w + x,
                    tissue,
                    coverage * f.exposure * (retired ? 0.6 : 0.96),
                    nx,
                    ny,
                    0.15 + 0.62 * aperture,
                    0.25 + 0.6 * gleam,
                    0.48 * (1 - aperture),
                    rim,
                    retired ? 0 : open * (0.72 * aperture + 0.65 * rim)
                );
            }
    }

    function apply(mat, a, routes) {
        if (!mat?.pigment || !a || !routes?.length) return mat;
        for (const route of routes) {
            const path = makePath(route?.points, a.w, a.h);
            if (path.length < 2) continue;
            const palette = [0, 1, 2].map((i) =>
                names.includes(route.materials?.[i]) ? route.materials[i] : 'organic'
            );
            const retired = route.role === 'retired';
            const directional = route.role === 'return' ? -1 : 1;
            const flow = retired ? 0 : clamp(Number.isFinite(route.traffic) ? route.traffic : 0.65);
            let hash = 2166136261;
            for (const char of String(route.id ?? 'fibre')) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
            const phase = ((hash >>> 0) % 997) / 111;
            const total = path[path.length - 1].length;
            fabric(path, mat, 1.1, (x, y, gx, gy, arc, cross, tangent, width, cover, distance) => {
                const f = fields(a, gx, gy);
                if (f.exposure <= 0) return;
                const i = 4 * (y * mat.w + x);
                if (retired) {
                    // An inactive branch leaves a narrower deposited scar. Pull
                    // back the living tube's pigment and signals around it.
                    const amount = cover * f.exposure * (mat.semantic ? mat.semantic[i] / 255 : 1);
                    for (let k = 0; k < 4; k++) mat.pigment[i + k] *= 1 - 0.7 * amount;
                    if (mat.optics) mat.optics[i + 2] *= 1 - amount;
                    if (mat.semantic) {
                        mat.semantic[i] *= 1 - 0.7 * amount;
                        mat.semantic[i + 2] *= 1 - amount;
                    }
                    const aa = 0.7 / mat.scale;
                    cover = 1 - step(0.58 * width - aa, 0.58 * width + aa, distance * width);
                    if (!cover) return;
                    cross = clamp(cross / 0.58, -1, 1);
                }
                const pos = arc / total,
                    face = Math.sqrt(Math.max(0, 1 - cross * cross));
                const nx = -0.76 * cross * tangent.ty,
                    ny = 0.76 * cross * tangent.tx;
                const slope = nx * f.lx + ny * f.ly;
                const diffuse = clamp(0.41 + 0.39 * face + 0.44 * slope + 0.18 * f.light);
                const crest = Math.max(0, 0.83 * face + 0.55 * slope) ** 15;
                // A short bright head and a long fading wake give traffic a
                // direction even in a still. Traffic controls spacing and calibre.
                const transport = (directional * arc + phase) / (14 - 6.2 * flow);
                const cycle = transport - Math.floor(transport);
                const wake = Math.exp(-(((1 - cycle) / 0.19) ** 2));
                const head = Math.exp(-((cycle / 0.048) ** 2));
                const packet = flow * (wake + head) * Math.exp(-6.1 * cross * cross);
                const surface = {
                    ...f,
                    arc,
                    cross,
                    width,
                    phase,
                    flow,
                    packet,
                    directional,
                    diffuse,
                    crest,
                    face,
                    scale: mat.scale,
                };
                const boundary = pos < 0.5 ? 1 / 3 : 2 / 3;
                const left = pos < 0.5 ? 0 : 1;
                const blend = step(boundary - 0.065, boundary + 0.065, pos);
                const from = finish(palette[blend === 1 ? left + 1 : left], surface);
                const to =
                    blend > 0 && blend < 1 && palette[left] !== palette[left + 1]
                        ? finish(palette[left + 1], surface)
                        : from;
                const c = from.c.map((c, k) => mix(c, to.c[k], blend));
                if (retired) {
                    const neutral = 0.25 * c[0] + 0.55 * c[1] + 0.2 * c[2];
                    c.forEach((v, k) => (c[k] = mix(v, neutral * 0.74, 0.77)));
                }
                const alpha = mix(from.alpha, to.alpha, blend) * (retired ? 0.67 : 1);
                deposit(
                    mat,
                    y * mat.w + x,
                    c,
                    cover * alpha * f.exposure,
                    nx,
                    ny,
                    mix(from.clear, to.clear, blend),
                    mix(from.sheen, to.sheen, blend),
                    1,
                    mix(from.film, to.film, blend),
                    packet
                );
            });
            receivingOrgan(mat, a, route, path, palette, flow, phase);
        }
        return mat;
    }
    return { apply };
}
