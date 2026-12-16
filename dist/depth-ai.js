/* Depth from video: Video Depth Anything (Small), run locally in the browser.
   Model: ByteDance's Video Depth Anything (CVPR 2025), Small variant, Apache-2.0, as the browser ONNX export
   TheoreticallyTim/theoreticallypose-vda (fp16 weights, fp32 I/O): a per-frame DINOv2-S encoder at 518×910
   and a temporal head over 32-frame windows. Runs on onnxruntime-web (WebGPU, falling back to WASM).
   Windows overlap by 8 frames; each new window is aligned to the previous one by least-squares scale and shift
   on the shared frames and cross-faded across them, so the depth stays steady through the whole clip.
   Output: relative disparity (larger = nearer), stored per frame at reduced size. */
window.TorusDepthAI = (() => {
    'use strict';
    const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
    const BASE = 'https://huggingface.co/TheoreticallyTim/theoreticallypose-vda/resolve/main/';
    const FILES = { enc: 'vda_vits_encoder_518x910_fp16.onnx', head: 'vda_vits_head_T32_37x65_fp16.onnx' };
    const IW = 910, IH = 518, T = 32, OVERLAP = 8;
    const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
    let ort = null, enc = null, head = null, backend = '';

    async function fetchModel(name, onProgress) {
        const url = BASE + name;
        let cache = null;
        try { cache = await caches.open('torus-models-v1'); const hit = await cache.match(url); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch {}
        const r = await fetch(url);
        if (!r.ok) throw Error('Could not download the depth model (' + r.status + ').');
        const total = Number(r.headers.get('content-length')) || 0, reader = r.body.getReader(), parts = [];
        let got = 0;
        for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress?.(got, total); }
        const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
        try { await cache?.put(url, new Response(buf.slice(), { headers: { 'content-type': 'application/octet-stream' } })); } catch {}
        return buf;
    }
    async function load(onStatus) {
        if (enc && head) return backend;
        if (!ort) {
            ort = await import(/* webpackIgnore: true */ ORT + 'ort.webgpu.bundle.min.mjs');
            ort.env.wasm.wasmPaths = ORT;
        }
        const sizes = { enc: 45.3, head: 14.2 };
        const bufs = {};
        for (const k of ['enc', 'head']) bufs[k] = await fetchModel(FILES[k], (g, t) => onStatus?.('Downloading the depth model (first time only) · ' + Math.round((g / 1e6)) + ' of ' + (t ? Math.round(t / 1e6) : sizes[k]) + ' MB'));
        onStatus?.('Starting the depth model…');
        const tryEP = async eps => { const o = { executionProviders: eps, graphOptimizationLevel: 'all' }; return [await ort.InferenceSession.create(bufs.enc, o), await ort.InferenceSession.create(bufs.head, o)]; };
        try { [enc, head] = await tryEP(['webgpu']); backend = 'WebGPU'; }
        catch (e) { console.warn('WebGPU unavailable for depth, using WASM', e); [enc, head] = await tryEP(['wasm']); backend = 'CPU (WASM, slow)'; }
        return backend;
    }
    // frame: canvas or ImageBitmap of any size → normalised CHW float32 at 518×910.
    const prep = (() => {
        let c = null, g = null;
        return frame => {
            if (!c) { c = document.createElement('canvas'); c.width = IW; c.height = IH; g = c.getContext('2d', { willReadFrequently: true }); }
            g.drawImage(frame, 0, 0, IW, IH);
            const d = g.getImageData(0, 0, IW, IH).data, n = IW * IH, out = new Float32Array(3 * n);
            for (let p = 0; p < n; p++) for (let ch = 0; ch < 3; ch++) out[ch * n + p] = (d[4 * p + ch] / 255 - MEAN[ch]) / STD[ch];
            return out;
        };
    })();
    // Downsample a 518×910 depth map to w×h by box averaging.
    function shrink(src, w, h) {
        const out = new Float32Array(w * h), sx = IW / w, sy = IH / h;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            let a = 0, n = 0;
            for (let yy = Math.floor(y * sy); yy < Math.min(IH, Math.floor((y + 1) * sy)); yy++) for (let xx = Math.floor(x * sx); xx < Math.min(IW, Math.floor((x + 1) * sx)); xx++) { a += src[yy * IW + xx]; n++; }
            out[y * w + x] = n ? a / n : 0;
        }
        return out;
    }
    // Least-squares a, b with a·x + b ≈ y over paired samples.
    function fitAffine(xs, ys) {
        let n = xs.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
        const den = n * sxx - sx * sx;
        if (Math.abs(den) < 1e-9) return [1, (sy - sx) / Math.max(1, n)];
        const a = (n * sxy - sx * sy) / den;
        return [a, (sy - a * sx) / n];
    }
    /* Estimate depth for frames 0..count-1.
       getFrame(i) → canvas/ImageBitmap; returns { w, h, disp: Float32Array[] } with disparity (larger = nearer). */
    async function estimate({ getFrame, count, w = 455, h = 259, onStatus, isCancelled }) {
        const be = await load(onStatus);
        const disp = new Array(count);
        const starts = [];
        if (count <= T) starts.push(0);
        else { for (let s = 0; s + T < count; s += T - OVERLAP) starts.push(s); if (starts[starts.length - 1] + T < count) starts.push(count - T); }
        const feats = new Map();   // frame index → [f1,f2,f3,f4] (Float32Array, 2405×384 each)
        const t0 = performance.now();
        let done = 0;
        for (let k = 0; k < starts.length; k++) {
            const s = starts[k], idx = Array.from({ length: T }, (_, j) => Math.min(count - 1, s + j));
            for (const i of idx) {
                if (feats.has(i)) continue;
                if (isCancelled?.()) throw Error('cancelled');
                const x = prep(await getFrame(i));
                const r = await enc.run({ pixels: new ort.Tensor('float32', x, [1, 3, IH, IW]) });
                feats.set(i, ['feat1', 'feat2', 'feat3', 'feat4'].map(n => r[n].data.slice()));
                for (const v of Object.values(r)) v.dispose?.();
                done++;
                const el = (performance.now() - t0) / 1000, rate = el / done;
                onStatus?.('Estimating depth (' + be + ') · frame ' + Math.min(done, count) + ' of ' + count + (done > 3 ? ' · about ' + Math.max(1, Math.round(rate * (count - done) + (starts.length - k) * 0.3)) + ' s left' : ''));
            }
            const per = 2405 * 384, inputs = {};
            for (let q = 0; q < 4; q++) {
                const buf = new Float32Array(T * per);
                idx.forEach((i, j) => buf.set(feats.get(i)[q], j * per));
                inputs['feat' + (q + 1)] = new ort.Tensor('float32', buf, [T, 2405, 384]);
            }
            const out = await head.run(inputs);
            const D = out.depth.data;   // [32,1,518,910]
            const maps = idx.map((_, j) => shrink(D.subarray(j * IW * IH, (j + 1) * IW * IH), w, h));
            out.depth.dispose?.();
            // Align to what earlier windows already produced on the shared frames, then cross-fade across them.
            const shared = idx.map((i, j) => [i, j]).filter(([i]) => disp[i]);
            let a = 1, b = 0;
            if (shared.length) {
                const xs = [], ys = [];
                for (const [i, j] of shared) for (let p = 0; p < w * h; p += 7) { xs.push(maps[j][p]); ys.push(disp[i][p]); }
                [a, b] = fitAffine(xs, ys);
            }
            const firstNew = shared.length ? shared[shared.length - 1][0] + 1 : idx[0];
            idx.forEach((i, j) => {
                const m = maps[j];
                for (let p = 0; p < m.length; p++) m[p] = a * m[p] + b;
                if (disp[i] && i < firstNew) {
                    const wNew = (shared.findIndex(([q]) => q === i) + 1) / (shared.length + 1);
                    for (let p = 0; p < m.length; p++) disp[i][p] = disp[i][p] * (1 - wNew) + m[p] * wNew;
                } else if (!disp[i]) disp[i] = m;
            });
            // Only the overlap is needed for the next window.
            const keepFrom = (starts[k + 1] ?? Infinity);
            for (const i of [...feats.keys()]) if (i < keepFrom) feats.delete(i);
        }
        return { w, h, disp, backend: be, seconds: (performance.now() - t0) / 1000 };
    }
    return { load, estimate, get backend() { return backend; }, size: [IW, IH], window: T };
})();
