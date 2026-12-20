/* Torus Texture Lab — True 16-bit RGBA PNG Encoder (png16.js)
   Zero-dependency RFC 2083 16-bit/channel PNG encoder with embedded sRGB + gAMA chunks.
   Supports 4K & 8K master exports with full 16-bit alpha and optional float32 input. */
window.TorusPNG16 = (() => {
    'use strict';

    const CRC_TABLE = (() => {
        const t = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
            t[n] = c >>> 0;
        }
        return t;
    })();

    function crc32(bytes) {
        let c = 0xffffffff;
        for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    }

    function makeChunk(typeStr, data) {
        const len = data.length;
        const out = new Uint8Array(12 + len);
        const dv = new DataView(out.buffer);
        dv.setUint32(0, len, false);
        for (let i = 0; i < 4; i++) out[4 + i] = typeStr.charCodeAt(i);
        out.set(data, 8);
        const crc = crc32(out.subarray(4, 8 + len));
        dv.setUint32(8 + len, crc, false);
        return out;
    }

    async function deflateZlib(raw) {
        const cs = new CompressionStream('deflate');
        const writer = cs.writable.getWriter();
        writer.write(raw);
        writer.close();
        const chunks = [];
        const reader = cs.readable.getReader();
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            chunks.push(value);
        }
        let total = 0;
        for (const ch of chunks) total += ch.length;
        const out = new Uint8Array(total);
        let off = 0;
        for (const ch of chunks) { out.set(ch, off); off += ch.length; }
        return out;
    }

    // Encode RGBA Uint16Array (or Float32Array [0..1] or HTMLCanvasElement) -> 16-bit PNG Blob
    async function encode(input, width, height) {
        let w = width, h = height;
        let u16 = null;

        if (input instanceof HTMLCanvasElement) {
            w = input.width; h = input.height;
            const d8 = input.getContext('2d').getImageData(0, 0, w, h).data;
            u16 = new Uint16Array(w * h * 4);
            // Exact 8->16 bit expansion (v * 257 = (v << 8) | v) preserving 0->0 and 255->65535
            for (let i = 0; i < d8.length; i++) u16[i] = (d8[i] << 8) | d8[i];
        } else if (input instanceof Float32Array) {
            u16 = new Uint16Array(w * h * 4);
            for (let i = 0; i < u16.length; i++) {
                const v = input[i];
                u16[i] = Math.max(0, Math.min(65535, Math.round(v * 65535)));
            }
        } else if (input instanceof Uint16Array) {
            u16 = input;
        } else {
            throw Error('TorusPNG16.encode: unsupported input type');
        }

        // Build filtered scanlines (filter type 1 = Sub, 8 bytes per RGBA16 pixel -> high compression!)
        const rowBytes = w * 8;
        const raw = new Uint8Array((1 + rowBytes) * h);
        for (let y = 0; y < h; y++) {
            const dstRow = y * (1 + rowBytes);
            raw[dstRow] = 1; // Sub filter
            const srcOff = y * w * 4;
            let p0 = 0, p1 = 0, p2 = 0, p3 = 0, p4 = 0, p5 = 0, p6 = 0, p7 = 0;
            for (let x = 0; x < w; x++) {
                const si = srcOff + x * 4;
                const r = u16[si], g = u16[si + 1], b = u16[si + 2], a = u16[si + 3];
                const b0 = r >>> 8, b1 = r & 0xff, b2 = g >>> 8, b3 = g & 0xff;
                const b4 = b >>> 8, b5 = b & 0xff, b6 = a >>> 8, b7 = a & 0xff;
                const di = dstRow + 1 + x * 8;
                raw[di + 0] = (b0 - p0) & 0xff; raw[di + 1] = (b1 - p1) & 0xff;
                raw[di + 2] = (b2 - p2) & 0xff; raw[di + 3] = (b3 - p3) & 0xff;
                raw[di + 4] = (b4 - p4) & 0xff; raw[di + 5] = (b5 - p5) & 0xff;
                raw[di + 6] = (b6 - p6) & 0xff; raw[di + 7] = (b7 - p7) & 0xff;
                p0 = b0; p1 = b1; p2 = b2; p3 = b3; p4 = b4; p5 = b5; p6 = b6; p7 = b7;
            }
        }

        const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
        const ihdr = new Uint8Array(13);
        const dv = new DataView(ihdr.buffer);
        dv.setUint32(0, w, false);
        dv.setUint32(4, h, false);
        ihdr[8] = 16; // 16-bit per channel!
        ihdr[9] = 6;  // RGBA
        ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

        // Embedded sRGB (Perceptual = 0) + gAMA (45455 = 1/2.2) color profile chunks
        const srgb = new Uint8Array([0]);
        const gama = new Uint8Array(4);
        new DataView(gama.buffer).setUint32(0, 45455, false);

        const idatData = await deflateZlib(raw);
        const parts = [
            sig,
            makeChunk('IHDR', ihdr),
            makeChunk('sRGB', srgb),
            makeChunk('gAMA', gama),
            makeChunk('IDAT', idatData),
            makeChunk('IEND', new Uint8Array(0)),
        ];
        return new Blob(parts, { type: 'image/png' });
    }

    return { encode };
})();
