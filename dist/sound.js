/* Sound for Morphogenesis: reads a soundtrack (or the clip's own sound) and turns it into per-frame drives.
   Features per video frame, each 0–1: loudness (RMS, fast attack, 150 ms release), bass (20–150 Hz), treble
   (2–10 kHz) and beats (onsets by spectral flux with an adaptive median threshold, as in Bello et al. 2005,
   each onset decaying over about 120 ms). Levels are normalised to the track's own 10th–99th percentiles,
   so quiet and loud tracks both use the full range.
   Also plays the sound in sync with the preview, and encodes AAC for export (WebCodecs AudioEncoder). */
window.TorusSound = (() => {
    'use strict';
    let ctx = null;
    const audioCtx = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());

    async function decode(arrayBuffer) {
        return await audioCtx().decodeAudioData(arrayBuffer.slice(0));
    }
    // In-place radix-2 FFT on (re, im).
    function fft(re, im) {
        const n = re.length;
        for (let i = 1, j = 0; i < n; i++) {
            let bit = n >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
        }
        for (let len = 2; len <= n; len <<= 1) {
            const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
            for (let i = 0; i < n; i += len) {
                let cr = 1, ci = 0;
                for (let k = 0; k < len / 2; k++) {
                    const p = i + k, q = p + len / 2, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
                    re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
                    const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
                }
            }
        }
    }
    const pct = (arr, p) => { const s = Float32Array.from(arr).sort(); return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))]; };
    function normalise(arr) {
        const lo = pct(arr, 0.1), hi = pct(arr, 0.99), span = Math.max(1e-9, hi - lo);
        for (let i = 0; i < arr.length; i++) arr[i] = Math.max(0, Math.min(1, (arr[i] - lo) / span));
        return arr;
    }
    /* analyse(buffer, fps) → { n, fps, duration, level, bass, treble, beat, beats } with one value per video frame. */
    function analyse(buffer, fps) {
        const sr = buffer.sampleRate, len = buffer.length, ch = buffer.numberOfChannels;
        const mono = new Float32Array(len);
        for (let c = 0; c < ch; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < len; i++) mono[i] += d[i] / ch; }
        const N = 2048, n = Math.max(1, Math.ceil(buffer.duration * fps));
        const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
        const bin = f => Math.max(1, Math.min(N / 2 - 1, Math.round(f * N / sr)));
        const b0 = bin(20), b1 = bin(150), t0 = bin(2000), t1 = bin(10000);
        const level = new Float32Array(n), bass = new Float32Array(n), treble = new Float32Array(n), flux = new Float32Array(n);
        // Onset bands: 32 log-spaced bands, 30 Hz–16 kHz; flux on band log-energies is far less noisy than per bin.
        const NB = 32, edges = Array.from({ length: NB + 1 }, (_, i) => bin(30 * Math.pow(16000 / 30, i / NB)));
        const re = new Float32Array(N), im = new Float32Array(N), mag = new Float32Array(N / 2); let prev = new Float32Array(NB), cur = new Float32Array(NB);
        for (let f = 0; f < n; f++) {
            const c = Math.round(f * sr / fps);
            let rms = 0;
            for (let i = 0; i < N; i++) { const s = mono[c - N / 2 + i] || 0; re[i] = s * win[i]; im[i] = 0; rms += s * s; }
            fft(re, im);
            let lb = 0, lt = 0, fl = 0;
            for (let k = 1; k < N / 2; k++) {
                const m = Math.hypot(re[k], im[k]); mag[k] = m * m;
                if (k >= b0 && k <= b1) lb += m * m;
                if (k >= t0 && k <= t1) lt += m * m;
            }
            for (let b = 0; b < NB; b++) {
                let e = 0; for (let k = edges[b]; k < Math.max(edges[b] + 1, edges[b + 1]); k++) e += mag[k];
                cur[b] = Math.log1p(1000 * e / Math.max(1, edges[b + 1] - edges[b]));
                const d = cur[b] - prev[b]; if (d > 0) fl += d;
            }
            [prev, cur] = [cur, prev];
            level[f] = 10 * Math.log10(rms / N + 1e-10); bass[f] = 10 * Math.log10(lb + 1e-10); treble[f] = 10 * Math.log10(lt + 1e-10); flux[f] = fl;
        }
        // The first frame is measured against silence: keep a sound that starts on a hit, but never let it outweigh the rest.
        if (n > 1) { let m = 0; for (let i = 1; i < n; i++) m = Math.max(m, flux[i]); flux[0] = Math.min(flux[0], m); }
        normalise(level); normalise(bass); normalise(treble);
        // Fast attack, ~150 ms release, so drives breathe instead of flickering.
        const rel = Math.exp(-1 / (0.15 * fps));
        for (const a of [level, bass, treble]) for (let i = 1; i < n; i++) a[i] = Math.max(a[i], a[i - 1] * rel);
        // Onsets: flux above an adaptive median threshold, local maxima only.
        const beat = new Float32Array(n), beats = [], half = Math.max(2, Math.round(0.35 * fps));
        const fmax = pct(flux, 0.995) || 1;
        for (let i = 0; i < n - 1; i++) {
            const lo = Math.max(0, i - half), hi = Math.min(n, i + half + 1), med = pct(flux.subarray(lo, hi), 0.5);
            const th = med * 1.5 + 0.05 * fmax;
            if (flux[i] > th && (i === 0 || flux[i] >= flux[i - 1]) && flux[i] > flux[i + 1] && (!beats.length || i - beats[beats.length - 1] > 0.1 * fps)) beats.push(i);
        }
        const decay = Math.exp(-1 / (0.12 * fps));
        let bi = 0, env = 0;
        for (let i = 0; i < n; i++) {
            env *= decay;
            if (beats[bi] === i) { env = Math.max(env, Math.min(1, 0.45 + 0.55 * flux[i] / fmax)); bi++; }
            beat[i] = env;
        }
        return { n, fps, duration: buffer.duration, level, bass, treble, beat, beats, flux };
    }
    // ---------- playback in step with the preview ----------
    let src = null;
    function play(buffer, at) {
        stop();
        const ac = audioCtx(); ac.resume?.();
        if (at >= buffer.duration) return;
        src = ac.createBufferSource(); src.buffer = buffer; src.connect(ac.destination);
        // A negative position means the sound starts later in the clip.
        if (at < 0) src.start(ac.currentTime - at, 0); else src.start(0, at);
    }
    function stop() { try { src?.stop(); } catch {} src = null; }
    // ---------- AAC for export ----------
    // A minimal esds box around an AudioSpecificConfig, in an mp4a entry (mp4.js reads the esds from it).
    function aacEntry(asc, channels, sampleRate) {
        const desc = (tag, body) => { const out = [tag]; let l = body.length; const lens = []; do { lens.unshift(l & 0x7f); l >>= 7; } while (l); lens.forEach((b, i) => out.push(i < lens.length - 1 ? b | 0x80 : b)); return out.concat(body); };
        const dsi = desc(0x05, [...asc]), dcd = desc(0x04, [0x40, 0x15, 0, 0, 0, 0, 0x01, 0xf4, 0, 0, 0x01, 0xf4, 0, ...dsi]), sl = desc(0x06, [0x02]);
        const es = desc(0x03, [0, 0, 0, ...dcd, ...sl]);
        const be32 = v => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
        const esds = [...be32(12 + es.length), 0x65, 0x73, 0x64, 0x73, 0, 0, 0, 0, ...es];
        const head = [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, channels, 0, 16, 0, 0, 0, 0, ...be32((sampleRate << 16) >>> 0)];
        const body = [...head, ...esds];
        return new Uint8Array([...be32(8 + body.length), 0x6d, 0x70, 0x34, 0x61, ...body]);
    }
    /* encodeAAC(buffer, t0, t1) → { entry, channels, sampleRate, timescale, samples: [{ data, dur }] } or null. */
    async function encodeAAC(buffer, t0, t1) {
        if (typeof AudioEncoder === 'undefined') return null;
        const sampleRate = buffer.sampleRate, channels = Math.min(2, buffer.numberOfChannels);
        const config = { codec: 'mp4a.40.2', sampleRate, numberOfChannels: channels, bitrate: 192000 };
        if (!(await AudioEncoder.isConfigSupported(config).catch(() => ({ supported: false }))).supported) return null;
        const chunks = []; let asc = null, failed = null;
        const enc = new AudioEncoder({ output: (c, meta) => { const d = new Uint8Array(c.byteLength); c.copyTo(d); chunks.push(d); if (meta?.decoderConfig?.description && !asc) asc = new Uint8Array(meta.decoderConfig.description); }, error: e => { failed = e; } });
        enc.configure(config);
        const s0 = Math.max(0, Math.round(t0 * sampleRate)), s1 = Math.min(buffer.length, Math.round(t1 * sampleRate)), block = 4096;
        for (let s = s0; s < s1; s += block) {
            const m = Math.min(block, s1 - s), planar = new Float32Array(m * channels);
            for (let c = 0; c < channels; c++) planar.set(buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)).subarray(s, s + m), c * m);
            const ad = new AudioData({ format: 'f32-planar', sampleRate, numberOfFrames: m, numberOfChannels: channels, timestamp: Math.round((s - s0) * 1e6 / sampleRate), data: planar });
            enc.encode(ad); ad.close();
        }
        await enc.flush(); enc.close();
        if (failed || !asc || !chunks.length) return null;
        return { entry: aacEntry(asc, channels, sampleRate), channels, sampleRate, timescale: sampleRate, samples: chunks.map(data => ({ data, dur: 1024 })) };
    }
    return { decode, analyse, play, stop, encodeAAC };
})();
