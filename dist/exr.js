/* OpenEXR reader for Blender render passes: single- and multi-part scanline
   files, NONE / RLE / ZIPS / ZIP compression, half or float channels.
   Only the parts that are asked for get decompressed. */
window.TorusEXR = (() => {
    'use strict';
    const COMP = ['NONE', 'RLE', 'ZIPS', 'ZIP', 'PIZ', 'PXR24', 'B44', 'B44A', 'DWAA', 'DWAB', 'HTJ2K'];
    const LINES = { NONE: 1, RLE: 1, ZIPS: 1, ZIP: 16, PIZ: 32, PXR24: 16, B44: 32, B44A: 32, DWAA: 32, DWAB: 256 };
    const half = (() => {
        const t = new Float32Array(65536);
        for (let h = 0; h < 65536; h++) {
            const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
            t[h] = e === 0 ? s * m * 5.960464477539063e-8 : e === 31 ? (m ? NaN : s * Infinity) : s * Math.pow(2, e - 15) * (1 + m / 1024);
        }
        return t;
    })();
    function readHeader(d, o) {
        const h = {}, td = new TextDecoder();
        const cstr = () => { let e = o; while (d.getUint8(e) !== 0) e++; const s = td.decode(new Uint8Array(d.buffer, d.byteOffset + o, e - o)); o = e + 1; return s; };
        for (;;) {
            const name = cstr();
            if (!name) break;
            const type = cstr(), size = d.getInt32(o, true);
            o += 4;
            const at = o;
            o += size;
            if (type === 'chlist') {
                const ch = [];
                let p = at;
                while (d.getUint8(p) !== 0) {
                    let e = p; while (d.getUint8(e) !== 0) e++;
                    ch.push({ name: td.decode(new Uint8Array(d.buffer, d.byteOffset + p, e - p)), type: d.getInt32(e + 1, true), xs: d.getInt32(e + 9, true), ys: d.getInt32(e + 13, true) });
                    p = e + 17;
                }
                h.channels = ch;
            } else if (type === 'compression') h.compression = COMP[d.getUint8(at)];
            else if (type === 'box2i') h[name] = [0, 1, 2, 3].map(k => d.getInt32(at + 4 * k, true));
            else if (type === 'int') h[name] = d.getInt32(at, true);
            else if (type === 'string') h[name] = td.decode(new Uint8Array(d.buffer, d.byteOffset + at, size));
            else if (type === 'lineOrder') h.lineOrder = d.getUint8(at);
        }
        return [h, o];
    }
    async function inflate(bytes) {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    function unRLE(src, size) {
        const out = new Uint8Array(size);
        let i = 0, o = 0;
        while (i < src.length && o < size) {
            const c = (src[i] << 24) >> 24;
            i++;
            if (c < 0) { for (let k = 0; k < -c; k++) out[o++] = src[i++]; }
            else { const v = src[i++]; for (let k = 0; k <= c; k++) out[o++] = v; }
        }
        return out;
    }
    // ZIP and RLE store a byte predictor over two interleaved halves.
    function unpredict(t) {
        for (let i = 1; i < t.length; i++) t[i] = (t[i - 1] + t[i] - 128) & 255;
        const out = new Uint8Array(t.length), half2 = (t.length + 1) >> 1;
        for (let i = 0, a = 0, b = half2; i < t.length; i += 2) { out[i] = t[a++]; if (i + 1 < t.length) out[i + 1] = t[b++]; }
        return out;
    }
    /* parse(buffer, want) → { width, height, parts: [{ name, header }], read(partName) → Promise<{channel: Float32Array}> }
       want: optional filter (name => boolean) for parts to decode. */
    function parse(buffer) {
        const d = new DataView(buffer);
        if (d.getUint32(0, true) !== 20000630) throw Error('Not an OpenEXR file.');
        const flags = d.getUint32(4, true), multi = !!(flags & 0x1000), tiled = !!(flags & 0x200);
        if (tiled) throw Error('Tiled EXR is not supported. Render scanline EXR (Blender’s default).');
        let o = 8;
        const headers = [];
        if (multi) { while (d.getUint8(o) !== 0) { const [h, n] = readHeader(d, o); headers.push(h); o = n; } o++; }
        else { const [h, n] = readHeader(d, o); headers.push(h); o = n; }
        // Offset tables, one per part.
        const tables = headers.map(h => {
            const [x0, y0, x1, y1] = h.dataWindow, lines = LINES[h.compression] || 1;
            const count = h.chunkCount ?? Math.ceil((y1 - y0 + 1) / lines);
            const t = [];
            for (let i = 0; i < count; i++, o += 8) t.push(d.getUint32(o, true) + d.getUint32(o + 4, true) * 4294967296);
            return t;
        });
        const [x0, y0, x1, y1] = headers[0].dataWindow, width = x1 - x0 + 1, height = y1 - y0 + 1;
        async function decodePart(index) {
            const h = headers[index], lines = LINES[h.compression];
            if (!['NONE', 'RLE', 'ZIPS', 'ZIP'].includes(h.compression))
                throw Error('EXR compression ' + h.compression + ' is not supported yet. In Blender, set Output › Codec to ZIP.');
            const [px0, py0, px1, py1] = h.dataWindow, w = px1 - px0 + 1, hh = py1 - py0 + 1;
            const chans = h.channels.slice().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
            const out = {};
            for (const c of chans) out[c.name] = new Float32Array(w * hh);
            const bpp = c => (c.type === 1 ? 2 : 4);
            const lineBytes = chans.reduce((t, c) => t + bpp(c) * w, 0);
            await Promise.all(tables[index].map(async off => {
                let p = off + (multi ? 4 : 0);
                const y = d.getInt32(p, true), size = d.getInt32(p + 4, true);
                p += 8;
                const n = Math.min(lines, py1 - y + 1), expected = n * lineBytes;
                let raw = new Uint8Array(buffer, p, size);
                if (h.compression === 'ZIP' || h.compression === 'ZIPS') raw = size < expected ? unpredict(await inflate(raw)) : raw;
                else if (h.compression === 'RLE') raw = size < expected ? unpredict(unRLE(raw, expected)) : raw;
                const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
                let q = 0;
                for (let l = 0; l < n; l++) {
                    const row = (y + l - py0) * w;
                    for (const c of chans) {
                        const dst = out[c.name];
                        if (c.type === 1) for (let x = 0; x < w; x++, q += 2) dst[row + x] = half[v.getUint16(q, true)];
                        else if (c.type === 2) for (let x = 0; x < w; x++, q += 4) dst[row + x] = v.getFloat32(q, true);
                        else for (let x = 0; x < w; x++, q += 4) dst[row + x] = v.getUint32(q, true);
                    }
                }
            }));
            return out;
        }
        // Parts by short name: multi-part files name each part (e.g. "ViewLayer.Vector");
        // single-part files hold every channel in one part, named by prefix.
        const parts = headers.map((h, i) => ({ name: h.name || '', header: h, index: i }));
        return {
            width, height, multi, headers, parts,
            compression: headers[0].compression,
            attributes: Object.assign({}, ...headers.map(h => h)),
            async channels(match) {
                const result = {};
                for (const part of parts) {
                    if (!part.header.channels.some(c => match(c.name))) continue;
                    const all = await decodePart(part.index);
                    for (const [k, v] of Object.entries(all)) if (match(k)) result[k] = v;
                }
                return result;
            }
        };
    }
    return { parse, half };
})();
