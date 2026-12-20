/* Torus Labs — Full-Resolution Guided-Filter Subject Edge Refinement (edge-refine.js)
   Sharpens 256x256 EdgeTAM tracked masks against the full-resolution frame luminance
   (He, Sun & Tang 2013 Guided Filter) so fine fibres and glass bubble edges stay crisp at 4K! */
window.TorusEdgeRefine = (() => {
    'use strict';

    function boxBlur(src, w, h, r) {
        r = Math.max(1, Math.round(r));
        const tmp = new Float32Array(w * h);
        const out = new Float32Array(w * h);
        const n = 2 * r + 1;
        for (let y = 0; y < h; y++) {
            const o = y * w;
            let s = 0;
            for (let x = -r; x <= r; x++) s += src[o + Math.max(0, Math.min(w - 1, x))];
            for (let x = 0; x < w; x++) {
                tmp[o + x] = s / n;
                s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
            }
        }
        for (let x = 0; x < w; x++) {
            let s = 0;
            for (let y = -r; y <= r; y++) s += tmp[Math.max(0, Math.min(h - 1, y)) * w + x];
            for (let y = 0; y < h; y++) {
                out[y * w + x] = s / n;
                s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
            }
        }
        return out;
    }

    // Refine coarse mask (Uint8Array single-channel mw x mh) against full-res frame (HTMLCanvasElement/ImageData)
    function refineMask(coarseAlpha, mw, mh, guideRGBA, gw, gh, { radius = 6, eps = 0.0015 } = {}) {
        const N = gw * gh;
        const I = new Float32Array(N);
        const p = new Float32Array(N);
        const sx = (mw - 1) / Math.max(1, gw - 1);
        const sy = (mh - 1) / Math.max(1, gh - 1);

        for (let y = 0; y < gh; y++) {
            const fy = y * sy, y0 = Math.floor(fy), y1 = Math.min(mh - 1, y0 + 1), ty = fy - y0;
            for (let x = 0; x < gw; x++) {
                const idx = y * gw + x;
                const o = 4 * idx;
                I[idx] = (0.2126 * guideRGBA[o] + 0.7152 * guideRGBA[o + 1] + 0.0722 * guideRGBA[o + 2]) / 255;
                const fx = x * sx, x0 = Math.floor(fx), x1 = Math.min(mw - 1, x0 + 1), tx = fx - x0;
                const m00 = coarseAlpha[y0 * mw + x0], m10 = coarseAlpha[y0 * mw + x1];
                const m01 = coarseAlpha[y1 * mw + x0], m11 = coarseAlpha[y1 * mw + x1];
                p[idx] = ((m00 * (1 - tx) + m10 * tx) * (1 - ty) + (m01 * (1 - tx) + m11 * tx) * ty) / 255;
            }
        }

        const Ip = new Float32Array(N), II = new Float32Array(N);
        for (let i = 0; i < N; i++) { Ip[i] = I[i] * p[i]; II[i] = I[i] * I[i]; }
        const r = Math.max(2, Math.round(Math.max(radius, (gh / Math.max(1, mh)) * 2.5)));
        const mI = boxBlur(I, gw, gh, r);
        const mP = boxBlur(p, gw, gh, r);
        const mIp = boxBlur(Ip, gw, gh, r);
        const mII = boxBlur(II, gw, gh, r);

        const A = new Float32Array(N), B = new Float32Array(N);
        for (let i = 0; i < N; i++) {
            const varI = Math.max(0, mII[i] - mI[i] * mI[i]);
            const cov = mIp[i] - mI[i] * mP[i];
            const a = cov / (varI + eps);
            A[i] = a;
            B[i] = mP[i] - a * mI[i];
        }
        const mA = boxBlur(A, gw, gh, r);
        const mB = boxBlur(B, gw, gh, r);

        const out = new Uint8Array(N);
        for (let i = 0; i < N; i++) {
            const q = mA[i] * I[i] + mB[i];
            out[i] = Math.max(0, Math.min(255, Math.round(q * 255)));
        }
        return out;
    }

    return { refineMask };
})();
