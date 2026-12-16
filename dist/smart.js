/* Optional smart tools. Nothing here loads until the artist asks for it; the
   rest of the lab stays fully offline. Models come from the Hugging Face hub via
   Transformers.js and run locally (WebGPU when available, otherwise WASM).
   Depth Anything V2 Small: Apache-2.0. SlimSAM (Segment Anything): Apache-2.0. */
window.TorusSmart = (() => {
    'use strict';
    const CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.3';
    let libPromise = null;
    const lib = () => libPromise || (libPromise = import(CDN).then((m) => { m.env.allowLocalModels = false; return m; }).catch((e) => { libPromise = null; throw e; }));
    let deviceKind = null;
    async function device() {
        if (deviceKind) return deviceKind;
        try { if (navigator.gpu && (await navigator.gpu.requestAdapter())) return (deviceKind = 'webgpu'); } catch {}
        return (deviceKind = 'wasm');
    }
    async function attempt(make, configs) {
        let error;
        for (const c of configs) { try { return await make(c); } catch (e) { error = e; console.warn('Smart tools: falling back from', c, e); } }
        throw error;
    }
    const configs = async () => ((await device()) === 'webgpu'
        ? [{ device: 'webgpu', dtype: 'fp16' }, { device: 'webgpu', dtype: 'fp32' }, { device: 'wasm', dtype: 'q8' }]
        : [{ device: 'wasm', dtype: 'q8' }, { device: 'wasm', dtype: 'fp32' }]);
    function plateCanvas(img, limit) {
        const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, k = Math.min(1, limit / Math.max(w, h));
        const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return c;
    }
    async function raw(L, c) { return L.RawImage.fromCanvas ? L.RawImage.fromCanvas(c) : L.RawImage.fromURL(c.toDataURL('image/png')); }
    const progressText = (cb) => (p) => {
        if (!cb || !p) return;
        if (p.status === 'progress' && p.total) cb(`Downloading ${p.file?.split('/').pop() || 'model'} · ${Math.round(p.progress || 0)}%`);
        else if (p.status === 'ready') cb('Model ready');
    };

    let depthPipe = null;
    // Relative depth, lighter is nearer (Depth Anything predicts disparity).
    async function depth(img, onProgress) {
        const L = await lib();
        if (!depthPipe) depthPipe = await attempt((c) => L.pipeline('depth-estimation', 'onnx-community/depth-anything-v2-small', { ...c, progress_callback: progressText(onProgress) }), await configs());
        onProgress?.('Estimating depth…');
        const c = plateCanvas(img, 1536), out = await depthPipe(await raw(L, c)), d = out.depth;
        const result = Object.assign(document.createElement('canvas'), { width: d.width, height: d.height });
        const g = result.getContext('2d'), im = g.createImageData(d.width, d.height), ch = d.channels || 1;
        for (let p = 0; p < d.width * d.height; p++) {
            const v = d.data[p * ch];
            im.data[4 * p] = im.data[4 * p + 1] = im.data[4 * p + 2] = v; im.data[4 * p + 3] = 255;
        }
        g.putImageData(im, 0, 0);
        return result;
    }

    const SAM_ID = 'Xenova/slimsam-77-uniform';
    let sam = null, embedding = null, embeddedFor = null;
    async function samFor(img, onProgress) {
        const L = await lib();
        if (!sam) {
            const processor = await L.AutoProcessor.from_pretrained(SAM_ID);
            const model = await attempt((c) => L.SamModel.from_pretrained(SAM_ID, { ...c, progress_callback: progressText(onProgress) }), await configs());
            sam = { L, processor, model };
        }
        if (embeddedFor !== img) {
            onProgress?.('Reading the artwork for selection…');
            const c = plateCanvas(img, 1024), inputs = await sam.processor(await raw(L, c));
            embedding = { c, inputs, features: await sam.model.get_image_embeddings(inputs) };
            embeddedFor = img;
        }
        return embedding;
    }
    // points: [{x, y, label}] in 0..1 plate coordinates; label 1 adds, 0 removes.
    async function select(img, points, onProgress) {
        const e = await samFor(img, onProgress), { L, processor, model } = sam;
        const [rh, rw] = e.inputs.reshaped_input_sizes[0];
        const input_points = new L.Tensor('float32', points.flatMap((p) => [p.x * rw, p.y * rh]), [1, 1, points.length, 2]);
        const input_labels = new L.Tensor('int64', points.map((p) => BigInt(p.label)), [1, 1, points.length]);
        const out = await model({ ...e.features, input_points, input_labels });
        const masks = await processor.post_process_masks(out.pred_masks, e.inputs.original_sizes, e.inputs.reshaped_input_sizes);
        const scores = Array.from(out.iou_scores.data), best = scores.indexOf(Math.max(...scores)), n = scores.length;
        const m = L.RawImage.fromTensor(masks[0][0]);
        const c = Object.assign(document.createElement('canvas'), { width: m.width, height: m.height });
        const g = c.getContext('2d'), im = g.createImageData(m.width, m.height);
        for (let p = 0; p < m.width * m.height; p++) {
            const on = m.data[n * p + best] ? 255 : 0;
            im.data[4 * p] = im.data[4 * p + 1] = im.data[4 * p + 2] = on; im.data[4 * p + 3] = 255;
        }
        g.putImageData(im, 0, 0);
        return { canvas: c, score: scores[best] };
    }
    return { depth, select, forget: () => { embedding = null; embeddedFor = null; } };
})();
