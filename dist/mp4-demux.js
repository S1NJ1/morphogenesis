/* Frame-accurate clip reading for Morphogenesis.
   Parses MP4 / MOV (regular and fragmented) from a File without loading it
   whole, then decodes with WebCodecs: frame n is exactly the n-th frame in
   presentation order, B-frames included. The audio track's samples are kept
   so exports can carry the sound across untouched. */
window.TorusDemux = (() => {
    'use strict';
    const u32 = (d, o) => d.getUint32(o);
    const u64 = (d, o) => d.getUint32(o) * 4294967296 + d.getUint32(o + 4);
    const type = (d, o) => String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3));
    const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'mvex', 'moof', 'traf', 'dinf', 'udta']);
    function boxes(d, start, end, out = []) {
        for (let o = start; o + 8 <= end;) {
            let size = u32(d, o), head = 8;
            const t = type(d, o + 4);
            if (size === 1) { size = u64(d, o + 8); head = 16; }
            else if (size === 0) size = end - o;
            if (size < head || o + size > end) break;
            out.push({ type: t, start: o, head: o + head, end: o + size });
            o += size;
        }
        return out;
    }
    const child = (d, box, t) => boxes(d, box.head, box.end).find(b => b.type === t);
    const children = (d, box, t) => boxes(d, box.head, box.end).filter(b => b.type === t);
    function path(d, box, ...types) { let b = box; for (const t of types) { b = b && child(d, b, t); } return b; }
    const hex = (v, n = 2) => v.toString(16).padStart(n, '0');

    // ---------- codec strings ----------
    function avcCodec(c) { return 'avc1.' + hex(c[1]) + hex(c[2]) + hex(c[3]); }
    function hevcCodec(c, fourcc) {
        const space = c[1] >> 6, tier = (c[1] >> 5) & 1, profile = c[1] & 31;
        let compat = (c[2] << 24 | c[3] << 16 | c[4] << 8 | c[5]) >>> 0, rev = 0;
        for (let i = 0; i < 32; i++) { rev = (rev << 1 | (compat & 1)) >>> 0; compat >>>= 1; }
        const cons = [c[6], c[7], c[8], c[9], c[10], c[11]];
        while (cons.length && cons[cons.length - 1] === 0) cons.pop();
        return [fourcc, (space ? 'ABC'[space - 1] : '') + profile, rev.toString(16), (tier ? 'H' : 'L') + c[12], ...cons.map(x => x.toString(16).toUpperCase())].join('.');
    }
    function av1Codec(c) {
        const profile = c[1] >> 5, level = c[1] & 31, tier = c[2] >> 7, hi = (c[2] >> 6) & 1, twelve = (c[2] >> 5) & 1;
        const depth = hi ? (twelve ? 12 : 10) : 8;
        return 'av01.' + profile + '.' + String(level).padStart(2, '0') + (tier ? 'H' : 'M') + '.' + String(depth).padStart(2, '0');
    }
    function vp9Codec(c) { return 'vp09.' + String(c[4]).padStart(2, '0') + '.' + String(c[5]).padStart(2, '0') + '.' + String(c[6] >> 4).padStart(2, '0'); }
    const PRORES = new Set(['apcn', 'apch', 'apcs', 'apco', 'ap4h', 'ap4x', 'aprn', 'aprh']);

    // ---------- parsing ----------
    async function read(file, start, end) { return new DataView(await file.slice(start, end).arrayBuffer()); }
    async function topLevel(file) {
        const list = [];
        for (let o = 0; o + 8 <= file.size;) {
            const h = await read(file, o, Math.min(file.size, o + 16));
            let size = u32(h, 0), head = 8;
            const t = type(h, 4);
            if (size === 1) { size = u64(h, 8); head = 16; } else if (size === 0) size = file.size - o;
            if (size < head) break;
            list.push({ type: t, start: o, size });
            o += size;
        }
        return list;
    }
    function sampleTable(d, stbl, timescale) {
        const get = t => child(d, stbl, t);
        const samples = [];
        const stsz = get('stsz'), stz2 = get('stz2');
        let sizes = [];
        if (stsz) { const fixed = u32(d, stsz.head + 4), n = u32(d, stsz.head + 8); for (let i = 0; i < n; i++) sizes.push(fixed || u32(d, stsz.head + 12 + 4 * i)); }
        else if (stz2) { const bits = d.getUint8(stz2.head + 7), n = u32(d, stz2.head + 8); for (let i = 0; i < n; i++) sizes.push(bits === 16 ? d.getUint16(stz2.head + 12 + 2 * i) : bits === 8 ? d.getUint8(stz2.head + 12 + i) : (d.getUint8(stz2.head + 12 + (i >> 1)) >> (i & 1 ? 0 : 4)) & 15); }
        const n = sizes.length;
        if (!n) return samples;
        // Chunk offsets and samples per chunk.
        const stco = get('stco'), co64 = get('co64'), offsets = [];
        if (stco) { const c = u32(d, stco.head + 4); for (let i = 0; i < c; i++) offsets.push(u32(d, stco.head + 8 + 4 * i)); }
        else if (co64) { const c = u32(d, co64.head + 4); for (let i = 0; i < c; i++) offsets.push(u64(d, co64.head + 8 + 8 * i)); }
        const stsc = get('stsc'), runs = [];
        if (stsc) { const c = u32(d, stsc.head + 4); for (let i = 0; i < c; i++) runs.push([u32(d, stsc.head + 8 + 12 * i), u32(d, stsc.head + 12 + 12 * i)]); }
        let s = 0;
        for (let r = 0; r < runs.length && s < n; r++) {
            const first = runs[r][0], last = r + 1 < runs.length ? runs[r + 1][0] - 1 : offsets.length, per = runs[r][1];
            for (let chunk = first; chunk <= last && s < n; chunk++) {
                let off = offsets[chunk - 1];
                for (let k = 0; k < per && s < n; k++, s++) { samples.push({ offset: off, size: sizes[s], dts: 0, cts: 0, key: false }); off += sizes[s]; }
            }
        }
        // Decode times.
        const stts = get('stts');
        let t = 0, i = 0;
        if (stts) { const c = u32(d, stts.head + 4); for (let e = 0; e < c; e++) { const count = u32(d, stts.head + 8 + 8 * e), delta = u32(d, stts.head + 12 + 8 * e); for (let k = 0; k < count && i < samples.length; k++, i++) { samples[i].dts = t; samples[i].dur = delta; t += delta; } } }
        // Composition offsets (B-frames).
        const ctts = get('ctts');
        for (const sm of samples) sm.cts = sm.dts;
        if (ctts) {
            const version = d.getUint8(ctts.head), c = u32(d, ctts.head + 4);
            i = 0;
            for (let e = 0; e < c; e++) { const count = u32(d, ctts.head + 8 + 8 * e), off = version ? d.getInt32(ctts.head + 12 + 8 * e) : u32(d, ctts.head + 12 + 8 * e); for (let k = 0; k < count && i < samples.length; k++, i++) samples[i].cts = samples[i].dts + off; }
        }
        const stss = get('stss');
        if (stss) { const c = u32(d, stss.head + 4); for (let e = 0; e < c; e++) { const k = u32(d, stss.head + 8 + 4 * e) - 1; if (samples[k]) samples[k].key = true; } }
        else for (const sm of samples) sm.key = true;
        return samples;
    }
    function describe(d, stsd) {
        const entry = boxes(d, stsd.head + 8, stsd.end)[0];
        if (!entry) return null;
        const fourcc = entry.type;
        const info = { fourcc };
        if (['avc1', 'avc3', 'hvc1', 'hev1', 'av01', 'vp09', 'encv'].includes(fourcc) || PRORES.has(fourcc) || /^(mp4v|jpeg|mjpa)$/.test(fourcc)) {
            info.kind = 'video';
            info.width = d.getUint16(entry.head + 24); info.height = d.getUint16(entry.head + 26);
            for (const b of boxes(d, entry.head + 78, entry.end)) {
                const bytes = new Uint8Array(d.buffer, d.byteOffset + b.head, b.end - b.head);
                if (b.type === 'avcC') { info.codec = avcCodec(bytes); info.description = bytes.slice(); }
                if (b.type === 'hvcC') { info.codec = hevcCodec(bytes, fourcc === 'hev1' ? 'hev1' : 'hvc1'); info.description = bytes.slice(); }
                if (b.type === 'av1C') { info.codec = av1Codec(bytes); info.description = bytes.slice(); }
                if (b.type === 'vpcC') info.codec = vp9Codec(bytes);
            }
        } else if (['mp4a', 'Opus', 'alac', 'lpcm', 'sowt', 'twos', 'ac-3', 'ec-3'].includes(fourcc)) {
            info.kind = 'audio';
            info.channels = d.getUint16(entry.head + 16); info.sampleRate = d.getUint32(entry.head + 24) >>> 16;
            // The whole sample entry is kept, so it can be written into an export as is.
            info.entry = new Uint8Array(d.buffer, d.byteOffset + entry.start, entry.end - entry.start).slice();
        }
        return info;
    }
    async function parse(file) {
        const top = await topLevel(file);
        const moovBox = top.find(b => b.type === 'moov');
        if (!moovBox) throw Error('This file has no movie header. It may still be rendering, or it is not an MP4 or MOV file.');
        const d = await read(file, moovBox.start, moovBox.start + moovBox.size);
        const moov = { type: 'moov', start: 0, head: 8, end: d.byteLength };
        const tracks = [];
        for (const trak of children(d, moov, 'trak')) {
            const mdhd = path(d, trak, 'mdia', 'mdhd'), hdlr = path(d, trak, 'mdia', 'hdlr'), stbl = path(d, trak, 'mdia', 'minf', 'stbl'), tkhd = child(d, trak, 'tkhd');
            if (!mdhd || !stbl) continue;
            const v = d.getUint8(mdhd.head), timescale = u32(d, mdhd.head + (v ? 20 : 12));
            const handler = hdlr ? type(d, hdlr.head + 8) : '';
            const info = describe(d, child(d, stbl, 'stsd')) || {};
            const id = tkhd ? u32(d, tkhd.head + (d.getUint8(tkhd.head) ? 20 : 12)) : 0;
            let mediaTime = 0;
            const elst = path(d, trak, 'edts', 'elst');
            if (elst) { const ev = d.getUint8(elst.head), c = u32(d, elst.head + 4); for (let e = 0; e < c; e++) { const mt = ev ? Number(d.getBigInt64(elst.head + 8 + 20 * e + 8)) : d.getInt32(elst.head + 8 + 12 * e + 4); if (mt >= 0) { mediaTime = mt; break; } } }
            tracks.push({ id, handler, timescale, mediaTime, ...info, samples: sampleTable(d, stbl, timescale) });
        }
        // Fragmented files keep their samples in moof boxes.
        const trex = {};
        const mvex = child(d, moov, 'mvex');
        if (mvex) for (const t of children(d, mvex, 'trex')) trex[u32(d, t.head + 4)] = { dur: u32(d, t.head + 12), size: u32(d, t.head + 16), flags: u32(d, t.head + 20) };
        const nextDts = {};
        for (const m of top.filter(b => b.type === 'moof')) {
            const md = await read(file, m.start, m.start + m.size);
            const moof = { type: 'moof', start: 0, head: 8, end: md.byteLength };
            for (const traf of children(md, moof, 'traf')) {
                const tfhd = child(md, traf, 'tfhd'), fl = u32(md, tfhd.head) & 0xffffff, tid = u32(md, tfhd.head + 4);
                const track = tracks.find(t => t.id === tid);
                if (!track) continue;
                let p = tfhd.head + 8, base = m.start;
                if (fl & 1) { base = u64(md, p); p += 8; }
                if (fl & 2) p += 4;
                const def = { ...(trex[tid] || { dur: 0, size: 0, flags: 0 }) };
                if (fl & 8) { def.dur = u32(md, p); p += 4; }
                if (fl & 16) { def.size = u32(md, p); p += 4; }
                if (fl & 32) { def.flags = u32(md, p); p += 4; }
                if (!(fl & 1) && (fl & 0x20000)) base = m.start;
                const tfdt = child(md, traf, 'tfdt');
                let dts = tfdt ? (md.getUint8(tfdt.head) ? u64(md, tfdt.head + 4) : u32(md, tfdt.head + 4)) : (nextDts[tid] || 0);
                for (const trun of children(md, traf, 'trun')) {
                    const tv = md.getUint8(trun.head), tf = u32(md, trun.head) & 0xffffff, count = u32(md, trun.head + 4);
                    let q = trun.head + 8, off = base;
                    if (tf & 1) { off = base + md.getInt32(q); q += 4; }
                    let firstFlags = null;
                    if (tf & 4) { firstFlags = u32(md, q); q += 4; }
                    for (let k = 0; k < count; k++) {
                        let dur = def.dur, size = def.size, flags = k === 0 && firstFlags !== null ? firstFlags : def.flags, ct = 0;
                        if (tf & 0x100) { dur = u32(md, q); q += 4; }
                        if (tf & 0x200) { size = u32(md, q); q += 4; }
                        if (tf & 0x400) { flags = u32(md, q); q += 4; }
                        if (tf & 0x800) { ct = tv ? md.getInt32(q) : u32(md, q); q += 4; }
                        track.samples.push({ offset: off, size, dts, cts: dts + ct, dur, key: !((flags >> 16) & 1) });
                        off += size; dts += dur;
                    }
                }
                nextDts[tid] = dts;
            }
        }
        return { tracks, video: tracks.find(t => t.kind === 'video' || t.handler === 'vide'), audio: tracks.find(t => t.kind === 'audio' && t.samples.length) };
    }

    // ---------- decoding ----------
    const RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];
    function snap(fps) {
        let best = RATES[0];
        for (const r of RATES) if (Math.abs(r - fps) < Math.abs(best - fps)) best = r;
        return Math.abs(best - fps) / fps < 0.01 ? best : Math.round(fps * 1000) / 1000;
    }
    async function open(file) {
        if (typeof VideoDecoder === 'undefined') throw Object.assign(Error('This browser has no WebCodecs.'), { fallback: true });
        const movie = await parse(file), v = movie.video;
        if (!v || !v.samples.length) throw Object.assign(Error('No video track was found in this file.'), { fallback: false });
        if (PRORES.has(v.fourcc)) throw Object.assign(Error('This clip is Apple ProRes, which browsers cannot decode. Export it as H.264 or HEVC (H.265), or as a PNG sequence.'), { fallback: false });
        if (!v.codec) throw Object.assign(Error('Unknown video codec "' + v.fourcc + '".'), { fallback: true });
        const config = { codec: v.codec, codedWidth: v.width, codedHeight: v.height, ...(v.description ? { description: v.description } : {}), optimizeForLatency: false };
        const support = await VideoDecoder.isConfigSupported(config).catch(() => ({ supported: false }));
        if (!support.supported) {
            const name = /^hvc1|^hev1/.test(v.codec) ? 'HEVC (H.265)' : /^av01/.test(v.codec) ? 'AV1' : /^vp09/.test(v.codec) ? 'VP9' : 'H.264';
            throw Object.assign(Error(name + ' at ' + v.width + ' × ' + v.height + ' cannot be decoded in this browser. Use Chrome, or export H.264.'), { fallback: true });
        }
        // Presentation order = sorted composition times.
        const S = v.samples.map((s, i) => ({ ...s, i }));
        const order = S.slice().sort((a, b) => a.cts - b.cts);
        const toUs = t => Math.round((t - v.mediaTime) * 1e6 / v.timescale);
        order.forEach((s, k) => { s.pts = toUs(s.cts); s.frame = k; });
        const deltas = order.slice(1).map((s, k) => s.cts - order[k].cts).filter(x => x > 0).sort((a, b) => a - b);
        const fps = deltas.length ? snap(v.timescale / deltas[deltas.length >> 1]) : 24;
        const keys = S.filter(s => s.key);
        let decoder = null, fed = -1, outputs = new Map(), waiters = [], failure = null, gone = new Set(), wanted = -Infinity;
        function make() {
            decoder?.close?.();
            outputs.forEach(p => p.then(b => b.close(), () => {})); outputs = new Map();
            failure = null; gone = new Set();
            decoder = new VideoDecoder({
                // Hardware decoders lend frames from a small pool: copy each one off and return it at once.
                output: f => {
                    const ts = f.timestamp;
                    if (ts < wanted - 1) { f.close(); gone.add(ts); return; }
                    const bmp = createImageBitmap(f).finally(() => f.close());
                    outputs.set(ts, bmp);
                    bmp.then(() => waiters.splice(0).forEach(w => w()), () => {});
                    while (outputs.size > 10) {
                        const keys2 = [...outputs.keys()], passed = keys2.filter(t => t < wanted);
                        const drop = passed.length ? Math.min(...passed) : Math.max(...keys2.filter(t => t !== ts));
                        outputs.get(drop).then(b => b.close(), () => {}); outputs.delete(drop); gone.add(drop);
                        if (!passed.length) break;
                    }
                },
                error: e => { failure = e; waiters.splice(0).forEach(w => w()); }
            });
            decoder.configure(config);
            fed = -1;
        }
        const chunkCache = new Map();
        async function bytes(s) {
            // Read a run of samples in one slice when they are contiguous.
            if (chunkCache.has(s.i)) { const b = chunkCache.get(s.i); chunkCache.delete(s.i); return b; }
            const run = [s];
            for (let j = s.i + 1; j < S.length && run.length < 24 && S[j].offset === run[run.length - 1].offset + run[run.length - 1].size; j++) run.push(S[j]);
            const buf = new Uint8Array(await file.slice(s.offset, run[run.length - 1].offset + run[run.length - 1].size).arrayBuffer());
            for (const r of run.slice(1)) chunkCache.set(r.i, buf.subarray(r.offset - s.offset, r.offset - s.offset + r.size));
            if (chunkCache.size > 200) chunkCache.clear();
            return buf.subarray(0, s.size);
        }
        async function feed(upTo) {
            const dec = decoder;
            while (fed < upTo && fed + 1 < S.length) {
                const s = S[fed + 1], data = await bytes(s);
                if (dec !== decoder || dec.state !== 'configured') return;
                dec.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: toUs(s.cts), duration: Math.round((s.dur || 0) * 1e6 / v.timescale), data }));
                fed++;
                if (dec.decodeQueueSize > 16) await new Promise(r => setTimeout(r, 1));
            }
            if (fed + 1 >= S.length && dec === decoder && dec.state === 'configured') await dec.flush().catch(e => { failure = failure || e; });
        }
        function restartFor(target) {
            let k = keys[0];
            for (const c of keys) if (c.i <= target.i && c.cts <= target.cts) k = c;
            make();
            fed = k.i - 1;
        }
        async function frameAt(n) {
            const target = order[Math.max(0, Math.min(order.length - 1, n))];
            if (outputs.has(target.pts)) return outputs.get(target.pts);
            // Keep decoding forward when the target is just ahead; otherwise restart at the keyframe before it.
            wanted = target.pts;
            const keyBetween = keys.some(k => k.i > fed && k.i <= target.i);
            if (!decoder || failure || fed < 0 || gone.has(target.pts) || (keyBetween && target.i - fed > 24)) restartFor(target);
            let restarted = false;
            for (let guard = 0; guard < S.length + 64; guard++) {
                if (outputs.has(target.pts)) return outputs.get(target.pts);
                if (failure) { if (restarted) throw failure; restarted = true; restartFor(target); continue; }
                // Fed well past the target without seeing it: it was dropped from the window. Start over once.
                if (gone.has(target.pts) || fed - target.i > 40 || (fed + 1 >= S.length && decoder.decodeQueueSize === 0 && guard > 4)) {
                    if (restarted) break;
                    restarted = true; restartFor(target); continue;
                }
                const got = new Promise(r => waiters.push(r));
                await feed(Math.min(S.length - 1, fed + 4));
                await Promise.race([got, new Promise(r => setTimeout(r, 40))]);
            }
            if (outputs.has(target.pts)) return outputs.get(target.pts);
            // Some decoders retime by a microsecond: accept the nearest frame within half a frame.
            let best = null, gap = Infinity;
            for (const [t, f] of outputs) if (Math.abs(t - target.pts) < gap) { gap = Math.abs(t - target.pts); best = f; }
            // (values are promises of ImageBitmaps)
            if (best && gap < 5e5 / fps) return best;
            throw Error('Frame ' + (n + 1) + ' could not be decoded.');
        }
        const W0 = v.width, H0 = v.height;
        let lock = Promise.resolve();
        return {
            kind: 'video', name: file.name, W0, H0, fps, count: order.length, codec: v.codec,
            audio: movie.audio ? { ...movie.audio, durationUs: 0 } : null,
            // One request at a time: the viewer and a render must not share the decoder mid-run.
            frame(i, w = W0, h = H0) {
                const run = lock.then(async () => {
                    const f = await (await frameAt(i));
                    const c = document.createElement('canvas');
                    c.width = w; c.height = h;
                    c.getContext('2d', { willReadFrequently: true }).drawImage(f, 0, 0, w, h);
                    c.naturalWidth = w; c.naturalHeight = h;
                    return c;
                });
                lock = run.catch(() => {});
                return run;
            },
            // Audio samples between two presentation times (seconds), for passthrough.
            audioBetween(t0, t1) {
                const a = movie.audio;
                if (!a) return null;
                const list = a.samples.filter(s => { const t = (s.cts - a.mediaTime) / a.timescale; return t >= t0 - 1e-6 && t < t1 - 1e-6; });
                return { track: a, samples: list, read: s => file.slice(s.offset, s.offset + s.size).arrayBuffer() };
            },
            close() { try { decoder?.close(); } catch {} outputs.forEach(p => p.then(b => b.close(), () => {})); outputs.clear(); }
        };
    }
    return { parse, open };
})();
