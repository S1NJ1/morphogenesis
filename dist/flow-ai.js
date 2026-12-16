/* Motion from video: NeuFlow v2 optical flow, run locally in the browser.
   Model: NeuFlow v2 (Zhang, Gupta, Jiang, Singh — "NeuFlow v2: Push High-Efficiency Optical Flow To the Limit",
   arXiv 2408.10161), Sintel-tuned weights, Apache-2.0, as the ONNX export by Ibai Gorordo (mirrored on Hugging Face
   at bukuroo/NeuFlowV2-ONNX). Fixed input 432×768 RGB in [0, 1]; output: flow in input pixels such that
   input2(x + f) ≈ input1(x).
   Morphogenesis asks for backward flow (current → previous frame): feed the current frame as input1 and the previous
   frame as input2, then shrink to the flow grid and rescale the vectors to that grid. */
window.TorusFlowAI = (() => {
    'use strict';
    const NAME = 'neuflow_sintel.onnx', REMOTE = 'https://huggingface.co/bukuroo/NeuFlowV2-ONNX/resolve/main/' + NAME, BYTES = 42202229;
    const IW = 768, IH = 432;
    let sess = null, backend = '', loading = null, ort = null;

    async function load(onStatus) {
        if (sess) return backend;
        if (!loading) loading = (async () => {
            ort = await TorusModels.ort();
            const buf = await TorusModels.fetchModel({ name: NAME, remote: REMOTE, bytes: BYTES, onProgress: (g, t) => onStatus?.('Downloading the motion model (first time only) · ' + TorusModels.MB(g) + ' of ' + TorusModels.MB(t || BYTES) + ' MB') });
            onStatus?.('Starting the motion model…');
            const r = await TorusModels.sessions({ flow: buf }, 'motion model');
            sess = r.sessions.flow; backend = r.backend;
            return backend;
        })().catch(e => { loading = null; throw e; });
        return loading;
    }
    const prep = (() => {
        let c = null, g = null;
        return frame => {
            if (!c) { c = document.createElement('canvas'); c.width = IW; c.height = IH; g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; }
            g.drawImage(frame, 0, 0, IW, IH);
            const d = g.getImageData(0, 0, IW, IH).data, n = IW * IH, out = new Float32Array(3 * n);
            for (let p = 0; p < n; p++) { out[p] = d[4 * p] / 255; out[n + p] = d[4 * p + 1] / 255; out[2 * n + p] = d[4 * p + 2] / 255; }
            return out;
        };
    })();
    // Box-average a full-size flow channel down to w×h and scale the vectors into that grid.
    function shrink(src, off, w, h, scale) {
        const out = new Float32Array(w * h), sx = IW / w, sy = IH / h;
        for (let y = 0; y < h; y++) {
            const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.min(IH, Math.floor((y + 1) * sy)));
            for (let x = 0; x < w; x++) {
                const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.min(IW, Math.floor((x + 1) * sx)));
                let a = 0, n = 0;
                for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { a += src[off + yy * IW + xx]; n++; }
                out[y * w + x] = (a / n) * scale;
            }
        }
        return out;
    }
    /* Raw flow between two frames at the flow grid: b(x + f) ≈ a(x). Inputs may be canvases/bitmaps or prepped tensors. */
    async function between(a, b, fw, fh) {
        await load();
        const ta = a instanceof Float32Array ? a : prep(a), tb = b instanceof Float32Array ? b : prep(b);
        const shape = [1, 3, IH, IW];
        const r = await sess.run({ input1: new ort.Tensor('float32', ta, shape), input2: new ort.Tensor('float32', tb, shape) });
        const o = r[sess.outputNames[0]], d = o.data instanceof Float32Array ? o.data : Float32Array.from(o.data);
        o.dispose?.();
        return { u: shrink(d, 0, fw, fh, fw / IW), v: shrink(d, IW * IH, fw, fh, fh / IH), fw, fh };
    }
    /* A per-render stream: push(frame) → backward flow from this frame to the previous one, or null on the first. */
    function stream() {
        let prev = null;
        return {
            async push(frame, fw, fh) {
                const cur = prep(frame);
                const f = prev ? await between(cur, prev, fw, fh) : null;
                prev = cur;
                return f;
            },
            reset() { prev = null; },
        };
    }
    return { load, between, stream, prep, get backend() { return backend; }, get ready() { return !!sess; }, size: [IW, IH] };
})();
