/* A small MP4 writer for H.264 chunks from WebCodecs, with an optional audio
   track copied unchanged from the source clip (AAC). moov comes before mdat so
   the file plays while it downloads. Colour is tagged BT.709 so players do not
   guess. */
window.TorusMP4 = (() => {
    function frameTiming(fps) {
        const near = (a, b) => Math.abs(a - b) < 0.01;
        if (near(fps, 23.976)) return { timescale: 24000, delta: 1001 };
        if (near(fps, 29.97)) return { timescale: 30000, delta: 1001 };
        if (near(fps, 59.94)) return { timescale: 60000, delta: 1001 };
        const whole = Math.max(1, Math.round(fps));
        return { timescale: whole * 1000, delta: 1000 };
    }
    function create({ width, height, fps }) {
        const { timescale, delta } = frameTiming(fps);
        const samples = [], data = [];
        let description = null, bytes = 0, audio = null;
        // audio: { entry: Uint8Array (source sample entry), channels, sampleRate, timescale, samples: [{ data, dur }] }
        function setAudio(a) {
            if (!a?.samples?.length) { audio = null; return; }
            let entry = a.entry;
            const type = String.fromCharCode(...entry.subarray(4, 8));
            if (type !== 'mp4a') { audio = null; return false; }
            // Rebuild a plain (version 0) AAC entry around the source's esds, which also covers QuickTime v1/v2 entries.
            const at = indexOf(entry, str('esds'));
            if (at < 4) { audio = null; return false; }
            const esdsLen = new DataView(entry.buffer, entry.byteOffset + at - 4, 4).getUint32(0);
            const esds = entry.subarray(at - 4, at - 4 + esdsLen);
            entry = box('mp4a', zeros(6), u16(1), zeros(8), u16(a.channels || 2), u16(16), u16(0), u16(0), u32(((a.sampleRate || a.timescale) << 16) >>> 0), esds);
            audio = { entry, timescale: a.timescale, samples: a.samples, bytes: a.samples.reduce((t, x) => t + x.data.length, 0) };
            return true;
        }
        function add(chunk, meta) {
            if (meta?.decoderConfig?.description && !description)
                description = new Uint8Array(meta.decoderConfig.description instanceof ArrayBuffer
                    ? meta.decoderConfig.description : meta.decoderConfig.description.buffer.slice(
                        meta.decoderConfig.description.byteOffset,
                        meta.decoderConfig.description.byteOffset + meta.decoderConfig.description.byteLength));
            const buffer = new Uint8Array(chunk.byteLength);
            chunk.copyTo(buffer);
            data.push(buffer);
            samples.push({ size: buffer.length, key: chunk.type === 'key' });
            bytes += buffer.length;
        }
        function finish() {
            if (!description) throw Error('The encoder did not describe the stream.');
            if (!samples.length) throw Error('No frames were encoded.');
            const ftyp = box('ftyp', str('isom'), u32(512), str('isom'), str('iso2'), str('avc1'), str('mp41'));
            const build = (offset) => moov(offset);
            const probe = build(0);
            const offset = ftyp.length + probe.length + 8;
            const moovBox = build(offset);
            const total = bytes + (audio ? audio.bytes : 0);
            const mdatHead = new Uint8Array(8);
            new DataView(mdatHead.buffer).setUint32(0, total + 8);
            mdatHead.set(str('mdat'), 4);
            return new Blob([ftyp, moovBox, mdatHead, ...data, ...(audio ? audio.samples.map(x => x.data) : [])], { type: 'video/mp4' });
        }
        function moov(chunkOffset) {
            const n = samples.length, duration = n * delta;
            const aDur = audio ? audio.samples.reduce((t, x) => t + x.dur, 0) : 0, aMovie = audio ? Math.round(aDur * timescale / audio.timescale) : 0;
            const matrix = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000].map(u32);
            const mvhd = full('mvhd', 0, 0, u32(0), u32(0), u32(timescale), u32(Math.max(duration, aMovie)), u32(0x00010000), u16(0x0100),
                zeros(10), ...matrix, zeros(24), u32(audio ? 3 : 2));
            const tkhd = full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(duration), zeros(8), u16(0), u16(0), u16(0), u16(0),
                ...matrix, u32(width * 65536), u32(height * 65536));
            const mdhd = full('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u16(0x55c4), u16(0));
            const hdlr = full('hdlr', 0, 0, u32(0), str('vide'), zeros(12), str('VideoHandler\0'));
            const vmhd = full('vmhd', 0, 1, zeros(8));
            const dinf = box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1)));
            const colr = box('colr', str('nclx'), u16(1), u16(1), u16(1), new Uint8Array([0]));
            const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x00480000), u32(0x00480000),
                u32(0), u16(1), zeros(32), u16(0x0018), u16(0xffff), box('avcC', description), colr);
            const stsd = full('stsd', 0, 0, u32(1), avc1);
            const stts = full('stts', 0, 0, u32(1), u32(n), u32(delta));
            const keys = samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean);
            const stss = full('stss', 0, 0, u32(keys.length), ...keys.map(u32));
            const stsc = full('stsc', 0, 0, u32(1), u32(1), u32(n), u32(1));
            const stsz = full('stsz', 0, 0, u32(0), u32(n), ...samples.map((s) => u32(s.size)));
            const stco = full('stco', 0, 0, u32(1), u32(chunkOffset));
            const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
            const minf = box('minf', vmhd, dinf, stbl);
            const mdia = box('mdia', mdhd, hdlr, minf);
            const tracks = [box('trak', tkhd, mdia)];
            if (audio) {
                const m = audio.samples.length, runs = [];
                for (const x of audio.samples) { const last = runs[runs.length - 1]; if (last && last[1] === x.dur) last[0]++; else runs.push([1, x.dur]); }
                const aTkhd = full('tkhd', 0, 3, u32(0), u32(0), u32(2), u32(0), u32(aMovie), zeros(8), u16(0), u16(1), u16(0x0100), u16(0), ...matrix, u32(0), u32(0));
                const aMdhd = full('mdhd', 0, 0, u32(0), u32(0), u32(audio.timescale), u32(aDur), u16(0x55c4), u16(0));
                const aHdlr = full('hdlr', 0, 0, u32(0), str('soun'), zeros(12), str('SoundHandler\0'));
                const aStbl = box('stbl', full('stsd', 0, 0, u32(1), audio.entry), full('stts', 0, 0, u32(runs.length), ...runs.flatMap(([c, d]) => [u32(c), u32(d)])),
                    full('stsc', 0, 0, u32(1), u32(1), u32(m), u32(1)), full('stsz', 0, 0, u32(0), u32(m), ...audio.samples.map(x => u32(x.data.length))),
                    full('stco', 0, 0, u32(1), u32(chunkOffset + bytes)));
                tracks.push(box('trak', aTkhd, box('mdia', aMdhd, aHdlr, box('minf', full('smhd', 0, 0, zeros(4)), dinf, aStbl))));
            }
            return box('moov', mvhd, ...tracks);
        }
        return { add, setAudio, finish, get count() { return samples.length; } };
    }
    function indexOf(hay, needle) {
        outer: for (let i = 0; i + needle.length <= hay.length; i++) { for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer; return i; }
        return -1;
    }
    function concat(parts) {
        const size = parts.reduce((t, p) => t + p.length, 0), out = new Uint8Array(size);
        let at = 0;
        for (const p of parts) { out.set(p, at); at += p.length; }
        return out;
    }
    function box(type, ...parts) {
        const body = concat(parts), out = new Uint8Array(body.length + 8);
        new DataView(out.buffer).setUint32(0, out.length);
        out.set(str(type), 4);
        out.set(body, 8);
        return out;
    }
    const full = (type, version, flags, ...parts) => box(type, new Uint8Array([version, flags >> 16 & 255, flags >> 8 & 255, flags & 255]), ...parts);
    const str = (s) => new TextEncoder().encode(s);
    const zeros = (n) => new Uint8Array(n);
    function u32(v) { const a = new Uint8Array(4); new DataView(a.buffer).setUint32(0, v >>> 0); return a; }
    function u16(v) { const a = new Uint8Array(2); new DataView(a.buffer).setUint16(0, v & 0xffff); return a; }
    return { create, frameTiming };
})();
