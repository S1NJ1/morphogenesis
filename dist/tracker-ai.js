/* Subject tracking from video: EdgeTAM (Meta's on-device SAM 2 family tracker, CVPR 2025), run locally in the browser.
   Model: facebook/EdgeTAM, Apache-2.0, as the browser ONNX export jax-image-tools/edgetam-video-onnx (four fp32 graphs:
   vision encoder, mask decoder, memory attention, memory encoder; about 62 MB). The memory bank is not a graph: it is
   assembled here, following transformers' EdgeTamVideoModel (_prepare_memory_conditioned_features, _encode_new_memory):
   - the prompted frame decodes on its own features plus the learned no-memory embedding;
   - every later frame attends to the prompted frame's memory (temporal code slot 7) and up to six of the most recent
     tracked frames (slots 1–6), plus object pointers from the prompted frame and up to fifteen recent frames, each
     pointer split into four 64-wide tokens with zero position (EdgeTAM has no temporal code on pointers);
   - each result is encoded back into memory (binarised for the prompted frame, sigmoid otherwise).
   Checked against the PyTorch reference on a Torus clip: the prompted frame and the first propagated frame agree to
   3e-4 in mask logits. Output: 256×256 mask logits per frame over the whole picture (stretched), stored as int8. */
window.TorusTrackAI = (() => {
    'use strict';
    const BASE = 'https://huggingface.co/jax-image-tools/edgetam-video-onnx/resolve/main/';
    const FILES = { enc: ['vision_encoder.onnx', 19826101], dec: ['mask_decoder.onnx', 17800677], att: ['memory_attention.onnx', 20914958], mem: ['memory_encoder.onnx', 6692568] };
    const S = 1024, NUM_MASKMEM = 7, MAX_PTR = 16, MEM = 64, HID = 256, TOK = 512, LR = 256;
    const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
    // Learned constants the graphs leave to the caller: no_memory_embedding (256) then memory_temporal_positional_encoding (7×64).
    const CONST = (() => { const b = atob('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'), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new Float32Array(u.buffer); })();
    const NOMEM = CONST.subarray(0, HID), TPOS = k => CONST.subarray(HID + k * MEM, HID + (k + 1) * MEM);
    let ort = null, sess = null, backend = '', loading = null, cposT = null;

    async function load(onStatus) {
        if (sess) return backend;
        if (!loading) loading = (async () => {
            ort = await TorusModels.ort();
            const total = Object.values(FILES).reduce((a, f) => a + f[1], 0), bufs = {};
            let before = 0;
            for (const [k, [name, bytes]] of Object.entries(FILES)) {
                bufs[k] = await TorusModels.fetchModel({ name: 'edgetam/' + name, remote: BASE + name, bytes, onProgress: g => onStatus?.('Downloading the tracking model (first time only) · ' + TorusModels.MB(before + g) + ' of ' + TorusModels.MB(total) + ' MB') });
                before += bytes;
            }
            onStatus?.('Starting the tracking model…');
            const r = await TorusModels.sessions(bufs, 'tracking model');
            sess = r.sessions; backend = r.backend;
            return backend;
        })().catch(e => { loading = null; throw e; });
        return loading;
    }
    const T = (type, data, dims) => new ort.Tensor(type, data, dims);
    const prep = (() => {
        let c = null, g = null;
        return frame => {
            if (!c) { c = document.createElement('canvas'); c.width = S; c.height = S; g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; }
            g.drawImage(frame, 0, 0, S, S);
            const d = g.getImageData(0, 0, S, S).data, n = S * S, out = new Float32Array(3 * n);
            for (let p = 0; p < n; p++) for (let ch = 0; ch < 3; ch++) out[ch * n + p] = (d[4 * p + ch] / 255 - MEAN[ch]) / STD[ch];
            return out;
        };
    })();
    // (C, HW) → (HW, 1, C), and back.
    function toTokens(chw, C, add = null) {
        const n = chw.length / C, out = new Float32Array(chw.length);
        for (let c = 0; c < C; c++) { const a = add ? add[c] : 0; for (let p = 0; p < n; p++) out[p * C + c] = chw[c * n + p] + a; }
        return out;
    }
    function toMap(tok, C) {
        const n = tok.length / C, out = new Float32Array(tok.length);
        for (let p = 0; p < n; p++) for (let c = 0; c < C; c++) out[c * n + p] = tok[p * C + c];
        return out;
    }
    const f32 = t => t.data instanceof Float32Array ? t.data : Float32Array.from(t.data);
    async function encode(frame) {
        const r = await sess.enc.run({ pixel_values: T('float32', prep(frame), [1, 3, S, S]) }, ['feats0', 'feats1', 'feats2', 'pos2']);
        if (!cposT) cposT = T('float32', toTokens(f32(r.pos2), HID), [4096, 1, HID]);
        r.pos2.dispose?.(); delete r.pos2;
        return r;
    }
    async function decode(f, feat2, points) {
        // Labels: 1 subject, 0 not the subject, 2/3 box corners, −1 padding.
        const n = points.length, xy = new Float32Array(2 * Math.max(1, n)), lb = new Int32Array(Math.max(1, n));
        if (n) points.forEach((p, k) => { xy[2 * k] = p.x * S; xy[2 * k + 1] = p.y * S; lb[k] = typeof p.label === 'number' ? p.label : p.label ? 1 : 0; });
        else lb[0] = -1;   // no prompt: a padding point
        const m = Math.max(1, n);
        return sess.dec.run({ feats0: f.feats0, feats1: f.feats1, feats2: T('float32', feat2, [1, HID, 64, 64]), input_points: T('float32', xy, [1, 1, m, 2]), input_labels: T('int32', lb, [1, 1, m]) },
            ['pred_masks', 'high_res_masks', 'object_pointer', 'object_score_logits']);
    }
    async function remember(f, d, fromPrompt) {
        const r = await sess.mem.run({ vision_features: f.feats2, pred_masks_high_res: d.high_res_masks, is_mask_from_pts: T('bool', new Uint8Array([fromPrompt ? 1 : 0]), [1]) });
        return { tokens: f32(r.memory_tokens).slice(), pos: f32(r.memory_pos_enc).slice() };
    }
    const quant = logits => { const q = new Int8Array(logits.length); for (let p = 0; p < logits.length; p++) q[p] = Math.max(-127, Math.min(127, Math.round(logits[p] * 4))); return q; };
    const release = o => { for (const k in o) o[k]?.dispose?.(); };

    // One step for frame t. bank: Map frame → { tokens, pos, ptr, cond }. dir = +1 forward, −1 backward.
    async function step(frame, t, bank, dir, points) {
        const f = await encode(frame), feats2 = f32(f.feats2);
        let feat2;
        if (points) feat2 = (() => { const o = feats2.slice(); for (let c = 0; c < HID; c++) for (let p = 0; p < 4096; p++) o[c * 4096 + p] += NOMEM[c]; return o; })();
        else {
            const sp = [], spos = [], ptr = [];
            for (const [, b] of bank) if (b.cond) { sp.push(b.tokens); spos.push([b.pos, NUM_MASKMEM - 1]); }
            for (let off = NUM_MASKMEM - 1; off > 0; off--) { const b = bank.get(t - dir * off); if (b && !b.cond) { sp.push(b.tokens); spos.push([b.pos, off - 1]); } }
            for (const [, b] of bank) if (b.cond) ptr.push(b.ptr);
            for (let k = 1; k < MAX_PTR; k++) { const b = bank.get(t - dir * k); if (b && !b.cond) ptr.push(b.ptr); }
            const L = sp.length * TOK, spatial = new Float32Array(L * MEM), spatialPos = new Float32Array(L * MEM);
            sp.forEach((a, k) => spatial.set(a, k * TOK * MEM));
            spos.forEach(([a, slot], k) => { const tp = TPOS(slot), o = k * TOK * MEM; for (let p = 0; p < TOK; p++) for (let c = 0; c < MEM; c++) spatialPos[o + p * MEM + c] = a[p * MEM + c] + tp[c]; });
            const pm = new Float32Array(ptr.length * HID); ptr.forEach((a, k) => pm.set(a, k * HID));   // each pointer → 4 tokens of 64, in order
            const P = ptr.length * 4;
            const r = await sess.att.run({ current_vision_features: T('float32', toTokens(feats2, HID), [4096, 1, HID]), current_vision_position_embeddings: cposT,
                spatial_memory: T('float32', spatial, [L, 1, MEM]), spatial_memory_position_embeddings: T('float32', spatialPos, [L, 1, MEM]),
                pointer_memory: T('float32', pm, [P, 1, MEM]), pointer_memory_position_embeddings: T('float32', new Float32Array(P * MEM), [P, 1, MEM]) });
            const o = r.conditioned_features ?? Object.values(r)[0];
            feat2 = toMap(f32(o), HID); o.dispose?.();
        }
        const d = await decode(f, feat2, points || []);
        const score = f32(d.object_score_logits)[0], logits = f32(d.pred_masks).slice(), ptrv = f32(d.object_pointer).slice(0, HID);
        const mem = await remember(f, d, !!points);
        release(d); release(f);
        bank.set(t, { ...mem, ptr: ptrv, cond: !!points });
        // Keep only what later frames can reach.
        for (const k of [...bank.keys()]) if (!bank.get(k).cond && Math.abs(t - k) >= MAX_PTR) bank.delete(k);
        if (score <= 0) logits.fill(-32);
        return { logits, score };
    }

    /* Segment one frame from clicks (for the live preview while picking). points: [{x, y, label}] with x, y in 0..1;
       label true/1 = subject, false/0 = not the subject, 2 and 3 = a box's top-left and bottom-right corners (SAM's box prompt). */
    async function segment(frame, points, onStatus) {
        await load(onStatus);
        const r = await step(frame, 0, new Map(), 1, points);
        return { logits: r.logits, score: r.score, size: LR };
    }
    /* Track from the prompted frame to both ends of the clip.
       getFrame(i) → canvas/bitmap. Returns { masks: Int8Array[count] (256×256 logits ×4), scores: Float32Array, seconds, backend }. */
    async function track({ getFrame, count, start = 0, points, onStatus, onProgress, isCancelled }) {
        const be = await load(onStatus), t0 = performance.now();
        const masks = new Array(count), scores = new Float32Array(count);
        let done = 0, prompted = null;
        for (const dir of [1, -1]) {
            const bank = new Map();
            // The prompted frame opens both passes: computed once, then reused as the backward pass's memory.
            if (dir < 0) { if (start === 0) break; bank.set(start, prompted); }
            for (let t = dir > 0 ? start : start - 1; t >= 0 && t < count; t += dir) {
                if (isCancelled?.()) throw Error('cancelled');
                const r = await step(await getFrame(t), t, bank, dir, t === start ? points : null);
                if (t === start) prompted = bank.get(start);
                masks[t] = quant(r.logits); scores[t] = r.score; done++;
                onProgress?.(t, masks[t]);
                onStatus?.('Tracking the subject · frame ' + (t + 1) + ' of ' + count + ' (' + done + ' done, ' + be + ')');
            }
        }
        return { masks, scores, seconds: (performance.now() - t0) / 1000, backend: be };
    }
    /* Mask alpha (0–255) at w×h from stored int8 logits (or float logits), bilinear, soft edge of about a pixel. */
    function alpha(q, w, h, out = new Uint8ClampedArray(w * h)) {
        const k = q instanceof Int8Array ? 0.25 : 1, sx = LR / w, sy = LR / h;
        for (let y = 0; y < h; y++) {
            const fy = Math.max(0, Math.min(LR - 1, (y + 0.5) * sy - 0.5)), y0 = fy | 0, y1 = Math.min(LR - 1, y0 + 1), ty = fy - y0;
            for (let x = 0; x < w; x++) {
                const fx = Math.max(0, Math.min(LR - 1, (x + 0.5) * sx - 0.5)), x0 = fx | 0, x1 = Math.min(LR - 1, x0 + 1), tx = fx - x0;
                const a = q[y0 * LR + x0] * (1 - tx) + q[y0 * LR + x1] * tx, b = q[y1 * LR + x0] * (1 - tx) + q[y1 * LR + x1] * tx;
                const l = (a * (1 - ty) + b * ty) * k;
                out[y * w + x] = 255 / (1 + Math.exp(-2 * l));
            }
        }
        return out;
    }
    return { load, segment, track, alpha, get backend() { return backend; }, size: LR };
})();
