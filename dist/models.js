/* Shared loader for the in-browser AI models (depth, tracking, motion).
   onnxruntime-web is imported once. Each model is looked for first in the local models/ folder next to this page
   (so a lab with the models copied in works offline), then downloaded from its public host and kept in the
   browser's Cache Storage so the download happens only once. */
window.TorusModels = (() => {
    'use strict';
    const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
    const CACHE = 'torus-models-v1';
    let ortP = null;

    function ort() {
        if (!ortP) ortP = import(/* webpackIgnore: true */ ORT + 'ort.webgpu.bundle.min.mjs').then(m => { m.env.wasm.wasmPaths = ORT; return m; });
        return ortP;
    }
    async function read(r, onProgress, hint) {
        const total = Number(r.headers.get('content-length')) || hint || 0, reader = r.body.getReader(), parts = [];
        let got = 0;
        for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress?.(got, total); }
        const buf = new Uint8Array(got); let o = 0;
        for (const p of parts) { buf.set(p, o); o += p.length; }
        return buf;
    }
    /* fetchModel({ name, remote, bytes, onProgress }) → Uint8Array. remote = full URL. bytes = expected size (for progress). */
    async function fetchModel({ name, remote, bytes = 0, onProgress }) {
        try {
            const r = await fetch('models/' + name);
            if (r.ok && (r.headers.get('content-type') || '').indexOf('text/html') < 0) return await read(r, onProgress, bytes);
        } catch {}
        let cache = null;
        try { cache = await caches.open(CACHE); const hit = await cache.match(remote); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch {}
        const r = await fetch(remote);
        if (!r.ok) throw Error('Could not download ' + name + ' (' + r.status + ').');
        const buf = await read(r, onProgress, bytes);
        try { await cache?.put(remote, new Response(buf.slice(), { headers: { 'content-type': 'application/octet-stream' } })); } catch {}
        return buf;
    }
    /* sessions(bufs: {key: Uint8Array}) → { sessions: {key: InferenceSession}, backend } — WebGPU, else WASM. */
    async function sessions(bufs, label = 'model') {
        const o = await ort();
        const make = async eps => {
            const out = {};
            for (const [k, b] of Object.entries(bufs)) out[k] = await o.InferenceSession.create(b, { executionProviders: eps, graphOptimizationLevel: 'all' });
            return out;
        };
        try { return { sessions: await make(['webgpu']), backend: 'WebGPU' }; }
        catch (e) { console.warn('WebGPU unavailable for the ' + label + ', using WASM', e); return { sessions: await make(['wasm']), backend: 'CPU (WASM, slow)' }; }
    }
    const MB = n => Math.round(n / 1e6);
    return { ort, fetchModel, sessions, MB };
})();
