/* Where a stranger's eye goes: UNISAL (Droste, Jiao & Noble, "Unified Image and Video Saliency Modeling", ECCV 2020;
   Apache-2.0), with the authors' weights fine-tuned on MIT1003 human fixations, exported to ONNX for still images
   (source SALICON, bypass-RNN). Input: ImageNet-normalised RGB at multiples of 32 (long side 512); output: a log
   fixation density. The model file ships in models/ (12.8 MB); the export matches PyTorch to 2e-6 in density. */
window.TorusAttention = (() => {
    'use strict';
    const NAME = 'unisal_mit1003.onnx', MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
    let sess = null, ort = null, loading = null, backend = '';
    async function load(onStatus) {
        if (sess) return backend;
        if (!loading) loading = (async () => {
            ort = await TorusModels.ort();
            const r = await fetch('models/' + NAME);
            if (!r.ok) throw Error('The attention model (models/' + NAME + ') is missing from this copy of the Labs.');
            const buf = new Uint8Array(await r.arrayBuffer());
            onStatus?.('Starting the attention model…');
            const s = await TorusModels.sessions({ m: buf }, 'attention model');
            sess = s.sessions.m; backend = s.backend;
            return backend;
        })().catch(e => { loading = null; throw e; });
        return loading;
    }
    /* density(image) → { w, h, p: Float32Array summing to 1 } for a canvas or bitmap of any size. */
    async function density(image, onStatus) {
        await load(onStatus);
        const iw = image.width, ih = image.height, k = 512 / Math.max(iw, ih);
        const w = Math.max(64, Math.round(iw * k / 32) * 32), h = Math.max(64, Math.round(ih * k / 32) * 32);
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(image, 0, 0, w, h);
        const d = g.getImageData(0, 0, w, h).data, n = w * h, x = new Float32Array(3 * n);
        for (let p = 0; p < n; p++) for (let ch = 0; ch < 3; ch++) x[ch * n + p] = (d[4 * p + ch] / 255 - MEAN[ch]) / STD[ch];
        const out = await sess.run({ image: new ort.Tensor('float32', x, [1, 1, 3, h, w]) });
        const t = out.log_density ?? Object.values(out)[0], ld = t.data;
        const p = new Float32Array(n); let s = 0;
        for (let i = 0; i < n; i++) { p[i] = Math.exp(ld[i]); s += p[i]; }
        for (let i = 0; i < n; i++) p[i] /= s;
        t.dispose?.();
        return { w, h, p };
    }
    /* The first few places the eye lands: density maxima, each suppressing a disc around it. */
    function peaks(D, count = 3, radius = 0.12) {
        const { w, h, p } = D, q = Float32Array.from(p), out = [], r = radius * Math.max(w, h);
        for (let k = 0; k < count; k++) {
            let best = -1, v = 0;
            for (let i = 0; i < q.length; i++) if (q[i] > v) { v = q[i]; best = i; }
            if (best < 0 || v <= 0) break;
            const x = best % w, y = (best - x) / w;
            // Share of attention within the disc around this peak.
            let mass = 0;
            for (let yy = Math.max(0, Math.floor(y - r)); yy < Math.min(h, Math.ceil(y + r)); yy++) for (let xx = Math.max(0, Math.floor(x - r)); xx < Math.min(w, Math.ceil(x + r)); xx++) {
                if ((xx - x) ** 2 + (yy - y) ** 2 <= r * r) { const i = yy * w + xx; mass += q[i]; q[i] = 0; }
            }
            out.push({ x: (x + 0.5) / w, y: (y + 0.5) / h, mass });
        }
        return out;
    }
    return { load, density, peaks, get backend() { return backend; } };
})();
