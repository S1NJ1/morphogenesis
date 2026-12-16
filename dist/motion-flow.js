/* Motion for Morphogenesis: dense optical flow and the stabiliser that keeps Lab
   treatments on the moving surfaces of a film.

   Flow: pyramidal Lucas-Kanade with warping, on luminance at about 480 px.
   Stabiliser: every frame is rendered fresh, then blended with the last
   keyframe's finished output carried along the motion. The keyframe is sampled
   once through a composed coordinate map (not re-warped every frame), so
   engraving lines and grain stay sharp. Where motion can't be trusted
   (disocclusion, cuts, big lighting changes) the fresh render shows through. */
window.TorusMotion = (() => {
    const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

    function boxBlur(src, w, h, r, out = new Float32Array(src.length)) {
        if (r < 1) { out.set(src); return out; }
        const tmp = new Float32Array(src.length), n = 2 * r + 1;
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

    function down(src, w, h) {
        const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), out = new Float32Array(W * H);
        const b = boxBlur(src, w, h, 1);
        for (let y = 0; y < H; y++)
            for (let x = 0; x < W; x++) out[y * W + x] = b[Math.min(h - 1, 2 * y) * w + Math.min(w - 1, 2 * x)];
        return { d: out, w: W, h: H };
    }

    function pyramid(gray, w, h, levels) {
        const p = [{ d: gray, w, h }];
        while (p.length < levels && Math.min(p[p.length - 1].w, p[p.length - 1].h) >= 40) {
            const top = p[p.length - 1];
            p.push(down(top.d, top.w, top.h));
        }
        return p;
    }

    function bilinear(d, w, h, x, y) {
        x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
        const x0 = x | 0, y0 = y | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), fx = x - x0, fy = y - y0;
        const a = d[y0 * w + x0], b = d[y0 * w + x1], c = d[y1 * w + x0], e = d[y1 * w + x1];
        return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
    }

    function warp(img, w, h, u, v) {
        const out = new Float32Array(w * h);
        for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) out[p] = bilinear(img, w, h, x + u[p], y + v[p]);
        return out;
    }

    // Flow f with I1(x + f) ≈ I0(x). Returns { u, v } in pixels of the input size.
    function flow(I0, I1, w, h) {
        const P0 = pyramid(I0, w, h, 6), P1 = pyramid(I1, w, h, 6);
        let u = null, v = null;
        for (let L = P0.length - 1; L >= 0; L--) {
            const { w: lw, h: lh } = P0[L], n = lw * lh, A = P0[L].d, B = P1[L].d;
            if (!u) { u = new Float32Array(n); v = new Float32Array(n); }
            else {
                const pw = P0[L + 1].w, ph = P0[L + 1].h, nu = new Float32Array(n), nv = new Float32Array(n);
                const sx = pw / lw, sy = ph / lh;
                for (let y = 0, p = 0; y < lh; y++) for (let x = 0; x < lw; x++, p++) {
                    const qx = (x + 0.5) * sx - 0.5, qy = (y + 0.5) * sy - 0.5;
                    nu[p] = bilinear(u, pw, ph, qx, qy) / sx;
                    nv[p] = bilinear(v, pw, ph, qx, qy) / sy;
                }
                u = nu; v = nv;
            }
            const iters = L === 0 ? 3 : 5, r = 3;
            const gx = new Float32Array(n), gy = new Float32Array(n), it = new Float32Array(n);
            const xx = new Float32Array(n), xy = new Float32Array(n), yy = new Float32Array(n), xt = new Float32Array(n), yt = new Float32Array(n);
            for (let k = 0; k < iters; k++) {
                const W = warp(B, lw, lh, u, v);
                for (let y = 0, p = 0; y < lh; y++) for (let x = 0; x < lw; x++, p++) {
                    const l = p - (x > 0 ? 1 : 0), rr = p + (x < lw - 1 ? 1 : 0), t = p - (y > 0 ? lw : 0), b = p + (y < lh - 1 ? lw : 0);
                    const ix = 0.25 * (W[rr] - W[l] + A[rr] - A[l]), iy = 0.25 * (W[b] - W[t] + A[b] - A[t]), dt = W[p] - A[p];
                    gx[p] = ix; gy[p] = iy; it[p] = dt;
                    xx[p] = ix * ix; xy[p] = ix * iy; yy[p] = iy * iy; xt[p] = ix * dt; yt[p] = iy * dt;
                }
                const Sxx = boxBlur(xx, lw, lh, r), Sxy = boxBlur(xy, lw, lh, r), Syy = boxBlur(yy, lw, lh, r), Sxt = boxBlur(xt, lw, lh, r), Syt = boxBlur(yt, lw, lh, r);
                for (let p = 0; p < n; p++) {
                    const a = Sxx[p] + 1e-6, b = Sxy[p], d = Syy[p] + 1e-6, det = a * d - b * b;
                    if (det < 1e-9) continue;
                    const du = (-d * Sxt[p] + b * Syt[p]) / det, dv = (b * Sxt[p] - a * Syt[p]) / det;
                    u[p] += clamp(du, -1.5, 1.5); v[p] += clamp(dv, -1.5, 1.5);
                }
                // A light smoothing step keeps flat areas moving with their surroundings.
                boxBlur(u, lw, lh, 1, u); boxBlur(v, lw, lh, 1, v);
            }
        }
        return { u, v };
    }

    function luminance(rgba, n) {
        const g = new Float32Array(n);
        for (let p = 0, i = 0; p < n; p++, i += 4) {
            const a = rgba[i + 3] / 255;
            g[p] = ((0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]) / 255) * a + 0.5 * (1 - a);
        }
        return g;
    }

    // Catmull-Rom sample of an RGBA image at (x, y); writes into out[0..3].
    function bicubic(d, w, h, x, y, out) {
        const x1 = Math.floor(x), y1 = Math.floor(y), fx = x - x1, fy = y - y1;
        const wx = cr(fx), wy = cr(fy);
        out[0] = out[1] = out[2] = out[3] = 0;
        for (let j = 0; j < 4; j++) {
            const yy = clamp(y1 - 1 + j, 0, h - 1) * w, ky = wy[j];
            for (let i = 0; i < 4; i++) {
                const q = 4 * (yy + clamp(x1 - 1 + i, 0, w - 1)), k = ky * wx[i];
                out[0] += d[q] * k; out[1] += d[q + 1] * k; out[2] += d[q + 2] * k; out[3] += d[q + 3] * k;
            }
        }
    }
    function cr(t) {
        const t2 = t * t, t3 = t2 * t;
        return [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2];
    }

    function createStabilizer({ W, H, flowSize = 480 }) {
        const k = Math.min(1, flowSize / Math.max(W, H)), fw = Math.max(16, Math.round(W * k)), fh = Math.max(16, Math.round(H * k)), fn = fw * fh;
        const grayCanvas = Object.assign(document.createElement('canvas'), { width: fw, height: fh });
        const gctx = grayCanvas.getContext('2d', { willReadFrequently: true });
        let prev = null, key = null, keyGray = null, keyLight = null, zeroGray = null, delta = null;
        let C = null, C0 = null, sinceKey = 0;
        const identity = () => {
            const c = new Float32Array(2 * fn);
            for (let y = 0, p = 0; y < fh; y++) for (let x = 0; x < fw; x++, p++) { c[2 * p] = x; c[2 * p + 1] = y; }
            return c;
        };
        function grayOf(source) {
            gctx.clearRect(0, 0, fw, fh);
            gctx.drawImage(source, 0, 0, fw, fh);
            return luminance(gctx.getImageData(0, 0, fw, fh).data, fn);
        }
        function compose(map, f) {
            const out = new Float32Array(2 * fn);
            for (let y = 0, p = 0; y < fh; y++) for (let x = 0; x < fw; x++, p++) {
                const sx = x + f.u[p], sy = y + f.v[p];
                if (sx < -0.5 || sy < -0.5 || sx > fw - 0.5 || sy > fh - 0.5) { out[2 * p] = out[2 * p + 1] = NaN; continue; }
                const x0 = clamp(Math.floor(sx), 0, fw - 1), y0 = clamp(Math.floor(sy), 0, fh - 1), x1 = Math.min(fw - 1, x0 + 1), y1 = Math.min(fh - 1, y0 + 1);
                const fx = clamp(sx - x0, 0, 1), fy = clamp(sy - y0, 0, 1);
                const a = 2 * (y0 * fw + x0), b = 2 * (y0 * fw + x1), c = 2 * (y1 * fw + x0), e = 2 * (y1 * fw + x1);
                for (let k2 = 0; k2 < 2; k2++) {
                    const va = map[a + k2], vb = map[b + k2], vc = map[c + k2], ve = map[e + k2];
                    out[2 * p + k2] = (va * (1 - fx) + vb * fx) * (1 - fy) + (vc * (1 - fx) + ve * fx) * fy;
                }
            }
            return out;
        }
        // How well the current frame matches the reference seen through the map.
        function confidence(gray, ref, map, sigma = 0.07) {
            const err = new Float32Array(fn), valid = new Uint8Array(fn);
            for (let p = 0; p < fn; p++) {
                const x = map[2 * p], y = map[2 * p + 1];
                if (Number.isNaN(x)) { err[p] = 1; continue; }
                valid[p] = 1;
                err[p] = Math.abs(gray[p] - bilinear(ref, fw, fh, x, y));
            }
            const e = boxBlur(err, fw, fh, 2), conf = new Float32Array(fn);
            let total = 0;
            for (let p = 0; p < fn; p++) { conf[p] = valid[p] ? Math.exp(-((e[p] / sigma) ** 2)) : 0; total += conf[p]; }
            return { conf, coverage: total / fn };
        }
        function begin(source, out, simDelta) {
            prev = grayOf(source);
            key = new ImageData(new Uint8ClampedArray(out.data), out.width, out.height);
            keyGray = prev; keyLight = boxBlur(prev, fw, fh, 6); zeroGray = prev;
            C = identity(); C0 = identity(); sinceKey = 0; delta = simDelta || null;
        }
        // fresh: this frame's own render. Returns the blended frame and a diagnostics field.
        function next(source, fresh, { hold = 0.85, light = 0.7, keyEvery = 24, flow: given = null, tolerance = 0.07 } = {}) {
            const gray = grayOf(source);
            // Exact motion from the renderer when it is given; estimated otherwise.
            const f = given || flow(gray, prev, fw, fh);
            C = compose(C, f);
            if (delta) C0 = compose(C0, f);
            const kc = confidence(gray, keyGray, C, tolerance), zc = delta ? confidence(gray, zeroGray, C0, tolerance) : null;
            // Lighting ratio between now and the keyframe, at low frequency.
            const nowLight = boxBlur(gray, fw, fh, 6), ratio = new Float32Array(fn);
            for (let p = 0; p < fn; p++) {
                const x = C[2 * p], y = C[2 * p + 1];
                ratio[p] = Number.isNaN(x) ? 1 : Math.pow(clamp((nowLight[p] + 0.04) / (bilinear(keyLight, fw, fh, x, y) + 0.04), 0.55, 1.8), light);
            }
            const out = new ImageData(fresh.width, fresh.height), o = out.data, s = fresh.data, kd = key.data, Wd = fresh.width, Hd = fresh.height;
            const sx = fw / Wd, sy = fh / Hd, back = Wd / fw, px = [0, 0, 0, 0], dz = [0, 0, 0, 0];
            for (let Y = 0, i = 0; Y < Hd; Y++) {
                const fy = clamp((Y + 0.5) * sy - 0.5, 0, fh - 1), y0 = fy | 0, y1 = Math.min(fh - 1, y0 + 1), ty = fy - y0;
                for (let X = 0; X < Wd; X++, i += 4) {
                    const fx = clamp((X + 0.5) * sx - 0.5, 0, fw - 1), x0 = fx | 0, x1 = Math.min(fw - 1, x0 + 1), tx = fx - x0;
                    const p00 = y0 * fw + x0, p01 = y0 * fw + x1, p10 = y1 * fw + x0, p11 = y1 * fw + x1;
                    const w00 = (1 - tx) * (1 - ty), w01 = tx * (1 - ty), w10 = (1 - tx) * ty, w11 = tx * ty;
                    let r = s[i], g = s[i + 1], b = s[i + 2], a = s[i + 3];
                    if (delta) {
                        const c0 = zc.conf[p00] * w00 + zc.conf[p01] * w01 + zc.conf[p10] * w10 + zc.conf[p11] * w11;
                        const mx = C0[2 * p00] * w00 + C0[2 * p01] * w01 + C0[2 * p10] * w10 + C0[2 * p11] * w11;
                        const my = C0[2 * p00 + 1] * w00 + C0[2 * p01 + 1] * w01 + C0[2 * p10 + 1] * w10 + C0[2 * p11 + 1] * w11;
                        if (c0 > 0.02 && !Number.isNaN(mx) && !Number.isNaN(my)) {
                            bicubic(delta, Wd, Hd, (mx + 0.5) * back - 0.5, (my + 0.5) * back - 0.5, dz);
                            r += dz[0] * c0; g += dz[1] * c0; b += dz[2] * c0; a += dz[3] * c0;
                        }
                    }
                    const c = kc.conf[p00] * w00 + kc.conf[p01] * w01 + kc.conf[p10] * w10 + kc.conf[p11] * w11;
                    const wgt = hold * c;
                    if (wgt > 0.01) {
                        const mx = C[2 * p00] * w00 + C[2 * p01] * w01 + C[2 * p10] * w10 + C[2 * p11] * w11;
                        const my = C[2 * p00 + 1] * w00 + C[2 * p01 + 1] * w01 + C[2 * p10 + 1] * w10 + C[2 * p11 + 1] * w11;
                        if (!Number.isNaN(mx) && !Number.isNaN(my)) {
                            const lit = ratio[p00] * w00 + ratio[p01] * w01 + ratio[p10] * w10 + ratio[p11] * w11;
                            bicubic(kd, Wd, Hd, (mx + 0.5) * back - 0.5, (my + 0.5) * back - 0.5, px);
                            r = r * (1 - wgt) + px[0] * lit * wgt; g = g * (1 - wgt) + px[1] * lit * wgt;
                            b = b * (1 - wgt) + px[2] * lit * wgt; a = a * (1 - wgt) + px[3] * wgt;
                        }
                    }
                    o[i] = r; o[i + 1] = g; o[i + 2] = b; o[i + 3] = a;
                }
            }
            prev = gray;
            sinceKey++;
            const rekey = sinceKey >= keyEvery || kc.coverage < 0.55;
            if (rekey) {
                key = new ImageData(new Uint8ClampedArray(o), out.width, out.height);
                keyGray = gray; keyLight = nowLight; C = identity(); sinceKey = 0;
            }
            return { out, coverage: kc.coverage, rekeyed: rekey, conf: kc.conf, fw, fh, flow: f };
        }
        return { begin, next, size: [fw, fh] };
    }

    return { flow, createStabilizer, luminance, boxBlur };
})();
