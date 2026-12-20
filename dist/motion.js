/* Morphogenesis: post-production for finished Torus renders.
   The effects run on the GPU in linear light (motion-gl.js) and know about
   time: echoes ride the measured motion, parts of the frame can lag behind,
   grain is rebuilt each frame. A Texture Lab look can sit underneath as a
   base layer, held to the moving surfaces by the stabiliser (motion-flow.js). */
(() => {
    'use strict';
    const $ = id => document.getElementById(id), T = window.Texture, M = window.TorusMotion, M_ = window.TorusMotion, GL = window.TorusMotionGL;

    // ---------- effect definitions (interface units) ----------
    const { DRIVES, GROUPS, pct, CHOICE_LABELS, EFFECTS, defaults, STARTS, FX_PRESETS, LAYERED, BLENDS, BLEND_NAMES } = window.TorusFX;
    // ---------- keyframes ----------
    // v.keys[param] = [[frame, value], ...] sorted by frame. Smooth (ease in-out) between keys, held outside them.
    // Each key may carry its temporal interpolation, as in Premiere: 'linear', 'smooth' (auto Bezier, the default),
    // 'easein' (slow arriving), 'easeout' (slow leaving) or 'hold' (no change until the next key).
    // A segment eases out of its left key and into its right key according to their types.
    const easesOut = m => m === undefined || m === 'smooth' || m === 'easeout';
    const easesIn = m => m === undefined || m === 'smooth' || m === 'easein';
    function keyedValue(v, key, frame) {
        const k = v.keys?.[key];
        if (!k?.length) return v[key];
        if (frame <= k[0][0]) return k[0][1];
        if (frame >= k[k.length - 1][0]) return k[k.length - 1][1];
        for (let i = 1; i < k.length; i++) if (frame <= k[i][0]) {
            const [f0, a, m0] = k[i - 1], [f1, b, m1] = k[i], t = (frame - f0) / (f1 - f0);
            if (m0 === 'hold') return frame >= f1 ? b : a;
            const o = easesOut(m0), n = easesIn(m1);
            const s = o && n ? t * t * (3 - 2 * t) : o ? t * t : n ? 1 - (1 - t) * (1 - t) : t;
            return a + (b - a) * s;
        }
        return v[key];
    }
    function resolveFx(fx, frame) {
        const srcFx = (state.shots && state.shots.length > 1 && window.TorusShotsAE)
            ? window.TorusShotsAE.resolveShotFx(window.TorusMotionLab, fx, frame) : fx;
        const out = {};
        for (const [id, v] of Object.entries(srcFx)) {
            out[id] = { ...v };
            for (const key of Object.keys(v.keys || {})) out[id][key] = keyedValue(v, key, frame);
        }
        return out;
    }
    function setKey(v, key, frame, value) {
        const k = (v.keys ||= {})[key] ||= [];
        const at = k.findIndex(e => e[0] === frame);
        if (at >= 0) k[at][1] = value; else { k.push([frame, value]); k.sort((a, b) => a[0] - b[0]); }
    }
    function removeKey(v, key, frame) {
        const k = v.keys?.[key];
        if (!k) return;
        const at = k.findIndex(e => e[0] === frame);
        if (at >= 0) k.splice(at, 1);
        if (!k.length) { v[key] = keyedValue({ [key]: v[key] }, key, frame); delete v.keys[key]; }
    }
    const engineFx = (fx, t) => window.TorusFX.engineFx(fx, t, { luts: state.luts, depth: hasDepth() ? depthRange() : null });
    const needsFlow = (fx, look) => look || fx.echo.on || fx.meltdown?.on || (fx.dither?.on && fx.dither.stick !== 'off') || EFFECTS.some(e => fx[e.id].on && ['motion', 'still'].includes(fx[e.id].drive));
    const temporal = fx => fx.echo.on || fx.time.on || fx.emanate.on || fx.meltdown?.on || (fx.crt?.on && fx.crt.persist > 0);

    // ---------- Texture Lab look (optional base layer) ----------
    const presets = {
        dither: { name: 'Cyber-dither', defaults: { intensity: 72, scale: 38, depth: 68, focus: 52, style: 'woven' } },
        sacred: { name: 'Cyber-sacred', defaults: { intensity: 79, scale: 47, depth: 62, focus: 65, style: 'film' } },
        organic: { name: 'Physarum / organic', defaults: { intensity: 88, scale: 57, depth: 67, focus: 66, age: 64, relief: 63, finish: 'nacre', variant: 0, origin: null } }
    };
    Object.assign(presets, Treatments.presets);
    const SIM = new Set(['organic', 'colony']);
    const growth = createGrowthRenderer();
    const compositor = createStackRenderer((layer, w, h) => growth(layer.analysis, layer.settings, w, h, true, layer.model), l => l.env);
    function makeLayer(mode, saved = {}) {
        const anatomy = saved.anatomy;
        return { id: saved.id || crypto.randomUUID(), name: saved.name || presets[mode]?.name || mode, mode, visible: saved.visible !== false,
            settings: { ...presets[mode].defaults, ...saved.settings }, region: Treatments.readRegion(saved.region),
            asset: typeof saved.asset === 'string' ? saved.asset : null,
            model: mode === 'organic' ? { routes: anatomy?.routes || [], edits: anatomy?.edits || [], active: anatomy?.active || null } : null };
    }

    const state = { clip: null, look: null, lookRecipe: null, assets: new Map(), index: 0, split: 0.5, busy: false, cancel: false, fx: defaults(), open: new Set(['glow']), inPoint: null, outPoint: null, selectedFx: null, luts: new Map(), layers: [], target: null, layerSeq: 0, layerEngines: new Map(),
        preview: null, playing: false, msPerPixel: 0, passes: null, motion: { hold: 85, light: 70, keyEvery: 24, tolerance: 15, consist: 50, estimator: 'neuflow' }, engine: null };

    // ---------- helpers ----------
    let noticeTimer;
    function report(msg) { $('notice').textContent = msg; $('notice').hidden = false; clearTimeout(noticeTimer); noticeTimer = setTimeout(() => $('notice').hidden = true, 7000); }
    const status = t => { $('status').textContent = t; };
    const wait = () => new Promise(r => setTimeout(r, 0));
    const even = v => Math.max(2, 2 * Math.round(v / 2));
    const decodeBlob = blob => new Promise((ok, fail) => {
        const url = URL.createObjectURL(blob), img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); ok(img); };
        img.onerror = () => { URL.revokeObjectURL(url); fail(Error('Could not decode ' + (blob.name || 'image'))); };
        img.src = url;
    });
    const toBlob = (c, type = 'image/png') => new Promise((ok, fail) => c.toBlob(b => b ? ok(b) : fail(Error('Encoding failed')), type));
    function download(blob, name) {
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 120000);
    }
    const duration = s => s < 90 ? Math.ceil(s) + ' s' : Math.ceil(s / 60) + ' min';
    // Premiere-style timecode, HH:MM:SS:FF at the nominal (rounded) frame rate.
    const timecode = (i, fps) => {
        const nf = Math.max(1, Math.round(fps)), f = Math.max(0, Math.round(i)), sec = Math.floor(f / nf), two = n => String(n).padStart(2, '0');
        return two(Math.floor(sec / 3600)) + ':' + two(Math.floor(sec / 60) % 60) + ':' + two(sec % 60) + ':' + two(f % nf);
    };

    // ---------- sources ----------
    // Each frame is a fresh canvas: look treatments cache on the plate's identity.
    function frameCanvas(img, w, h) {
        const c = T.canvas(w, h);
        T.context(c).drawImage(img, 0, 0, w, h);
        c.naturalWidth = w; c.naturalHeight = h;
        return c;
    }
    const RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];
    function snapRate(fps) {
        let best = RATES[0];
        for (const r of RATES) if (Math.abs(r - fps) < Math.abs(best - fps)) best = r;
        return Math.abs(best - fps) / fps < 0.03 ? best : Math.round(fps * 1000) / 1000;
    }
    // Clips are read frame-accurately with WebCodecs; the browser's own player is the fallback.
    async function videoSource(file) {
        try {
            const clip = await TorusDemux.open(file);
            clip.file = file;
            console.info('Morphogenesis: reading', file.name, 'with WebCodecs', clip.codec, clip.fps + ' fps', clip.count + ' frames');
            return clip;
        } catch (e) {
            if (e && e.fallback === false) throw e;
            console.warn('Morphogenesis: WebCodecs reader unavailable for this clip, using the browser player.', e);
            const clip = await playerSource(file, e); clip.file = file; return clip;
        }
    }
    async function playerSource(file, why) {
        const video = document.createElement('video');
        video.muted = true; video.playsInline = true; video.preload = 'auto';
        const url = URL.createObjectURL(file);
        video.src = url;
        await new Promise((ok, fail) => {
            video.onloadeddata = ok;
            video.onerror = () => fail(Error(why?.message && !/WebCodecs/.test(why.message) ? why.message : 'This clip cannot be decoded here. Try an H.264 or HEVC MP4, or a folder of PNG frames.'));
        });
        let fps = 24;
        if ('requestVideoFrameCallback' in video) {
            fps = await new Promise(resolve => {
                const times = [];
                const done = () => { video.pause(); const d = times.slice(1).map((t, i) => t - times[i]).filter(x => x > 0).sort((a, b) => a - b); resolve(d.length ? snapRate(1 / d[d.length >> 1]) : 24); };
                const timer = setTimeout(done, 2500);
                const tick = (now, meta) => { times.push(meta.mediaTime); if (times.length >= 14) { clearTimeout(timer); done(); } else video.requestVideoFrameCallback(tick); };
                video.requestVideoFrameCallback(tick);
                video.play().catch(() => { clearTimeout(timer); resolve(24); });
            });
        }
        video.pause();
        const W0 = video.videoWidth, H0 = video.videoHeight;
        return { kind: 'video', name: file.name, W0, H0, fps,
            get count() { return Math.max(1, Math.round(video.duration * this.fps)); },
            async frame(i, w = W0, h = H0) {
                const t = Math.min(video.duration - 0.0005, (i + 0.5) / this.fps);
                if (Math.abs(video.currentTime - t) > 1e-4 || video.seeking) await new Promise(ok => { video.addEventListener('seeked', ok, { once: true }); video.currentTime = t; });
                if ('requestVideoFrameCallback' in video) await new Promise(ok => { const timer = setTimeout(ok, 150); video.requestVideoFrameCallback(() => { clearTimeout(timer); ok(); }); });
                return frameCanvas(video, w, h);
            },
            close() { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); } };
    }
    async function framesSource(files) {
        const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
        const list = [...files].filter(f => /\.(png|jpe?g|webp)$/i.test(f.name)).sort((a, b) => order.compare(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name));
        if (!list.length) throw Error('No PNG, JPEG or WebP frames were found in that selection.');
        const first = await createImageBitmap(list[0]);
        const W0 = first.width, H0 = first.height;
        first.close();
        const folder = (list[0].webkitRelativePath || '').split('/')[0];
        return { kind: 'frames', name: folder || list[0].name.replace(/[._-]?\d+\.[^.]+$/, '') || 'frames', W0, H0, fps: Number($('fps').value) || 24, count: list.length,
            async frame(i, w = W0, h = H0) {
                const bmp = await createImageBitmap(list[Math.max(0, Math.min(list.length - 1, i))]);
                const c = frameCanvas(bmp, w, h);
                bmp.close();
                return c;
            },
            close() {} };
    }
    // A single image: held for a few seconds so animated effects (sweeps, signals, currents) have time to move.
    // Export one frame as a full-size PNG with Range: This frame, or the whole hold as a clip.
    async function stillSource(file, seconds = 5) {
        const bmp = await createImageBitmap(file);
        const W0 = bmp.width, H0 = bmp.height, fps = Number($('fps').value) || 24;
        return { kind: 'still', name: file.name.replace(/\.[^.]+$/, ''), W0, H0, fps, count: Math.max(2, Math.round(seconds * fps)),
            async frame(i, w = W0, h = H0) { return frameCanvas(bmp, w, h); },
            close() { bmp.close(); } };
    }
    function openImages(files) {
        const images = [...files].filter(f => /\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(f.name) || f.type.startsWith('image/'));
        if (!images.length) { report('Choose a PNG, JPEG or WebP image.'); return; }
        if (images.length === 1) openSource(() => stillSource(images[0]), 'image');
        else openSource(() => framesSource(images), 'frames');
    }
    function sizeFor(choice) {
        const { W0, H0 } = state.clip, long = Math.max(W0, H0);
        const k = (choice === 'full' ? long : Math.min(long, Number(choice))) / long;
        return [even(W0 * k), even(H0 * k)];
    }
    async function openSource(make, label) {
        if (state.busy) return;
        stopPlayback();
        try {
            status('Reading ' + label + '…');
            const clip = await make();
            state.clip?.close();
            state.clip = clip;
            clearPreview();
            state.index = 0;
            $('fps').value = clip.fps;
            $('scrub').max = clip.count - 1; $('scrub').value = 0; $('scrub').disabled = false;
            state.inPoint = state.outPoint = null;
            if (state.depthAI && state.depthAI.clip !== clip.name) { state.depthAI = null; if ($('depth-info')) $('depth-info').textContent = 'No depth yet.'; }
            if (state.subject && state.subject.clip !== clip.name) clearSubject(true);
            state.subjectPick = null; drawSubjectDots();
            undo.stack = []; undo.at = -1; queueMicrotask(commitUndo);   // a new clip starts a new history
            if (state.sound?.fromClip) state.sound = null;
            else if (state.sound) state.sound.a = TorusSound.analyse(state.sound.buffer, clip.fps);
            syncSound(); requestAnimationFrame(drawSoundLane);
            for (const L of state.layers) { dropLayerEngine(L.id); L.end = Math.min(L.end, clip.count - 1); L.start = Math.min(L.start, Math.max(0, L.end - 1)); }
            for (const id of ['clip-name', 'seq-name', 'clip-bar-name']) $(id).textContent = clip.name;
            $('ec-src').textContent = 'Source · ' + clip.name;
            $('pp-title').textContent = clip.name + ' · ' + clip.W0 + ' × ' + clip.H0 + ' · ' + (+clip.fps.toFixed(3)) + ' fps';
            $('clip-size').textContent = timecode(clip.count, clip.fps);
            $('clip-bar').hidden = false;
            $('empty-film').hidden = true;
            drawBin(true);
            drawKeyMarks();
            syncButtons();
            await showFrame(0);
        } catch (e) {
            console.error(e);
            report(e.message || 'Could not open that ' + label + '.');
            status(state.clip ? 'Ready' : 'Open a clip or frames to start');
        }
    }

    // ---------- looks ----------
    async function useRecipe(recipe, assetList, label) {
        const assets = new Map();
        for (const a of assetList || []) { try { assets.set(a.id, { id: a.id, name: a.name, type: a.type, blob: a.blob, image: await decodeBlob(a.blob) }); } catch {} }
        const layers = recipe.layers
            ? recipe.layers.filter(l => presets[l.mode]).map(l => makeLayer(l.mode, { ...l, settings: TorusStudy.readSettings({ [l.mode]: l.settings }, presets)[l.mode] }))
            : [makeLayer(recipe.mode, { settings: TorusStudy.readSettings(recipe.settings, presets)[recipe.mode], anatomy: recipe.anatomy })];
        state.look = { name: (recipe.name || label).replace(/\.[^.]+$/, ''), layers, followSubject: true };
        state.lookRecipe = { recipe, assets: assetList || [] };
        state.assets = assets;
        if (!state.loadingSetup) showTab('look');
        changed();
        drawLook();
        if ((recipe.layers || []).some(l => l.strokes?.length)) report('Painted growth guides belong to the still they were drawn on, so they are left out here. Fibres and routes are kept.');
    }
    async function loadLookFile(file) {
        try {
            let blob = file, name = file.name;
            if (/\.zip$/i.test(name)) { const inner = await TorusStudy.fromZip(file); blob = inner.blob; name = inner.name; }
            const bundle = await TorusStudy.unpack(blob);
            await useRecipe(bundle.recipe, bundle.assets, name.replace(/\.[^.]+$/, ''));
        } catch (e) { console.error(e); report('Could not read this Torus study. Save it again from the Texture Lab and try once more.'); }
    }
    async function labLook(quiet) {
        try {
            const record = await TorusHandoff.get('look');
            if (!record) { if (!quiet) report('Nothing has been sent yet. In the Texture Lab, choose Send to Morphogenesis.'); return; }
            await useRecipe(record.value.recipe, record.value.assets, 'Texture Lab look');
            if (quiet) report('Look received from the Texture Lab.');
        } catch (e) { console.error(e); report('Could not read the look from the Texture Lab.'); }
    }
    function lookActive() { return !!state.look?.layers.some(l => l.visible && l.settings.intensity > 0); }
    function drawLook() {
        const box = $('look-layers');
        box.replaceChildren();
        $('look-name').textContent = state.look ? state.look.name : 'No look loaded';
        $('look-tag').hidden = !state.look; $('look-tag').textContent = state.look ? 'look: ' + state.look.name : '';
        drawBin();
        $('clear-look').hidden = !state.look;
        $('motion-controls').hidden = !state.look;
        if (state.look) {
            const row = document.createElement('label'); row.className = 'look-layer follow';
            row.innerHTML = '<input type="checkbox"> <span>Keep the subject alive: around the Torus field centre (or group A with Blender passes)</span>';
            const c = row.querySelector('input'); c.checked = state.look.followSubject !== false;
            c.title = 'Regions set to Subject use the organism you placed the Torus field (or Emanations) on';
            c.onchange = () => { state.look.followSubject = c.checked; changed(); };
            box.append(row);
        }
        for (const l of state.look?.layers || []) {
            const row = document.createElement('div');
            row.className = 'look-layer';
            row.innerHTML = '<input type="checkbox"><label></label><output></output><input type="range" min="0" max="100" step="1">';
            const [check, range] = row.querySelectorAll('input'), lab = row.querySelector('label'), out = row.querySelector('output');
            check.id = 'vis-' + l.id; check.checked = l.visible; lab.htmlFor = check.id; lab.textContent = l.name;
            range.value = l.settings.intensity; range.setAttribute('aria-label', l.name + ' strength');
            out.textContent = l.settings.intensity + '%';
            check.onchange = () => { l.visible = check.checked; changed(); };
            range.oninput = () => { l.settings.intensity = Number(range.value); out.textContent = range.value + '%'; };
            range.onchange = changed;
            if (SIM.has(l.mode)) { const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = 'Grows on the first frame, then rides the motion'; row.append(tag); }
            box.append(row);
        }
    }
    // Fill what a mask encloses: flood from the border through open cells; anything unreached is inside.
    function fillEnclosed(out, w, h) {
        const seen = new Uint8Array(w * h), stack = [];
        const push = p => { if (!seen[p] && out[p] < 0.4) { seen[p] = 1; stack.push(p); } };
        for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
        for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
        while (stack.length) {
            const p = stack.pop(), x = p % w, y = (p - x) / w;
            if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (y > 0) push(p - w); if (y < h - 1) push(p + w);
        }
        for (let p = 0; p < out.length; p++) if (!seen[p]) out[p] = Math.max(out[p], 1);
        return out;
    }
    // Group A's filled silhouette on a coarse grid, with its centre and radius (as fractions of width and height).
    // The main body is the largest filled blob, so stray strands far from it don't drag the centre.
    function groupShape(mask) {
        const gw = 192, gh = Math.max(8, Math.round(192 * mask.h / mask.w)), g = new Float32Array(gw * gh), sx = mask.w / gw, sy = mask.h / gh;
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
            let acc = 0, n = 0;
            for (let yy = Math.floor(y * sy); yy < Math.min(mask.h, Math.ceil((y + 1) * sy)); yy++) for (let xx = Math.floor(x * sx); xx < Math.min(mask.w, Math.ceil((x + 1) * sx)); xx++) { acc += mask.data[4 * (yy * mask.w + xx)]; n++; }
            g[y * gw + x] = n ? acc / n / 255 : 0;
        }
        fillEnclosed(g, gw, gh);
        // Largest connected solid blob.
        const lab = new Int32Array(gw * gh).fill(-1); let best = null;
        for (let p0 = 0; p0 < g.length; p0++) {
            if (lab[p0] >= 0 || g[p0] < 0.5) continue;
            const st = [p0], cells = []; lab[p0] = p0;
            while (st.length) { const p = st.pop(), x = p % gw, y = (p - x) / gw; cells.push(p);
                for (const q of [x > 0 ? p - 1 : -1, x < gw - 1 ? p + 1 : -1, y > 0 ? p - gw : -1, y < gh - 1 ? p + gw : -1]) if (q >= 0 && lab[q] < 0 && g[q] >= 0.5) { lab[q] = p0; st.push(q); } }
            if (!best || cells.length > best.length) best = cells;
        }
        if (!best || best.length < 6) return null;
        let mx = 0, my = 0; for (const p of best) { mx += p % gw; my += Math.floor(p / gw); }
        mx /= best.length; my /= best.length;
        const solid = new Uint8Array(gw * gh); for (const p of best) solid[p] = 1;
        return { gw, gh, solid, x: (mx + 0.5) / gw, y: (my + 0.5) / gh, r: Math.sqrt(best.length / Math.PI) / gh };
    }
    // When the Torus field (or emanations) is placed on the organism, steer the look's subject region with it:
    // inside the body and warm, living colour (not the green forest) count as subject.
    function guideSubject(a, frame, mask) {
        if (frame === undefined || !state.look?.followSubject) return;
        // Exact: group A from Cryptomatte, when Blender passes are loaded and something is in A.
        if (mask) {
            const out = new Float32Array(a.w * a.h), sx = mask.w / a.w, sy = mask.h / a.h;
            for (let y = 0, p = 0; y < a.h; y++) for (let x = 0; x < a.w; x++, p++) {
                // Average the mask over the analysis cell so thin structures still count.
                let acc = 0, n = 0;
                for (let yy = Math.floor(y * sy); yy < Math.min(mask.h, Math.ceil((y + 1) * sy)); yy++) for (let xx = Math.floor(x * sx); xx < Math.min(mask.w, Math.ceil((x + 1) * sx)); xx++) { acc += mask.data[4 * (yy * mask.w + xx)]; n++; }
                out[p] = n ? acc / n / 255 : 0;
            }
            // Fill what group A encloses (the inside of a glass bubble or a cell): Cryptomatte sees through
            // transparent objects, but the eye reads the interior as part of the organism. Thin strands don't seal.
            fillEnclosed(out, a.w, a.h);
            a.subject = out;
            return;
        }
        const r = resolveFx(state.fx, frame), g = r.field?.on ? r.field : r.emanate?.on ? r.emanate : null;
        if (!g) return;
        const cx = g.x / 100 * a.w, cy = g.y / 100 * a.h, rad = Math.max(2, (g.body ?? 40) / 100 * a.h * 0.5), px = a.rgba;
        const out = new Float32Array(a.w * a.h);
        for (let y = 0, p = 0; y < a.h; y++) for (let x = 0; x < a.w; x++, p++) {
            const d = Math.hypot(x - cx, y - cy) / rad, disc = 1 - Math.min(1, Math.max(0, (d - 0.6) / 0.55));
            const R = px[4 * p], G = px[4 * p + 1], B = px[4 * p + 2], L = (0.2126 * R + 0.7152 * G + 0.0722 * B) / 255;
            const warm = Math.min(1, Math.max(0, ((R - G) + 0.5 * (B - G)) / 70)), bright = Math.min(1, Math.max(0, (L - 0.62) / 0.2));
            out[p] = disc * Math.min(1, 0.25 + 0.75 * Math.max(warm, bright, a.subject[p] * 1.2));
        }
        a.subject = out;
    }
    // Group A stays exactly as rendered: Cryptomatte coverage puts the living things back over the look,
    // so thin fibres and spores survive at full resolution with anti-aliased edges.
    function keepGroupA(image, src, mask) {
        const W = image.width, H = image.height, s = T.context(src).getImageData(0, 0, W, H).data;
        const out = new ImageData(new Uint8ClampedArray(image.data), W, H), o = out.data, sx = mask.w / W, sy = mask.h / H;
        for (let y = 0; y < H; y++) {
            const my = Math.min(mask.h - 1, Math.floor((y + 0.5) * sy)) * mask.w;
            for (let x = 0; x < W; x++) {
                const m = mask.data[4 * (my + Math.min(mask.w - 1, Math.floor((x + 0.5) * sx)))] / 255;
                if (!m) continue;
                const p = 4 * (y * W + x);
                for (let c = 0; c < 3; c++) o[p + c] = o[p + c] + (s[p + c] - o[p + c]) * m;
            }
        }
        return out;
    }
    // ---------- sound ----------
    // state.sound = { buffer, name, fromClip, offset (s), a: analysis at the clip's fps }. Drives read soundAt(i).
    function soundAt(i) {
        const S = state.sound; if (!S?.a || !state.clip) return null;
        const k = Math.round((i / state.clip.fps + (S.offset || 0)) * S.a.fps);
        if (k < 0 || k >= S.a.n) return [0, 0, 0, 0];
        return [S.a.level[k], S.a.bass[k], S.a.treble[k], S.a.beat[k]];
    }
    async function loadSound(fileOrClip) {
        if (!state.clip) { report('Import a clip or image first.'); return; }
        const fromClip = !(fileOrClip instanceof File);
        const file = fromClip ? state.clip.file : fileOrClip;
        if (!file) { report('This clip has no sound file to read. Load a soundtrack instead.'); return; }
        $('sound-info').textContent = 'Reading the sound…'; status('Reading the sound…');
        try {
            const buffer = await TorusSound.decode(await file.arrayBuffer());
            const a = TorusSound.analyse(buffer, state.clip.fps);
            state.sound = { buffer, a, name: file.name, fromClip, offset: fromClip ? 0 : Math.max(0, Number($('sound-offset').value) || 0) };
            const m = Math.floor(buffer.duration / 60), sec = Math.round(buffer.duration % 60);
            $('sound-info').textContent = (fromClip ? 'The clip\u2019s sound' : file.name) + ' · ' + m + ':' + String(sec).padStart(2, '0') + ' · ' + a.beats.length + ' beats found. Set any effect\u2019s Driven by to Sound, Bass, Treble or Beats.';
            status('Sound ready. It plays with the preview, drives effects and is exported with the MP4.');
            drawSoundLane(); buildEffects(); changed();
        } catch (e) {
            console.error(e);
            syncSound();
            const why = fromClip ? 'This clip has no sound track the browser can read. Load a soundtrack instead.' : 'The browser could not read that file. Try a WAV, MP3, M4A or AAC file.';
            $('sound-info').textContent = why; status('No sound loaded'); report(why);
            return;
        }
        syncSound();
    }
    function syncSound() {
        const S = state.sound;
        $('clear-sound').hidden = !S; $('use-clip-sound').disabled = !state.clip?.file || state.busy; $('load-sound').disabled = !state.clip || state.busy;
        $('sound-offset-row').hidden = !S || S.fromClip;
        $('a1-head').hidden = $('a1-track').hidden = !S;
        if (!S) $('sound-info').textContent = 'No sound yet.';
    }
    // The A1 lane: loudness as a filled curve and beats as ticks, over the clip's length.
    function drawSoundLane() {
        const c = $('sound-lane'), S = state.sound;
        if (!S || !state.clip) return;
        const r = c.getBoundingClientRect(), dpr = devicePixelRatio || 1, w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        const g = c.getContext('2d'); g.clearRect(0, 0, w, h);
        const n = state.clip.count, pad = 6 * dpr, span = w - 2 * pad;
        g.fillStyle = 'rgba(90, 200, 160, .55)'; g.beginPath(); g.moveTo(pad, h);
        for (let x = 0; x <= span; x++) { const v = soundAt(Math.round(x / span * (n - 1)))?.[0] || 0; g.lineTo(pad + x, h - 2 - v * (h - 6)); }
        g.lineTo(pad + span, h); g.closePath(); g.fill();
        g.fillStyle = 'rgba(255, 255, 255, .7)';
        for (let i = 0; i < n; i++) { const b = soundAt(i)?.[3] || 0, p = i ? soundAt(i - 1)?.[3] || 0 : 0; if (b > 0.4 && b > p + 0.2) g.fillRect(pad + i / Math.max(1, n - 1) * span, 2, Math.max(1, dpr), h - 4); }
    }
    async function renderStack(src, layers, W, H, frame, mask) {
        const a = T.analyze(src);
        guideSubject(a, frame, mask);
        const entries = layers.map(l => {
            const analysis = l.mode === 'organic' ? { ...a, guide: null } : a;
            return { id: l.id, mode: l.mode, name: l.name, visible: l.visible, settings: { ...l.settings }, analysis, model: l.model, owner: l,
                region: l.region, asset: l.asset, env: { analysis, plate: src, assets: state.assets } };
        });
        const c = await compositor.render({ source: src, w: W, h: H, layers: entries, preview: false });
        const d = T.context(c).getImageData(0, 0, W, H);
        c.width = c.height = 1;
        return d;
    }


    // ---------- Blender passes (multilayer EXR) ----------
    const idFloat = hex => { const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, parseInt(hex, 16) >>> 0); return b.getFloat32(0); };
    async function loadPasses(fileList) {
        const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
        const files = [...fileList].filter(f => /\.exr$/i.test(f.name)).sort((a, b) => order.compare(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name));
        if (!files.length) { report('No EXR files were found in that folder.'); return; }
        try {
            status('Reading passes…');
            const first = TorusEXR.parse(await files[0].arrayBuffer());
            const names = first.headers.flatMap(h => h.channels.map(c => c.name));
            const has = re => names.some(n => re.test(n));
            const vector = has(/(^|\.)Vector\.X$/), depth = has(/(^|\.)(Depth\.Z|Z)$/), crypto = has(/CryptoObject\d\d\.r$/i);
            if (!vector && !depth && !crypto) throw Error('These EXRs have no Vector, Z or Cryptomatte Object passes. Turn them on under View Layer › Passes.');
            const manifestKey = Object.keys(first.attributes).find(k => /^cryptomatte\/.+\/manifest$/.test(k) && /CryptoObject/i.test(first.attributes[k.replace('manifest', 'name')] || 'CryptoObject'));
            const manifest = manifestKey ? JSON.parse(first.attributes[manifestKey]) : {};
            // Depth range from the first frame, fixed for the clip so depth drives do not breathe.
            let range = [0, 1];
            if (depth) {
                const z = Object.values(await first.channels(n => /(^|\.)(Depth\.Z|Z)$/.test(n)))[0], vals = [];
                for (let i = 0; i < z.length; i += 13) if (z[i] < 1e8 && Number.isFinite(z[i])) vals.push(z[i]);
                vals.sort((a, b) => a - b);
                if (vals.length) range = [vals[Math.floor(vals.length * 0.02)], vals[Math.floor(vals.length * 0.98)]];
            }
            const prev = state.passes;
            state.passes = { files, W: first.width, H: first.height, vector, depth, crypto, range, manifest,
                groups: prev?.groups || state.savedGroups || {}, cache: new Map(), compression: first.compression };
            drawPasses();
            buildEffects();
            showTab('passes'); drawBin();
            const mismatch = state.clip && state.clip.count !== files.length ? ' The clip has ' + state.clip.count + ' frames; passes are matched by order.' : '';
            if (mismatch) report(files.length + ' pass frames loaded.' + mismatch);
            changed();
        } catch (e) { console.error(e); report(e.message || 'Could not read these EXR files.'); status('Ready'); }
    }
    function drawPasses() {
        const P = state.passes, box = $('objects');
        box.replaceChildren();
        $('clear-passes').hidden = !P;
        $('passes-info').textContent = P ? P.files.length + ' frames · ' + P.W + ' × ' + P.H + ' · ' + [P.vector && 'exact motion', P.depth && 'depth', P.crypto && Object.keys(P.manifest).length + ' objects'].filter(Boolean).join(', ') + (P.crypto ? ' · ' + Object.values(P.groups).filter(l => l.includes('A')).length + ' in group A' : '') : 'No passes';
        if (!P?.crypto) return;
        const coll = new Intl.Collator(undefined, { numeric: true }).compare, inA = n => (P.groups[n] || []).includes('A') ? 0 : 1;
        for (const name of Object.keys(P.manifest).sort((a, b) => inA(a) - inA(b) || coll(a, b))) {
            const row = document.createElement('div'); row.className = 'object-row';
            const label = document.createElement('span'); label.textContent = name;
            const g = document.createElement('div'); g.className = 'groups'; g.setAttribute('role', 'group'); g.setAttribute('aria-label', 'Groups for ' + name);
            for (const G of GROUPS) {
                const b = document.createElement('button'); b.type = 'button'; b.textContent = G; b.title = 'Put ' + name + ' in group ' + G;
                const on = () => (P.groups[name] || []).includes(G);
                b.setAttribute('aria-pressed', String(on()));
                b.onclick = () => { const list = new Set(P.groups[name] || []); list.has(G) ? list.delete(G) : list.add(G); P.groups[name] = [...list]; b.setAttribute('aria-pressed', String(on())); row.classList.toggle('in-a', (P.groups[name] || []).includes('A')); P.cache.clear(); buildEffects(); changed(); };
                g.append(b);
            }
            row.classList.toggle('in-a', (P.groups[name] || []).includes('A'));
            label.title = name;
            row.append(label, g); box.append(row);
        }
    }
    const usedGroups = () => state.passes?.crypto ? GROUPS.filter(G => Object.values(state.passes.groups || {}).some(l => l.includes(G))) : (state.aeMatte || state.subject) ? ['A'] : [];
    // Group A exists when Blender's Cryptomatte puts objects in it, an AE Roto matte is loaded, or a subject was tracked.
    const hasGroupA = () => usedGroups().includes('A');
    const groupAName = (inside = true) => state.passes?.crypto ? (inside ? 'Group A' : 'All but group A') : state.aeMatte ? (inside ? 'AE Matte (Subject)' : 'All but AE Matte') : (inside ? 'Tracked subject' : 'All but the subject');
    // The tracked subject as a group-A mask (red channel), with its silhouette for the Torus field; a few frames cached.
    const subjectCache = new Map();
    function subjectFor(i) {
        const S = state.subject; if (!S || !window.TorusTrackAI) return null;
        const k = Math.max(0, Math.min(S.masks.length - 1, i));
        if (subjectCache.has(k)) return subjectCache.get(k);
        const q = S.masks[k]; if (!q) return null;
        const a = TorusTrackAI.alpha(q, S.w, S.h), data = new Uint8Array(S.w * S.h * 4);
        for (let p = 0; p < a.length; p++) data[4 * p] = a[p];
        const mask = { data, w: S.w, h: S.h }, out = { mask, shape: groupShape(mask) };
        if (subjectCache.size > 6) subjectCache.delete(subjectCache.keys().next().value);
        subjectCache.set(k, out);
        return out;
    }
    // Passes for clip frame i, resampled for the engine (depth, group masks) and the flow size (vectors).
    async function passesFor(i, fw, fh) {
        const P = state.passes;
        if (!P) {
            if (!state.depthAI && !state.subject && !state.aeMatte) return null;
            const out = {};
            if (state.depthAI) out.depth = depthAIFor(i);
            if (state.aeMatte) {
                const am = await state.aeMatte.frameMask(i, groupShape);
                if (am) Object.assign(out, am);
            } else {
                const sub = subjectFor(i); if (sub) Object.assign(out, sub);
            }
            return out;
        }
        const key = i + '|' + fw + 'x' + fh;
        if (P.cache.has(key)) return P.cache.get(key);
        const file = P.files[Math.min(P.files.length - 1, i)], exr = TorusEXR.parse(await file.arrayBuffer());
        const W = exr.width, H = exr.height, out = {};
        const ch = await exr.channels(n => /(^|\.)(Vector\.[XY]|Depth\.Z|Z)$/.test(n) || /CryptoObject\d\d\.[rgba]$/i.test(n));
        const get = re => { const k = Object.keys(ch).find(n => re.test(n)); return k ? ch[k] : null; };
        const X = get(/Vector\.X$/), Y = get(/Vector\.Y$/), Z = get(/(^|\.)(Depth\.Z|Z)$/);
        if (X && Y) {
            // Backward flow (towards the previous frame) at the flow grid, in flow pixels; Blender's Y points up.
            const u = new Float32Array(fw * fh), v = new Float32Array(fw * fh), sx = W / fw, sy = H / fh, k = fw / W;
            for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
                const p = Math.min(H - 1, Math.floor((y + 0.5) * sy)) * W + Math.min(W - 1, Math.floor((x + 0.5) * sx));
                u[y * fw + x] = (Number.isFinite(X[p]) ? X[p] : 0) * k; v[y * fw + x] = (Number.isFinite(Y[p]) ? -Y[p] : 0) * k;
            }
            out.flow = { u, v, fw, fh };
        }
        if (Z) out.depth = { data: Z, w: W, h: H, range: P.range };
        else if (state.depthAI) out.depth = depthAIFor(i);
        const groups = usedGroups();
        if (P.crypto && groups.length) {
            const ranks = [];
            for (let L = 0; L < 10; L++) { const pre = n => new RegExp('CryptoObject' + String(L).padStart(2, '0') + '\\.' + n + '$', 'i'); const r = get(pre('r')); if (!r) break; ranks.push([r, get(pre('g'))], [get(pre('b')), get(pre('a'))]); }
            const ids = GROUPS.map(G => new Set(Object.entries(P.groups).filter(([, l]) => l.includes(G)).map(([n]) => P.manifest[n] && idFloat(P.manifest[n])).filter(x => x !== undefined)));
            const data = new Uint8Array(W * H * 4);
            for (let p = 0; p < W * H; p++) {
                const acc = [0, 0, 0, 0];
                for (const [idc, cov] of ranks) { const id = idc[p], c = cov[p]; if (!c) continue; for (let g = 0; g < 4; g++) if (ids[g].has(id)) acc[g] += c; }
                for (let g = 0; g < 4; g++) data[4 * p + g] = Math.min(255, Math.round(acc[g] * 255));
            }
            out.mask = { data, w: W, h: H };
            out.shape = groupShape(out.mask);
        } else { const sub = subjectFor(i); if (sub) Object.assign(out, sub); }
        if (P.cache.size > 3) P.cache.delete(P.cache.keys().next().value);
        P.cache.set(key, out);
        return out;
    }

    // ---------- the torus field (drawn, then added as light by the engine) ----------
    // Spores streaming a toroidal loop: up through the axis out of the top, arcing out, down the sides, back in at the base.
    // Positions are analytic in time, so any frame renders the same on its own.
    function drawTorusField(canvas, W, H, f, t, shape) {
        if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
        const g = canvas.getContext('2d');
        g.clearRect(0, 0, W, H);
        const follow = f.follow === 'A' && shape;
        const cx = (follow ? shape.x : f.x / 100) * W, cy = (follow ? shape.y : f.y / 100) * H;
        const R = follow ? shape.r * H * f.size / 100 : f.size / 100 * H * 0.5, a = R * f.thickness / 100 * 0.95, tilt = f.tilt * Math.PI / 180;
        // Behind the organism: its exact silhouette when following group A, otherwise the body disc.
        const behind = follow ? (x, y) => { const gx = Math.floor(x / W * shape.gw), gy = Math.floor(y / H * shape.gh); return gx >= 0 && gy >= 0 && gx < shape.gw && gy < shape.gh && shape.solid[gy * shape.gw + gx] === 1; }
            : null;
        const ct = Math.cos(tilt), st = Math.sin(tilt), focal = 5 * (R + a), unit = H / 1080;
        const body = (f.body ?? 0) / 100 * H * 0.5, count = Math.round(f.lines * 90), speed = 0.12 + 1.6 * f.speed / 100;
        g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
        const OUT = [214, 242, 255], RET = [236, 196, 120];
        const pos = (th, phi) => {
            const rho = Math.max(0, R + a * Math.cos(th)), z = a * Math.sin(th);
            const x = rho * Math.cos(phi), y = rho * Math.sin(phi), depth = y * ct - z * st, k = focal / (focal - depth);
            return [cx + x * k, cy - (z * ct + y * st) * k, depth / (R + a)];
        };
        let seed = 1;
        const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        // Streams of soft spores in nested shells, wobbled by a slow living field, with pulses travelling the loops.
        const lines = Math.max(2, Math.round(f.lines)), per = Math.max(8, Math.round(count / lines / 3));
        const wob = (x, y, k) => Math.sin(x * 0.011 + t * 0.7 + k) * Math.cos(y * 0.013 - t * 0.5 + 2 * k) + 0.5 * Math.sin((x + y) * 0.023 + t * 1.1 + 3 * k);
        const amp = 0.04 * (R + a);
        g.globalCompositeOperation = 'lighter';
        // Faint streamlines under the spores make the loop legible.
        if (f.rings > 0) for (const shell of [0.8]) for (let l = 0; l < lines; l++) {
            const phi0 = (l + shell * 0.37) / lines * 2 * Math.PI, ra = a * shell;
            let prev = null;
            for (let j = 0; j <= 160; j++) {
                const th = j / 160 * 2 * Math.PI, phi = phi0 + f.twist / 100 * th * 0.5, rho = Math.max(0, R + ra * Math.cos(th)), z = ra * Math.sin(th);
                const x = rho * Math.cos(phi), y = rho * Math.sin(phi), depth = y * ct - z * st, k = focal / (focal - depth);
                const q = [cx + x * k, cy - (z * ct + y * st) * k, depth / (R + a)];
                if (prev && !(q[2] < 0 && (behind ? behind(q[0], q[1]) : Math.hypot(q[0] - cx, q[1] - cy) < body))) {
                    const up = 0.5 - 0.5 * Math.cos(th), col = OUT.map((o, c) => Math.round(o * up + RET[c] * (1 - up)));
                    // Pulses of light travel the streamline with the flow, so the circulation reads as direction, not a drawing.
                    const beat = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(th * 2 + t * speed * 2.2 + l), 6);
                    g.strokeStyle = 'rgba(' + col.join(',') + ',' + Math.min(1, f.rings / 100 * (0.25 + 0.5 * (0.5 + 0.5 * q[2])) * beat).toFixed(3) + ')';
                    g.lineWidth = Math.max(0.6, unit * (0.8 + 2.4 * f.rings / 100) * (0.7 + 0.6 * (0.5 + 0.5 * q[2])));
                    g.beginPath(); g.moveTo(prev[0], prev[1]); g.lineTo(q[0], q[1]); g.stroke();
                }
                prev = q;
            }
        }
        for (const shell of [0.55, 0.8, 1.0]) for (let l = 0; l < lines; l++) {
            const phi0 = (l + shell * 0.37) / lines * 2 * Math.PI, ra = a * shell, sp = speed * (1.25 - 0.3 * shell);
            const P = (tt) => { const phi = phi0 + f.twist / 100 * tt * 0.5, rho = Math.max(0, R + ra * Math.cos(tt)), z = ra * Math.sin(tt), x = rho * Math.cos(phi), y = rho * Math.sin(phi), depth = y * ct - z * st, k = focal / (focal - depth); return [cx + x * k, cy - (z * ct + y * st) * k, depth / (R + a)]; };
            for (let i = 0; i < per; i++) {
                const ph = (i + 0.6 * rnd()) / per, kind = rnd(), size = 0.5 + Math.pow(rnd(), 3) * 3.2;
                const th = Math.PI - 2 * Math.PI * ((ph + t * sp / (2 * Math.PI)) % 1);
                let [x, y, dz] = P(th);
                x += amp * wob(x, y, l); y += amp * wob(y, x, l + 5);
                if (dz < 0 && (behind ? behind(x, y) : Math.hypot(x - cx, y - cy) < body)) continue;
                const up = 0.5 - 0.5 * Math.cos(th), front = 0.5 + 0.5 * dz;
                // Heartbeat: pulses of light travel the loop.
                const pulse = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(th * 2 - t * 3.2 + l), 4);
                const alpha = Math.min(1, (0.2 + 0.8 * front) * pulse * (0.55 + 0.45 * Math.max(0, Math.sin(th + 0.6))));
                const sprite = kind < 0.18 ? SPR.pink : up > 0.5 ? (kind < 0.6 ? SPR.cream : SPR.cyan) : SPR.gold;
                const r = unit * size * (1.2 + 1.6 * front) * 3;
                g.globalAlpha = alpha;
                g.drawImage(sprite, x - r, y - r, 2 * r, 2 * r);
            }
        }
        g.globalAlpha = 1;
        return canvas;
    }
    const fieldCanvas = document.createElement('canvas');
    // Soft spore sprites: a bright core in a coloured glow.
    const SPR = Object.fromEntries(Object.entries({ cream: [244, 236, 214], cyan: [200, 238, 255], gold: [236, 192, 112], pink: [250, 186, 206] }).map(([k, c]) => {
        const s = document.createElement('canvas'); s.width = s.height = 32;
        const g = s.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
        gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(' + c.join(',') + ',0.9)'); gr.addColorStop(0.5, 'rgba(' + c.join(',') + ',0.25)'); gr.addColorStop(1, 'rgba(' + c.join(',') + ',0)');
        g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
        return [k, s];
    }));
    // A hard cut resets everything that carries the past (echoes, time, emanations).
    function cutDetector() {
        const c = T.canvas(64, 36), g = T.context(c);
        let prev = null;
        return src => {
            g.drawImage(src, 0, 0, 64, 36);
            const d = g.getImageData(0, 0, 64, 36).data, L = new Float32Array(64 * 36);
            for (let i = 0; i < L.length; i++) L[i] = (0.2126 * d[4 * i] + 0.7152 * d[4 * i + 1] + 0.0722 * d[4 * i + 2]) / 255;
            let cut = false;
            if (prev) {
                let diff = 0, ma = 0, mb = 0;
                for (let i = 0; i < L.length; i++) { diff += Math.abs(L[i] - prev[i]); ma += L[i]; mb += prev[i]; }
                ma /= L.length; mb /= L.length;
                let cov = 0, va = 0, vb = 0;
                for (let i = 0; i < L.length; i++) { const x = L[i] - ma, y = prev[i] - mb; cov += x * y; va += x * x; vb += y * y; }
                const corr = cov / Math.sqrt(va * vb + 1e-9);
                cut = diff / L.length > 0.12 && corr < 0.35;
            }
            prev = L;
            return cut;
        };
    }

    // ---------- the frame pipeline ----------
    function engineFor(W, H) {
        if (state.engine && state.engine.W === W && state.engine.H === H) return state.engine;
        state.engine?.destroy();
        state.engine = GL.create(W, H);
        return state.engine;
    }
    function flowTracker(W, H) {
        const k = Math.min(1, 480 / Math.max(W, H)), fw = Math.max(16, Math.round(W * k)), fh = Math.max(16, Math.round(H * k));
        const c = T.canvas(fw, fh), g = T.context(c);
        let prev = null;
        return src => {
            g.clearRect(0, 0, fw, fh); g.drawImage(src, 0, 0, fw, fh);
            const gray = M.luminance(g.getImageData(0, 0, fw, fh).data, fw * fh);
            const f = prev ? M.flow(gray, prev, fw, fh) : null;
            prev = gray;
            return f ? { u: f.u, v: f.v, fw, fh } : null;
        };
    }
    // ---------- LUTs (.cube) ----------
    // Adobe/Resolve cube: LUT_3D_SIZE N, optional DOMAIN_MIN/MAX, then N³ rows with red fastest.
    function parseCube(text, name) {
        let size = 0, min = [0, 0, 0], max = [1, 1, 1], title = '';
        const vals = [];
        for (const raw of text.split(/\r?\n/)) {
            const line = raw.trim();
            if (!line || line[0] === '#') continue;
            const parts = line.split(/\s+/);
            const k = parts[0].toUpperCase();
            if (k === 'TITLE') title = line.slice(5).trim().replace(/^"|"$/g, '');
            else if (k === 'LUT_3D_SIZE') size = parseInt(parts[1], 10);
            else if (k === 'LUT_1D_SIZE') throw Error('This is a 1D LUT. Morphogenesis takes 3D LUTs (.cube with LUT_3D_SIZE).');
            else if (k === 'DOMAIN_MIN') min = parts.slice(1, 4).map(Number);
            else if (k === 'DOMAIN_MAX') max = parts.slice(1, 4).map(Number);
            else if (/^[-+.\deE]/.test(parts[0]) && parts.length >= 3) vals.push(+parts[0], +parts[1], +parts[2]);
        }
        if (!size || size < 2 || size > 129) throw Error('No LUT_3D_SIZE found in this .cube file.');
        if (vals.length !== size * size * size * 3) throw Error('This .cube file has ' + vals.length / 3 + ' entries; a ' + size + '³ LUT needs ' + size ** 3 + '.');
        return { name: title || name.replace(/\.cube$/i, ''), size, min, max, data: new Float32Array(vals), text };
    }
    function addLut(text, name) {
        const L = parseCube(text, name);
        const id = 'lut:' + L.name + ':' + L.size + ':' + text.length;
        state.luts.set(id, L);
        return id;
    }
    async function loadLutFiles(files, apply = true) {
        let last = null;
        for (const f of files) { try { last = addLut(await f.text(), f.name); } catch (e) { report(f.name + ': ' + e.message); } }
        if (last && apply) {
            const fxs = targetFx();
            fxs.lut.lutId = last;
            if (!fxs.lut.on) applyEffect('lut', true); else { buildEffects(); changed(); }
            status('LUT ' + state.luts.get(last).name + ' applied to ' + targetName());
        } else buildEffects();
        drawBin();
    }
    // Film-print LUTs that ship with the lab (made with spektrafilm), listed in luts/index.json.
    async function loadBundledLuts() {
        try {
            const r = await fetch('luts/index.json'); if (!r.ok) return;
            const list = await r.json();
            for (const it of list) { try { const t = await (await fetch('luts/' + it.file)).text(); const id = addLut(t, it.name); state.luts.get(id).name = it.name; state.luts.get(id).bundled = true; } catch {} }
            buildEffects();
        } catch {}
    }
    // ---------- depth from video (Video Depth Anything) ----------
    // Disparity d (relative, larger = nearer) becomes a pseudo-distance z = 1 / (0.05 + 0.95·dn), with dn the disparity
    // normalised over the clip (2–98%). Depth of field's blur is then proportional to |1/z − 1/zfocus|, as with a real lens.
    const depthRange = () => state.passes?.depth ? state.passes.range : state.depthAI?.range;
    const hasDepth = () => !!(state.passes?.depth || state.depthAI);
    function depthAIFor(i) {
        const D = state.depthAI; if (!D) return null;
        return { data: D.z[Math.max(0, Math.min(D.z.length - 1, i))], w: D.w, h: D.h, range: D.range };
    }
    async function estimateDepth() {
        if (!state.clip || state.busy) return;
        if (!window.TorusDepthAI) { report('The depth module did not load.'); return; }
        const clip = state.clip, n = clip.count;
        stopPlayback(); setBusy(true, 'depth');
        $('depth-info').textContent = 'Working…';
        try {
            const r = await TorusDepthAI.estimate({ count: n, getFrame: i => clip.frame(i, 910, 518), onStatus: t => { status(t); $('depth-info').textContent = t; }, isCancelled: () => state.cancel });
            // Normalise over the clip and convert to pseudo-distance.
            const sample = [];
            for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 24))) for (let p = 0; p < r.disp[i].length; p += 13) sample.push(r.disp[i][p]);
            sample.sort((a, b) => a - b);
            const lo = sample[Math.floor(sample.length * 0.02)], hi = sample[Math.floor(sample.length * 0.98)], span = Math.max(1e-6, hi - lo);
            const z = r.disp.map(d => { const o = new Float32Array(d.length); for (let p = 0; p < d.length; p++) { const dn = Math.max(0, Math.min(1, (d[p] - lo) / span)); o[p] = 1 / (0.05 + 0.95 * dn); } return o; });
            const zs = []; for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 24))) for (let p = 0; p < z[i].length; p += 13) zs.push(z[i][p]);
            zs.sort((a, b) => a - b);
            state.depthAI = { w: r.w, h: r.h, z, disp: r.disp, range: [zs[Math.floor(zs.length * 0.02)], zs[Math.floor(zs.length * 0.98)]], backend: r.backend, clip: clip.name };
            $('depth-info').textContent = 'Depth ready for ' + n + ' frames (' + r.backend + ', ' + Math.round(r.seconds) + ' s). Depth of field, Near/Far drives and the Depth view now work on this clip.';
            status('Depth estimated for ' + n + ' frames in ' + Math.round(r.seconds) + ' s. Try Show › Depth on the monitor.');
            for (const L of state.layers) dropLayerEngine(L.id);
        } catch (e) {
            console.error(e);
            $('depth-info').textContent = e.message === 'cancelled' ? 'Stopped.' : 'Depth estimation failed: ' + (e.message || e);
            if (e.message !== 'cancelled') report('Depth estimation failed. ' + (e.message || e) + (location.protocol === 'file:' ? ' Start Morphogenesis from the launcher (it needs a local server to download the model).' : ''));
        } finally { setBusy(false); buildEffects(); drawBin(); changed(); }
    }
    // ---------- adjustment layers ----------
    // Each layer is its own engine pass over everything below it, between its start and end, mixed by its opacity.
    // Engines keep their own history, so echoes and time effects build up within the layer's range.
    const layerLive = (L, i) => L.visible && i >= L.start && i <= L.end && EFFECTS.some(e => !e.always && L.fx[e.id].on);
    const layerCanvases = [document.createElement('canvas'), document.createElement('canvas')];
    function layerEngine(L, W, H) {
        let e = state.layerEngines.get(L.id);
        if (!e || e.W !== W || e.H !== H) { e?.destroy(); e = GL.create(W, H); state.layerEngines.set(L.id, e); e.fresh = true; }
        return e;
    }
    // Premiere's blend modes, by their canvas equivalents.
    const maskCanvas = document.createElement('canvas'), maskedCanvas = document.createElement('canvas'), groupCanvas = document.createElement('canvas');
    const sized = (c, W, H) => { if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } return c; };
    const newMask = () => ({ type: 'none', x: 50, y: 50, w: 45, h: 60, feather: 35, expand: 0, invert: false, keys: {}, pts: [], closed: false, pathKeys: [] });
    // ---------- pen masks ----------
    // A pen path is a list of [x%, y%, smooth] vertices. Smooth vertices get Catmull-Rom tangents (a Bezier curve
    // through them); corner vertices are sharp. The path animates through M.pathKeys = [[frame, vertices], …].
    function pathAt(M, i) {
        const k = M.pathKeys;
        if (!k?.length) return M.pts || [];
        if (i <= k[0][0]) return k[0][1];
        if (i >= k[k.length - 1][0]) return k[k.length - 1][1];
        for (let j = 1; j < k.length; j++) if (i <= k[j][0]) {
            const [f0, a] = k[j - 1], [f1, b] = k[j];
            if (a.length !== b.length) return a;
            const t = (i - f0) / (f1 - f0);
            return a.map((p, q) => [p[0] + (b[q][0] - p[0]) * t, p[1] + (b[q][1] - p[1]) * t, p[2]]);
        }
        return M.pts || [];
    }
    function setPath(M, i, pts) {
        if (M.pathKeys?.length) { const at = M.pathKeys.findIndex(q => q[0] === i); const c = pts.map(p => p.slice()); if (at >= 0) M.pathKeys[at][1] = c; else { M.pathKeys.push([i, c]); M.pathKeys.sort((a, b) => a[0] - b[0]); } }
        else M.pts = pts.map(p => p.slice());
    }
    // Bezier segments through the vertices, in the given scale (100×100 for the overlay, W×H for the mask).
    function pathD(pts, sx, sy, closed) {
        const n = pts.length; if (!n) return '';
        const P = i => { const q = pts[(i + n) % n]; return [q[0] / 100 * sx, q[1] / 100 * sy]; };
        let d = 'M' + P(0).join(' ');
        const segs = closed ? n : n - 1;
        for (let i = 0; i < segs; i++) {
            const a = P(i), b = P(i + 1), pa = closed || i > 0 ? P(i - 1) : a, nb = closed || i + 2 < n ? P(i + 2) : b;
            const sa = pts[i][2] ? 1 / 6 : 0, sb = pts[(i + 1) % n][2] ? 1 / 6 : 0;
            d += ' C' + [a[0] + (b[0] - pa[0]) * sa, a[1] + (b[1] - pa[1]) * sa, b[0] - (nb[0] - a[0]) * sb, b[1] - (nb[1] - a[1]) * sb, b[0], b[1]].map(v => +v.toFixed(3)).join(' ');
        }
        return closed ? d + ' Z' : d;
    }
    // A layer's mask as white-with-alpha: a feathered ellipse (keyable), a pen path, or group A from Cryptomatte.
    function layerMask(L, i, W, H, passes) {
        const M = L.mask;
        if (!M || M.type === 'none') return null;
        const c = sized(maskCanvas, W, H), g = c.getContext('2d');
        g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, W, H);
        if (M.type === 'ellipse') {
            const r = resolveFx({ m: M }, i).m, cx = r.x / 100 * W, cy = r.y / 100 * H, rx = Math.max(1, r.w / 200 * W), ry = Math.max(1, r.h / 200 * H);
            const f = Math.max(0.001, Math.min(0.99, r.feather / 100));
            g.save(); g.translate(cx, cy); g.scale(rx, ry);
            const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
            grad.addColorStop(0, '#fff'); grad.addColorStop(1 - f, '#fff'); grad.addColorStop(1, 'rgba(255,255,255,0)');
            g.fillStyle = grad; g.beginPath(); g.arc(0, 0, 1, 0, 2 * Math.PI); g.fill(); g.restore();
        } else if (M.type === 'pen') {
            const pts = pathAt(M, i);
            if (pts.length < 3 || !M.closed) return null;
            const r = resolveFx({ m: M }, i).m, unit = 0.0005 * Math.max(W, H);
            const path = new Path2D(pathD(pts, W, H, true));
            g.filter = r.feather > 0 ? 'blur(' + (r.feather * unit).toFixed(2) + 'px)' : 'none';
            g.fillStyle = '#fff'; g.fill(path);
            const ex = (r.expand || 0) * unit * 2;
            if (ex > 0) { g.strokeStyle = '#fff'; g.lineJoin = 'round'; g.lineWidth = 2 * ex; g.stroke(path); }
            else if (ex < 0) { g.globalCompositeOperation = 'destination-out'; g.strokeStyle = '#fff'; g.lineJoin = 'round'; g.lineWidth = -2 * ex; g.stroke(path); g.globalCompositeOperation = 'source-over'; }
            g.filter = 'none';
        } else if (passes?.mask && (M.type === 'inA' || M.type === 'outA')) {
            const mk = passes.mask, gc = sized(groupCanvas, mk.w, mk.h), gg = gc.getContext('2d'), img = gg.createImageData(mk.w, mk.h);
            for (let p = 0; p < mk.w * mk.h; p++) { img.data[4 * p] = img.data[4 * p + 1] = img.data[4 * p + 2] = 255; img.data[4 * p + 3] = mk.data[4 * p]; }
            gg.putImageData(img, 0, 0);
            g.filter = M.feather > 0 ? 'blur(' + (M.feather / 100 * 0.02 * Math.max(W, H)).toFixed(1) + 'px)' : 'none';
            g.drawImage(gc, 0, 0, W, H); g.filter = 'none';
            if (M.type === 'outA') { g.globalCompositeOperation = 'xor'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over'; }
        } else return null;
        if (M.invert) { g.globalCompositeOperation = 'xor'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over'; }
        return c;
    }
    function dropLayerEngine(id) { state.layerEngines.get(id)?.destroy(); state.layerEngines.delete(id); }
    function applyLayers(base, i, W, H, { passes = null, flow = null, fps = 24, reset = false } = {}) {
        let out = base, k = 0;
        for (const L of state.layers) {
            if (!layerLive(L, i)) continue;
            const eng = layerEngine(L, W, H);
            if (reset || eng.fresh || i === L.start || eng.last !== i - 1) eng.reset();
            eng.fresh = false; eng.last = i;
            const rfx = resolveFx(L.fx, i);
            eng.frame(out, i === L.start ? null : flow, engineFx(rfx, (i - L.start) / fps), { t: i / fps, frameIndex: i, passes, sound: soundAt(i), overlay: rfx.field.on ? drawTorusField(fieldCanvas, W, H, rfx.field, i / fps, passes?.shape) : null });
            const a = Math.max(0, Math.min(1, keyedValue(L.mix, 'opacity', i) / 100));
            const c = layerCanvases[k++ % 2];
            if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
            // The layer's result, cut by its mask, then blended over everything below.
            let top = eng.canvas;
            const mask = layerMask(L, i, W, H, passes);
            if (mask) {
                const t = sized(maskedCanvas, W, H), tg = t.getContext('2d');
                tg.globalCompositeOperation = 'copy'; tg.drawImage(eng.canvas, 0, 0, W, H);
                tg.globalCompositeOperation = 'destination-in'; tg.drawImage(mask, 0, 0, W, H);
                tg.globalCompositeOperation = 'source-over';
                top = t;
            }
            const g = c.getContext('2d');
            g.globalAlpha = 1; g.globalCompositeOperation = 'copy'; g.drawImage(out, 0, 0, W, H);
            g.globalCompositeOperation = BLENDS[L.mix.blend || 'normal'] || 'source-over';
            g.globalAlpha = a; g.drawImage(top, 0, 0, W, H);
            g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
            out = c;
        }
        return out;
    }
    // Yields each frame of [start, end] rendered through the look and the effects.
    async function* processRange(start, end, W, H) {
        const fx = state.fx, look = lookActive(), engine = engineFor(W, H), fps = state.clip.fps;
        engine.reset();
        const track = !look && (needsFlow(fx, false) || state.layers.some(L => L.visible && needsFlow(L.fx, false))) ? flowTracker(W, H) : null;
        const isCut = cutDetector();
        const kf = Math.min(1, 480 / Math.max(W, H)), FW = Math.max(16, Math.round(W * kf)), FH = Math.max(16, Math.round(H * kf));
        let stab = null, rest = null, opts = null, consist = null;
        // Motion estimate: NeuFlow v2 on the GPU when chosen (and no Blender vectors), else the classic CPU flow.
        let ai = null;
        if (state.motion.estimator === 'neuflow' && window.TorusFlowAI && (look || track)) {
            try {
                const be = await TorusFlowAI.load(s => status(s));
                if (be === 'WebGPU') ai = TorusFlowAI.stream();
                else status('No WebGPU here, so NeuFlow would be slow: using the classic motion estimate.');
            } catch (e) { console.warn(e); status('NeuFlow could not start (' + e.message + '). Using the classic motion estimate.'); }
        }
        for (let i = start; i <= end; i++) {
            const src = await state.clip.frame(i, W, H);
            const given = await passesFor(i, FW, FH);
            const aiFlow = ai && !given?.flow ? await ai.push(src, FW, FH) : null;
            const passes = aiFlow ? { ...(given || {}), flow: aiFlow } : given;
            let image = src, flow = null, conf = null;
            if (look) {
                const layers = state.look.layers;
                if (i === start) {
                    rest = layers.map(l => SIM.has(l.mode) ? { ...l, visible: false } : l);
                    opts = { hold: state.motion.hold / 100, light: state.motion.light / 100, keyEvery: state.motion.keyEvery, tolerance: 0.03 + 0.3 * (state.motion.tolerance ?? 15) / 100 };
                    stab = M.createStabilizer({ W, H });
                    const all = await renderStack(src, layers, W, H, i, passes?.mask);
                    let delta = null;
                    if (layers.some(l => l.visible && SIM.has(l.mode) && l.settings.intensity > 0)) {
                        const base = await renderStack(src, rest, W, H, i, passes?.mask);
                        delta = new Float32Array(all.data.length);
                        for (let p = 0; p < delta.length; p++) delta[p] = all.data[p] - base.data[p];
                    }
                    stab.begin(src, all, delta);
                    image = all;
                } else {
                    const r = stab.next(src, await renderStack(src, rest, W, H, i, passes?.mask), { ...opts, flow: passes?.flow || null });
                    image = r.out; conf = r; flow = { u: r.flow.u, v: r.flow.v, fw: r.fw, fh: r.fh };
                }
                if (state.look.followSubject && passes?.mask) image = keepGroupA(image, src, passes.mask);
                // De-boil: screened-Poisson temporal consistency against the original frames (Shekhar et al. 2023).
                const cs = (state.motion.consist ?? 0) / 100;
                if (cs > 0 && window.TorusConsistency) {
                    if (!consist || consist.W !== W || consist.H !== H) { consist?.destroy(); consist = TorusConsistency.create(W, H); }
                    if (i === start) consist.reset();
                    image = consist.frame(image, src, i === start ? null : flow, { strength: cs, alpha: 6500 - 5000 * cs, iterations: Math.round(30 + 60 * cs) });
                }
            } else if (track) flow = passes?.flow || track(src);
            else if (passes?.flow) flow = passes.flow;
            if (i === start && !look) flow = null;
            if (isCut(src) && i !== start) { engine.reset({ cut: true }); flow = null; consist?.reset(); }
            const rfx = resolveFx(fx, i);
            const overlay = rfx.field.on ? drawTorusField(fieldCanvas, W, H, rfx.field, i / fps, passes?.shape) : null;
            engine.frame(image, flow, engineFx(rfx, (i - start) / fps), { t: i / fps, frameIndex: i, passes, overlay, sound: soundAt(i) });
            yield { index: i, canvas: applyLayers(engine.canvas, i, W, H, { passes, flow, fps, reset: i === start }), src, conf };
        }
    }

    // ---------- viewing ----------
    const view = $('view'), vctx = view.getContext('2d');
    function fitPlate(w, h) {
        const stage = $('stage'), css = getComputedStyle(stage);
        const freeW = stage.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
        const freeH = stage.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
        const side = $('check-panel').hidden ? 0 : $('check-panel').offsetWidth + 10;
        const s = Math.min((freeW - side) / w, freeH / h);
        $('plate').style.width = Math.max(1, Math.floor(w * s)) + 'px';
        $('plate').style.height = Math.max(1, Math.floor(h * s)) + 'px';
    }
    function confidenceImage(r) {
        const { conf, fw, fh } = r, img = new ImageData(fw, fh);
        for (let p = 0; p < fw * fh; p++) { const c = conf[p]; img.data[4 * p] = 40 + 200 * (1 - c); img.data[4 * p + 1] = 60 + 170 * c; img.data[4 * p + 2] = 120 + 60 * c; img.data[4 * p + 3] = 150; }
        return img;
    }
    // Depth view: nearness as a grey ramp (white = near), from the video's estimated depth.
    const depthCanvas = document.createElement('canvas');
    function paintDepth(D, w, h) {
        if (!D) { vctx.fillStyle = '#111'; vctx.fillRect(0, 0, w, h); return; }
        const [n0, n1] = D.range, c = depthCanvas; c.width = D.w; c.height = D.h;
        const g = c.getContext('2d'), img = g.createImageData(D.w, D.h);
        const i0 = 1 / n1, i1 = 1 / n0;
        for (let p = 0; p < D.w * D.h; p++) { const v = Math.max(0, Math.min(1, (1 / D.data[p] - i0) / (i1 - i0))); const q = Math.round(255 * Math.pow(v, 0.8)); img.data[4 * p] = img.data[4 * p + 1] = img.data[4 * p + 2] = q; img.data[4 * p + 3] = 255; }
        g.putImageData(img, 0, 0);
        vctx.imageSmoothingQuality = 'high'; vctx.drawImage(c, 0, 0, w, h);
    }
    function paint(frame) {
        if (!frame) return;
        if (frame.index === undefined) frame.index = state.index;
        state.lastPainted = frame;
        const comparing = $('view-mode').value === 'split' && !!frame.result;
        $('compare-line').hidden = !comparing; $('plate').classList.toggle('comparing', comparing);
        $('compare-line').style.setProperty('--x', (100 * state.split) + '%');
        const mode = $('view-mode').value, src = frame.src, res = frame.result || src, w = src.width, h = src.height;
        const checking = mode === 'check';
        if ($('check-panel').hidden === checking) { $('check-panel').hidden = !checking; $('stage').classList.toggle('checking', checking); if (checking) $('check-lines').replaceChildren(); fitPlate(w, h); }
        if (view.width !== w || view.height !== h) { view.width = w; view.height = h; fitPlate(w, h); }
        vctx.clearRect(0, 0, w, h);
        if (mode === 'source' || !frame.result) vctx.drawImage(src, 0, 0, w, h);
        else if (mode === 'split') {
            // Original on the left of the wipe, result on the right; the line itself is drawn by the overlay.
            vctx.drawImage(res, 0, 0, w, h);
            vctx.save(); vctx.beginPath(); vctx.rect(0, 0, w * state.split, h); vctx.clip(); vctx.drawImage(src, 0, 0, w, h); vctx.restore();
        } else if (mode === 'depth') {
            const D = depthAIFor(state.index) || null;
            if (D || state.passes?.depth) paintDepth(D, w, h, frame); else { vctx.drawImage(src, 0, 0, w, h); }
        } else if (mode === 'motion') {
            vctx.drawImage(src, 0, 0, w, h);
            vctx.fillStyle = 'rgba(11,17,32,.45)'; vctx.fillRect(0, 0, w, h);
            if (frame.conf) vctx.drawImage(frame.conf, 0, 0, w, h);
        } else if (mode === 'check') {
            paintCheck(frame, res, w, h);
        } else if (mode === 'subject') {
            vctx.drawImage(src, 0, 0, w, h);
            const sub = subjectFor(frame.index ?? state.index);
            if (sub) tintSubject(TorusTrackAI.alpha(state.subject.masks[Math.min(state.subject.masks.length - 1, frame.index ?? state.index)], 480, Math.max(8, Math.round(480 * h / w))), w, h, true);
        } else vctx.drawImage(res, 0, 0, w, h);
        const pk = state.subjectPick;
        if (pk?.logits && pk.frame === (frame.index ?? state.index) && (state.picking === 'subject' || !state.subject)) tintSubject(TorusTrackAI.alpha(pk.logits, 480, Math.max(8, Math.round(480 * h / w))), w, h, false);
    }
    // ---------- Check (cold read) ----------
    // What a stranger gets: where the eye lands first (UNISAL fixation density, peaks numbered in order), the frame at the
    // size of a feed thumbnail (the 2-second read), its value structure in six tones, and a few plain measurements.
    const checkCache = new WeakMap();
    let checkBusy = false;
    function checkStats(img, D) {
        const w = 160, h = Math.max(8, Math.round(160 * img.height / img.width)), c = sized(document.createElement('canvas'), w, h), g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, w, h);
        const d = g.getImageData(0, 0, w, h).data, L = new Float32Array(w * h);
        for (let p = 0; p < w * h; p++) L[p] = (0.2126 * d[4 * p] + 0.7152 * d[4 * p + 1] + 0.0722 * d[4 * p + 2]) / 255;
        const sorted = Float32Array.from(L).sort(), p5 = sorted[Math.floor(0.05 * L.length)], p95 = sorted[Math.floor(0.95 * L.length)];
        // Empty dark: dark and flat 8×8-pixel cells.
        let dark = 0, cells = 0;
        for (let y = 0; y + 8 <= h; y += 8) for (let x = 0; x + 8 <= w; x += 8) {
            let m = 0, m2 = 0; for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { const v = L[(y + j) * w + x + i]; m += v; m2 += v * v; }
            m /= 64; const sd = Math.sqrt(Math.max(0, m2 / 64 - m * m)); cells++; if (m < 0.08 && sd < 0.025) dark++;
        }
        // Share of attention on the subject, when there is one.
        let onSubject = null;
        const sub = subjectFor(state.index);
        if (sub && D) {
            const mk = sub.mask; let s = 0;
            for (let y = 0; y < D.h; y++) for (let x = 0; x < D.w; x++) s += D.p[y * D.w + x] * mk.data[4 * (Math.min(mk.h - 1, Math.floor((y + 0.5) / D.h * mk.h)) * mk.w + Math.min(mk.w - 1, Math.floor((x + 0.5) / D.w * mk.w)))] / 255;
            onSubject = s;
        }
        return { p5, p95, dark: dark / Math.max(1, cells), onSubject };
    }
    async function analyseCheck(img) {
        if (checkBusy || checkCache.has(img) || !img.width) return;
        // Copy now: the frame bitmap can be closed while the model runs.
        const k = Math.min(1, 1024 / Math.max(img.width, img.height)), copy = sized(document.createElement('canvas'), Math.round(img.width * k), Math.round(img.height * k));
        copy.getContext('2d').drawImage(img, 0, 0, copy.width, copy.height);
        checkBusy = true; status('Reading where the eye goes…');
        try {
            const D = await TorusAttention.density(copy, t => status(t));
            checkCache.set(img, { D, peaks: TorusAttention.peaks(D), stats: checkStats(copy, D) });
            status('Check ready (' + TorusAttention.backend + ').');
            if ($('view-mode').value === 'check' && state.lastPainted) paint(state.lastPainted);
        } catch (e) { console.error(e); report('The check could not run. ' + (e.message || e)); }
        finally { checkBusy = false; }
    }
    function paintCheck(frame, img, w, h) {
        const C = checkCache.get(img);
        vctx.drawImage(img, 0, 0, w, h);
        if (!C) { const dd = document.createElement('dd'); dd.textContent = 'Reading where the eye goes…'; $('check-lines').replaceChildren(dd); analyseCheck(img); return; }
        const css = w / Math.max(1, view.getBoundingClientRect().width || w);   // canvas pixels per screen pixel
        const { D, peaks, stats } = C;
        // Heat: dim the frame where attention is low.
        const hc = sized(document.createElement('canvas'), D.w, D.h), hg = hc.getContext('2d'), im = hg.createImageData(D.w, D.h);
        let mx = 0; for (const v of D.p) mx = Math.max(mx, v);
        for (let p = 0; p < D.p.length; p++) { const v = Math.sqrt(D.p[p] / mx); im.data[4 * p] = 8; im.data[4 * p + 1] = 10; im.data[4 * p + 2] = 22; im.data[4 * p + 3] = Math.round(215 * (1 - v)); }
        hg.putImageData(im, 0, 0); vctx.imageSmoothingQuality = 'high'; vctx.drawImage(hc, 0, 0, w, h);
        // Numbered fixations.
        vctx.font = '600 ' + Math.round(13 * css) + 'px "Fira Sans", system-ui, sans-serif'; vctx.textAlign = 'center'; vctx.textBaseline = 'middle';
        peaks.forEach((pk, k) => {
            const x = pk.x * w, y = pk.y * h, r = 13 * css;
            vctx.lineWidth = 2 * css; vctx.strokeStyle = '#fff'; vctx.fillStyle = k ? 'rgba(20,24,40,.8)' : 'rgba(74,157,252,.95)';
            vctx.beginPath(); vctx.arc(x, y, r, 0, 7); vctx.fill(); vctx.stroke();
            vctx.fillStyle = '#fff'; vctx.fillText(String(k + 1), x, y + css * 0.5);
        });
        // Side column: the frame at feed-thumbnail size, its values in six tones, and the measurements.
        const tw = 176, th = Math.round(tw * h / w), dpr = devicePixelRatio || 1;
        const tc = sized($('check-thumb'), Math.round(tw * dpr), Math.round(th * dpr)), tg = tc.getContext('2d');
        tc.style.height = th + 'px'; tg.imageSmoothingQuality = 'high'; tg.drawImage(img, 0, 0, tc.width, tc.height);
        const vc = sized($('check-values'), 120, Math.max(4, Math.round(120 * h / w))), vg = vc.getContext('2d', { willReadFrequently: true });
        vc.style.height = th + 'px'; vg.drawImage(img, 0, 0, vc.width, vc.height);
        const vd = vg.getImageData(0, 0, vc.width, vc.height);
        for (let p = 0; p < vd.data.length; p += 4) { const L = (0.2126 * vd.data[p] + 0.7152 * vd.data[p + 1] + 0.0722 * vd.data[p + 2]) / 255, q = Math.min(5, Math.floor(Math.pow(L, 0.8) * 6)), v = Math.round(18 + q * 47); vd.data[p] = vd.data[p + 1] = vd.data[p + 2] = v; }
        vg.putImageData(vd, 0, 0);
        const where = pk => [['far left', 'left of centre', 'centre', 'right of centre', 'far right'][Math.min(4, Math.floor(pk.x * 5))], ['near the top', 'high', '', 'low', 'near the bottom'][Math.min(4, Math.floor(pk.y * 5))]].filter(Boolean).join(', ');
        const rows = [
            ['Eye lands first', peaks[0] ? where(peaks[0]) + '; holds ' + Math.round(peaks[0].mass * 100) + '% of attention' : 'nowhere in particular'],
            ['Then', peaks.length > 1 ? peaks.slice(1).map((pk, k) => (k + 2) + ' ' + where(pk)).join('; ') : 'nothing else pulls'],
            ['Subject', stats.onSubject !== null ? 'holds ' + Math.round(stats.onSubject * 100) + '% of attention' : 'track one to measure attention on it'],
            ['Tonal range', Math.round(stats.p5 * 100) + '–' + Math.round(stats.p95 * 100) + '% (5th to 95th percentile)'],
            ['Empty dark', Math.round(stats.dark * 100) + '% of the frame is dark and flat']
        ];
        $('check-lines').replaceChildren(...rows.flatMap(([k, v]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = v; return [dt, dd]; }));
    }
    // Subject tint on the monitor: pink over the subject; in the Subject view the rest is dimmed too.
    const tintCanvas = document.createElement('canvas');
    function tintSubject(a, w, h, dimRest) {
        const tw = 480, th = a.length / tw, c = sized(tintCanvas, tw, th), g = c.getContext('2d'), img = g.createImageData(tw, th);
        for (let p = 0; p < a.length; p++) {
            const v = a[p] / 255;
            if (dimRest) { img.data[4 * p] = 255; img.data[4 * p + 1] = 60; img.data[4 * p + 2] = 140; img.data[4 * p + 3] = Math.round(72 * v); }
            else { img.data[4 * p] = 255; img.data[4 * p + 1] = 60; img.data[4 * p + 2] = 140; img.data[4 * p + 3] = Math.round(120 * v); }
        }
        g.putImageData(img, 0, 0);
        if (dimRest) {
            // Dim everything outside the subject.
            const d = g.createImageData(tw, th);
            for (let p = 0; p < a.length; p++) { d.data[4 * p + 3] = Math.round(165 * (1 - a[p] / 255)); }
            const c2 = document.createElement('canvas'); c2.width = tw; c2.height = th; c2.getContext('2d').putImageData(d, 0, 0);
            vctx.imageSmoothingQuality = 'high'; vctx.drawImage(c2, 0, 0, w, h);
        }
        vctx.imageSmoothingQuality = 'high'; vctx.drawImage(c, 0, 0, w, h);
    }
    const label = i => {
        const t = state.clip ? timecode(i, state.clip.fps) : '00:00:00:00';
        $('frame-label').textContent = t; $('mon-tc').textContent = t;
        $('frame-label').title = state.clip ? 'Frame ' + (i + 1) + ' of ' + state.clip.count : '';
        movePlayhead(i);
        if (!state.playing && !state.busy) { refreshKeyed(); drawMaskOverlay(); }
        drawSubjectDots();
    };
    // Monitor resolution, as Premiere's playback resolution: Auto (up to 1280 px), or the clip (up to 1920 px) at Full, 1/2 or 1/4.
    const viewSize = () => { const long = Math.max(state.clip.W0, state.clip.H0), r = $('res')?.value || 'auto'; return sizeFor(r === 'auto' ? Math.min(1280, long) : Math.max(160, Math.round(Math.min(1920, long) * Number(r)))); };
    let showId = 0, showTimer = 0;
    async function showFrame(i, immediate, live = false) {
        if (!state.clip) return;
        state.index = i; $('scrub').value = i; label(i);
        const p = state.preview;
        if (p && i >= p.start && i < p.start + p.frames.length) { paint(p.frames[i - p.start]); status('Preview frame ' + (i - p.start + 1) + ' of ' + p.frames.length); return; }
        const id = ++showId, [W, H] = viewSize();
        const src = await state.clip.frame(i, W, H);
        if (id !== showId) return;
        const look = lookActive();
        const tSec = i / state.clip.fps;
        if (!look) {
            // Effects alone are fast enough to follow scrub & live playback.
            try {
                const engine = engineFor(W, H);
                if (!live) engine.reset();
                const passes = await passesFor(i, 16, 16).catch(() => null);
                const rfx = resolveFx(state.fx, i);
                engine.frame(src, null, engineFx(rfx, tSec), { t: tSec, frameIndex: i, sound: soundAt(i), passes: passes && { depth: passes.depth, mask: passes.mask }, overlay: rfx.field.on ? drawTorusField(fieldCanvas, W, H, rfx.field, tSec, passes?.shape) : null });
                const result = await createImageBitmap(applyLayers(engine.canvas, i, W, H, { passes, fps: state.clip.fps, reset: !live }));
                if (id !== showId) { result.close(); return; }
                paint({ src, result });
                // Kept until the next frame replaces it, so the monitor can re-show it another way (Compare, Depth).
                state.heldBitmap?.close(); state.heldBitmap = result;
                if (!live) status(temporal(state.fx) || state.layers.some(L => temporal(L.fx)) ? 'Space plays live · Render In to Out (Enter) caches full-speed playback.' : 'Ready');
            } catch (e) { console.error(e); report(e.message); paint({ src }); }
            return;
        }
        paint({ src });
        if (state.busy || live) return;
        clearTimeout(showTimer);
        showTimer = setTimeout(async () => {
            if (id !== showId || state.busy) return;
            status('Rendering this frame with the look…');
            const t0 = performance.now();
            try {
                const kf = Math.min(1, 480 / Math.max(W, H)), passes = await passesFor(i, Math.max(16, Math.round(W * kf)), Math.max(16, Math.round(H * kf))).catch(() => null);
                let out = await renderStack(src, state.look.layers, W, H, i, passes?.mask);
                if (state.look.followSubject && passes?.mask) out = keepGroupA(out, src, passes.mask);
                if (id !== showId) return;
                const engine = engineFor(W, H);
                engine.reset();
                const rfx = resolveFx(state.fx, i);
                engine.frame(out, null, engineFx(rfx, tSec), { t: tSec, frameIndex: i, sound: soundAt(i), passes: passes && { depth: passes.depth, mask: passes.mask }, overlay: rfx.field.on ? drawTorusField(fieldCanvas, W, H, rfx.field, tSec, passes?.shape) : null });
                paint({ src, result: applyLayers(engine.canvas, i, W, H, { passes, fps: state.clip.fps, reset: true }) });
                status('Frame rendered in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s. Render In to Out (Enter) to see it move.');
            } catch (e) { console.error(e); if (id === showId) { report('This frame could not render. ' + e.message); status('Ready'); } }
        }, immediate ? 0 : 180);
    }
    let refreshTimer = 0;
    // ---------- undo / redo (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl+Y) ----------
    // Every edit ends in changed(); a snapshot of the editable state is taken shortly after, so a slider drag is one step.
    const undo = { stack: [], at: -1, timer: 0 };
    function snapshot() {
        return JSON.stringify({ fx: state.fx, motion: state.motion, inPoint: state.inPoint, outPoint: state.outPoint, target: state.target,
            layers: state.layers.map(L => ({ id: L.id, name: L.name, start: L.start, end: L.end, visible: L.visible, fromPreset: L.fromPreset, fx: L.fx, mix: L.mix, mask: L.mask })),
            look: state.look ? { followSubject: state.look.followSubject, layers: state.look.layers.map(l => [l.id, l.visible, l.settings.intensity]) } : null });
    }
    function commitUndo() {
        clearTimeout(undo.timer); undo.timer = 0;
        if (!state.clip) return;
        const snap = snapshot();
        if (undo.stack[undo.at] === snap) return;
        undo.stack.length = undo.at + 1; undo.stack.push(snap);
        if (undo.stack.length > 300) undo.stack.shift();
        undo.at = undo.stack.length - 1;
    }
    function restoreUndo(snap) {
        const d = JSON.parse(snap);
        state.fx = d.fx; Object.assign(state.motion, d.motion); state.inPoint = d.inPoint; state.outPoint = d.outPoint;
        const was = new Map(state.layers.map(L => [L.id, L]));
        for (const L of state.layers) dropLayerEngine(L.id);   // each layer's engine history starts again
        state.layers = d.layers.map(x => ({ ...was.get(x.id), ...x }));
        state.target = state.layers.some(L => L.id === d.target) ? d.target : null;
        if (state.look && d.look) {
            state.look.followSubject = d.look.followSubject;
            for (const [id, vis, inten] of d.look.layers) { const l = state.look.layers.find(x => x.id === id); if (l) { l.visible = vis; l.settings.intensity = inten; } }
        }
        markStarts(); buildMotionControls(); buildEffects(); drawLook?.(); syncEstimator();
        drawInOut?.(); changed();
    }
    function stepUndo(dir) {
        if (state.busy) return;
        if (undo.timer) commitUndo();          // an edit still settling counts as a step
        const to = undo.at + dir;
        if (to < 0 || to >= undo.stack.length) { status(dir < 0 ? 'Nothing to undo' : 'Nothing to redo'); return; }
        undo.at = to; restoreUndo(undo.stack[to]);
        status((dir < 0 ? 'Undo' : 'Redo') + ' (' + undo.at + ' of ' + (undo.stack.length - 1) + ')');
    }
    function changed() {
        clearTimeout(undo.timer); undo.timer = setTimeout(commitUndo, 350);
        clearPreview();
        syncButtons();
        drawKeyMarks();
        if (!state.clip) return;
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => showFrame(state.index, true), lookActive() ? 300 : 30);
    }
    function clearPreview() {
        stopPlayback();
        for (const f of state.preview?.frames || []) { f.src.close?.(); f.result?.close?.(); f.conf?.close?.(); }
        state.preview = null;
        $('play').disabled = !state.clip || state.busy || state.clip.count <= 1;
        if ($('preview-band')) $('preview-band').hidden = true;
    }
    let raf = 0, playToken = 0;
    function stopPlayback() {
        playToken++;
        state.playing = false; cancelAnimationFrame(raf); window.TorusSound?.stop();
        $('play').querySelector('use').setAttribute('href', '#i-play');
        $('play').setAttribute('aria-label', 'Play / Stop (Space)'); $('play').title = 'Play / Stop (Space)';
    }
    function play() {
        if (state.playing) { stopPlayback(); return; }
        if (!state.clip || state.busy) return;
        const p = state.preview;
        if (p) {
            state.playing = true;
            $('play').querySelector('use').setAttribute('href', '#i-pause');
            $('play').setAttribute('aria-label', 'Pause'); $('play').title = 'Pause';
            const fps = state.clip.fps, t0 = performance.now();
            let k = Math.max(0, state.index - p.start);
            if (k >= p.frames.length - 1) k = 0;
            const from = k;
            let last = -1;
            const soundFrom = n => { if (state.sound) TorusSound.play(state.sound.buffer, (p.start + n) / fps + (state.sound.offset || 0)); };
            soundFrom(from);
            const tick = now => {
                if (!state.playing) return;
                const n = (from + Math.floor((now - t0) * fps / 1000)) % p.frames.length;
                if (n !== last) { if (n < last) soundFrom(n); last = n; state.index = p.start + n; $('scrub').value = state.index; label(state.index); paint(p.frames[n]); }
                raf = requestAnimationFrame(tick);
            };
            raf = requestAnimationFrame(tick);
            return;
        }
        // Live playback directly from the uploaded video clip with real-time WebGL2 effects!
        if (state.clip.count <= 1) return;
        state.playing = true;
        const token = ++playToken;
        $('play').querySelector('use').setAttribute('href', '#i-pause');
        $('play').setAttribute('aria-label', 'Pause'); $('play').title = 'Pause';
        const fps = state.clip.fps, frameMs = 1000 / Math.max(1, fps);
        const [start, end] = workArea();
        let cur = state.index;
        if (cur < start || cur >= end) cur = start;
        const soundFrom = idx => { if (state.sound) TorusSound.play(state.sound.buffer, idx / fps + (state.sound.offset || 0)); };
        soundFrom(cur);
        status(lookActive() ? 'Playing clip live (Render In to Out to preview the Texture Lab look in motion)' : 'Playing live…');
        (async () => {
            let first = true;
            while (state.playing && token === playToken && state.clip) {
                const t0 = performance.now();
                await showFrame(cur, true, !first);
                first = false;
                if (!state.playing || token !== playToken) break;
                const next = cur + 1 > end ? start : cur + 1;
                if (next < cur) { first = true; soundFrom(next); }
                cur = next;
                const delay = Math.max(0, frameMs - (performance.now() - t0));
                if (delay > 4) await new Promise(r => setTimeout(r, delay));
                else await new Promise(r => { raf = requestAnimationFrame(r); });
            }
        })();
    }

    // ---------- preview ----------
    function setBusy(on, what) {
        state.busy = on; state.cancel = false;
        $('cancel').hidden = !on;
        for (const id of ['open-clip', 'open-image', 'open-frames', 'load-look', 'lab-look', 'open-setup', 'open-passes', 'add-passes', 'mode-import', 'est-depth', 'pick-subject', 'track-subject']) $(id).disabled = on;
        document.body.classList.toggle('busy', on);
        $('export').querySelector('span').textContent = on && what === 'export' ? 'Exporting…' : 'Export';
        syncButtons();
    }
    function syncButtons() {
        const ready = !!state.clip && !state.busy;
        $('render-preview').disabled = !ready; $('export').disabled = !ready; $('export-open').disabled = !ready;
        $('play').disabled = !ready || state.clip.count <= 1;
        for (const id of ['mark-in', 'mark-out', 'go-in', 'go-out', 'step-back', 'step-fwd', 'compare-btn']) $(id).disabled = !state.clip;
        const on = EFFECTS.filter(e => !e.always && state.fx[e.id].on).length;
        const parts = [on && on + (on === 1 ? ' effect' : ' effects'), state.look && 'a look', state.layers.length && state.layers.length + (state.layers.length === 1 ? ' adjustment layer' : ' adjustment layers')].filter(Boolean);
        $('fx-count').textContent = parts.length ? parts.join(', ').replace(/^a/, 'A') : '';
        $('fx-badge').classList.toggle('on', on > 0 || !!state.look);
        $('add-layer').disabled = $('bin-new-layer').disabled = !state.clip || state.busy;
        $('est-depth').disabled = !state.clip || state.busy; $('clear-depth').hidden = !state.depthAI;
        $('pick-subject').disabled = !state.clip || state.busy; $('track-subject').disabled = !state.clip || state.busy || !(state.subjectPick?.points.length || state.subjectPick?.box);
        $('clear-subject').hidden = !state.subject && !(state.subjectPick?.points.length || state.subjectPick?.box);
        $('design-look').disabled = !state.clip || state.busy || !TorusHandoff.available;
        estimate();
    }
    async function renderPreview() {
        if (!state.clip || state.busy) return;
        clearPreview();
        const clip = state.clip, [start, end] = workArea();
        const [W, H] = viewSize();
        setBusy(true, 'preview');
        const frames = [], t0 = performance.now();
        let timedFrom = 0;
        try {
            for await (const f of processRange(start, end, W, H)) {
                if (state.cancel) break;
                const k = frames.length;
                if (k === 1) timedFrom = performance.now();
                frames.push({ src: await createImageBitmap(f.src), result: await createImageBitmap(f.canvas), conf: f.conf ? await createImageBitmap(confidenceImage(f.conf)) : null });
                state.index = f.index; $('scrub').value = f.index; label(f.index);
                paint(frames[k]);
                status('Rendering In to Out · frame ' + (k + 1) + ' of ' + (end - start + 1));
                drawRenderBar(start, f.index);
                await wait();
            }
            if (frames.length > 2) state.msPerPixel = (performance.now() - timedFrom) / (frames.length - 1) / (W * H);
        } catch (e) { console.error(e); report('The preview stopped. ' + e.message); }
        finally {
            setBusy(false);
            if (frames.length) {
                state.preview = { start, frames, W, H };
                drawKeyMarks();
                $('play').disabled = false;
                state.index = start; showFrame(start); play();
                status('Rendered ' + frames.length + ' frames in ' + duration((performance.now() - t0) / 1000) + '. Space plays and stops.');
            }
            estimate();
        }
    }
    function estimate() {
        const box = $('estimate');
        if (!state.clip) { box.textContent = ''; return; }
        if (!state.msPerPixel) { box.textContent = 'Render In to Out once to estimate the export time.'; return; }
        const [W, H] = sizeFor($('size').value), [a, b] = exportRange(), frames = b - a + 1;
        box.textContent = 'Export of ' + frames + ' frames at ' + W + ' × ' + H + ': about ' + duration(state.msPerPixel * W * H * frames / 1000) + '.';
    }

    // ---------- export ----------
    async function pickCodec(W, H, fps) {
        const bitrate = Math.round(Math.min(90e6, Math.max(8e6, W * H * fps * 0.18)));
        for (const codec of ['avc1.640034', 'avc1.640033', 'avc1.640028', 'avc1.4d0034', 'avc1.4d0028']) {
            const config = { codec, width: W, height: H, bitrate, framerate: fps, avc: { format: 'avc' }, latencyMode: 'quality' };
            try { if ((await VideoEncoder.isConfigSupported(config)).supported) return config; } catch {}
        }
        return null;
    }
    async function exportClip() {
        if (!state.clip || state.busy) return;
        stopPlayback();
        const clip = state.clip, [W, H] = sizeFor($('size').value), format = $('format').value;
        const range = exportRange();
        const lookName = state.look ? state.look.name : 'motion';
        const base = (clip.name.replace(/\.[^.]+$/, '') + '-' + lookName).replace(/[^\w.-]+/g, '-').replace(/-+/g, '-');
        const total = range[1] - range[0] + 1;
        let encoder = null, muxer = null, dir = null, batch = [], batchNo = 0, failed = null;
        if (format === 'mp4') {
            if (typeof VideoEncoder === 'undefined') { report('This browser cannot encode video. Open Morphogenesis in Chrome, or export PNG frames.'); return; }
            const config = await pickCodec(W, H, clip.fps);
            if (!config) { report('H.264 at ' + W + ' × ' + H + ' is not available in this browser. Choose a smaller size, or PNG frames.'); return; }
            muxer = TorusMP4.create({ width: W, height: H, fps: clip.fps });
            encoder = new VideoEncoder({ output: (chunk, meta) => muxer.add(chunk, meta), error: e => { failed = e; } });
            encoder.configure(config);
        } else if (range[0] === range[1]) {
            // One frame: a plain PNG download.
        } else if (window.showDirectoryPicker) {
            try { dir = await showDirectoryPicker({ id: 'torus-motion', mode: 'readwrite' }); }
            catch (e) { if (e.name === 'AbortError') return; dir = null; }
        }
        setBusy(true, 'export');
        const t0 = performance.now(), gop = Math.max(1, Math.round(clip.fps * 2));
        let done = 0, exportNote = '';
        try {
            for await (const f of processRange(range[0], range[1], W, H)) {
                if (state.cancel || failed) break;
                if (done % 6 === 0) { const shot = await createImageBitmap(f.canvas); paint({ src: f.src, result: shot }); shot.close(); $('scrub').value = f.index; label(f.index); }
                if (encoder) {
                    const frame = new VideoFrame(f.canvas, { timestamp: Math.round(done * 1e6 / clip.fps), duration: Math.round(1e6 / clip.fps) });
                    encoder.encode(frame, { keyFrame: done % gop === 0 });
                    frame.close();
                    while (encoder.encodeQueueSize > 3) await new Promise(r => setTimeout(r, 5));
                } else {
                    const name = base + '_' + String(f.index + 1).padStart(5, '0') + '.png', blob = await toBlob(f.canvas);
                    if (total === 1) download(blob, (clip.kind === 'still' ? base : base + '_' + String(f.index + 1).padStart(5, '0')) + '.png');
                    else if (dir) { const h = await dir.getFileHandle(name, { create: true }), w = await h.createWritable(); await w.write(blob); await w.close(); }
                    else {
                        batch.push([name, blob]);
                        if (batch.length === 24) { download(await TorusPasses.zip(batch), base + '-frames-' + String(++batchNo).padStart(3, '0') + '.zip'); batch = []; }
                    }
                }
                done++;
                const el = (performance.now() - t0) / 1000;
                status('Exporting · frame ' + done + ' of ' + total + (done > 2 ? ' · about ' + duration(el / done * (total - done)) + ' left' : ''));
                await wait();
            }
            if (failed) throw failed;
            if (encoder) {
                status('Finishing the MP4…');
                await encoder.flush();
                // The clip's own sound, copied unchanged for the exported range.
                let sound = '';
                const ext = state.sound && !state.sound.fromClip ? state.sound : null;
                const a = done && !ext && clip.audioBetween?.(range[0] / clip.fps, (range[0] + done) / clip.fps);
                if (ext && done) {
                    // A loaded soundtrack: encoded to AAC for the exported range, from its offset.
                    status('Encoding the soundtrack…');
                    const t0s = range[0] / clip.fps + (ext.offset || 0), enc = await TorusSound.encodeAAC(ext.buffer, Math.max(0, t0s), t0s + done / clip.fps);
                    sound = enc && muxer.setAudio(enc) ? ' with the soundtrack' : ' (the soundtrack could not be encoded here; video only)';
                } else if (a?.samples.length) {
                    const samples = [];
                    for (const s of a.samples) samples.push({ data: new Uint8Array(await a.read(s)), dur: s.dur });
                    sound = muxer.setAudio({ entry: a.track.entry, channels: a.track.channels, sampleRate: a.track.sampleRate, timescale: a.track.timescale, samples }) ? ' with sound' : ' (this sound format is not copied; video only)';
                }
                if (done) download(muxer.finish(), base + '.mp4');
                exportNote = sound;
            }
            else if (batch.length) download(await TorusPasses.zip(batch), base + '-frames-' + String(++batchNo).padStart(3, '0') + '.zip');
            status(state.cancel ? 'Export cancelled after ' + done + ' frames.' : 'Exported ' + done + ' frames' + exportNote + ' in ' + duration((performance.now() - t0) / 1000) + (dir ? ' to the folder you chose.' : '.'));
            if (!state.cancel && done) state.msPerPixel = (performance.now() - t0) / done / (W * H);
        } catch (e) { console.error(e); report('The export stopped. ' + (e.message || e)); status('Export stopped'); }
        finally { try { encoder?.close(); } catch {} setBusy(false); }
    }

    // ---------- setups (.torusmotion) ----------
    const toB64 = async blob => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
    async function saveSetup() {
        const look = state.lookRecipe ? { recipe: state.lookRecipe.recipe, assets: await Promise.all(state.lookRecipe.assets.map(async a => ({ id: a.id, name: a.name, type: a.type, data: await toB64(a.blob) }))),
            layers: state.look.layers.map(l => ({ id: l.id, visible: l.visible, intensity: l.settings.intensity })), followSubject: state.look.followSubject !== false } : null;
        const doc = { app: 'torus-motion', version: 1, fx: state.fx, motion: state.motion, look, groups: state.passes?.groups || {},
            subject: state.subject ? { frame: state.subject.start, points: state.subject.points, box: state.subject.box } : (state.subjectPick?.points.length || state.subjectPick?.box) ? { frame: state.subjectPick.frame, points: state.subjectPick.points, box: state.subjectPick.box } : null,
            layers: state.layers.map(L => ({ name: L.name, start: L.start, end: L.end, visible: L.visible, fromPreset: L.fromPreset, fx: L.fx, mix: L.mix, mask: L.mask })),
            luts: Object.fromEntries([...new Set([state.fx, ...state.layers.map(L => L.fx)].map(f => f.lut?.lutId).filter(id => id && state.luts.has(id)))].map(id => [id, { name: state.luts.get(id).name, text: state.luts.get(id).text }])) };
        const name = (state.look?.name || state.clip?.name.replace(/\.[^.]+$/, '') || 'motion').replace(/[^\w.-]+/g, '-');
        download(new Blob([JSON.stringify(doc, null, 1)], { type: 'application/json' }), name + '.torusmotion');
    }
    async function openSetup(file) {
        try {
            const doc = JSON.parse(await file.text());
            if (doc.app !== 'torus-motion') throw Error('not a setup');
            const remap = {};
            for (const [id, d] of Object.entries(doc.luts || {})) { try { remap[id] = state.luts.has(id) ? id : addLut(d.text, d.name); } catch {} }
            const fixLut = f => { if (f?.lut?.lutId && remap[f.lut.lutId]) f.lut.lutId = remap[f.lut.lutId]; };
            fixLut(doc.fx); for (const d of doc.layers || []) fixLut(d.fx);
            const fresh = defaults();
            for (const k of Object.keys(fresh)) { Object.assign(fresh[k], doc.fx?.[k] || {}); if (doc.fx?.[k]?.applied === undefined) fresh[k].applied = fresh[k].on; }
            state.fx = fresh;
            state.open = new Set(Object.keys(fresh).filter(k => fresh[k].on && !EFFECTS.find(e => e.id === k).always));
            state.loadingSetup = true;
            Object.assign(state.motion, doc.motion || {}); syncEstimator();
            if ((doc.subject?.points?.length || doc.subject?.box) && state.clip) {
                // Masks are not stored in the setup (they would be large): the clicks are, so one Track rebuilds them.
                state.subjectPick = { frame: Math.min(state.clip.count - 1, doc.subject.frame || 0), points: doc.subject.points || [], box: doc.subject.box || null, logits: null };
                $('subject-info').textContent = 'Subject clicks restored on frame ' + (state.subjectPick.frame + 1) + '. Track through the clip to rebuild the subject.';
            }
            state.savedGroups = doc.groups || {};
            if (state.passes && doc.groups) { state.passes.groups = doc.groups; state.passes.cache.clear(); drawPasses(); }
            if (doc.look) {
                const assets = doc.look.assets.map(a => ({ id: a.id, name: a.name, type: a.type, blob: new Blob([Uint8Array.from(atob(a.data), c => c.charCodeAt(0))], { type: a.type || 'image/png' }) }));
                await useRecipe(doc.look.recipe, assets, file.name.replace(/\.[^.]+$/, ''));
                state.look.followSubject = doc.look.followSubject !== false;
                for (const s of doc.look.layers || []) { const l = state.look.layers.find(x => x.id === s.id); if (l) { l.visible = s.visible; l.settings.intensity = s.intensity; } }
                drawLook();
            }
            for (const L of state.layers) dropLayerEngine(L.id);
            state.layers = (doc.layers || []).map(d => {
                const fx = defaults();
                for (const k of Object.keys(fx)) { Object.assign(fx[k], d.fx?.[k] || {}); if (d.fx?.[k]?.applied === undefined) fx[k].applied = fx[k].on; }
                return { id: 'L' + (++state.layerSeq), name: d.name || 'Adjustment Layer ' + state.layerSeq, start: d.start | 0, end: d.end | 0, visible: d.visible !== false, fromPreset: d.fromPreset, fx, mix: { opacity: 100, blend: 'normal', keys: {}, ...(d.mix || {}) }, mask: { ...newMask(), ...(d.mask || {}) } };
            });
            state.target = null;
            state.loadingSetup = false;
            buildMotionControls(); buildEffects(); changed();
            status('Opened ' + file.name);
        } catch (e) { state.loadingSetup = false; console.error(e); report('Could not read that setup. Choose a .torusmotion file saved from Morphogenesis.'); }
    }

    // ---------- handoff to the Lab ----------
    async function designOnFrame() {
        if (!state.clip) return;
        try {
            const c = await state.clip.frame(state.index);
            const name = state.clip.name.replace(/\.[^.]+$/, '') + '_f' + String(state.index + 1).padStart(5, '0') + '.png';
            await TorusHandoff.put('frame', { blob: await toBlob(c), name });
            window.open('index.html?handoff=frame', '_blank', 'noopener');
            status('Frame sent to the Texture Lab. Design the look there, then choose Send to Morphogenesis.');
        } catch (e) { report('Could not send this frame to the Texture Lab. ' + e.message); }
    }

    // ---------- controls ----------
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const svgIcon = d => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>';
    const ICON = {
        twirl: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1.5 7.5 5 3 8.5z" fill="currentColor"/></svg>',
        reset: svgIcon('M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4'),
        remove: svgIcon('M6 6l12 12M18 6 6 18'),
        watch: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="7.5"/><path d="M12 13V9M10 3h4M12 3v2.5"/></svg>',
        prev: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M7 1.5 2.5 5 7 8.5z"/></svg>',
        next: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1.5 7.5 5 3 8.5z"/></svg>',
        key: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1 9 5 5 9 1 5z"/></svg>'
    };
    function slider(id, labelText, min, max, value, format, oninput, onchange) {
        const row = document.createElement('div');
        row.className = 'field';
        row.innerHTML = '<div class="field-line"><label></label><output></output></div><input type="range" step="1">';
        const input = row.querySelector('input'), out = row.querySelector('output'), lab = row.querySelector('label');
        input.id = id; input.min = min; input.max = max; input.value = value;
        lab.htmlFor = id; lab.textContent = labelText;
        const update = () => { input.style.setProperty('--fill', (100 * (input.value - min) / (max - min)) + '%'); out.textContent = format(Number(input.value)); input.setAttribute('aria-valuetext', out.textContent); };
        update();
        input._update = update;
        input.oninput = () => { oninput(Number(input.value)); update(); };
        input.onchange = onchange;
        return row;
    }
    let liveTimer = 0;
    const live = () => { clearTimeout(liveTimer); liveTimer = setTimeout(changed, lookActive() ? 400 : 40); };
    const lastFrame = () => state.clip ? state.clip.count - 1 : 0;
    // Position along the clip, for lanes, rulers and the playhead: padded 6px each side like the clip bar.
    const along = f => { const n = lastFrame(); return 'calc(6px + (100% - 12px) * ' + (n ? f / n : 0) + ')'; };
    const frameAt = (ev, box) => { const r = box.getBoundingClientRect(), n = lastFrame(); return Math.round(Math.max(0, Math.min(1, (ev.clientX - r.left - 6) / Math.max(1, r.width - 12))) * n); };
    const go = i => { if (!state.clip) return; stopPlayback(); showFrame(Math.max(0, Math.min(lastFrame(), Math.round(i)))); };

    // ---------- panels and tabs ----------
    function showTab(name) {
        const btn = document.querySelector('.pp-tabs [data-tab="' + name + '"]');
        if (!btn) return;
        const panel = btn.closest('.pp-panel');
        for (const b of panel.querySelectorAll('.pp-tabs [data-tab]')) b.setAttribute('aria-selected', String(b === btn));
        for (const pane of panel.querySelectorAll('.pp-body[data-pane]')) pane.hidden = pane.dataset.pane !== name;
    }
    for (const b of document.querySelectorAll('.pp-tabs [data-tab]')) b.onclick = () => showTab(b.dataset.tab);
    // The panel you last worked in gets a blue frame, as in Premiere; shortcuts like Delete act on it.
    let focusedPanel = null;
    document.addEventListener('pointerdown', e => {
        const p = e.target.closest?.('.pp-panel');
        if (p === focusedPanel) return;
        focusedPanel?.classList.remove('focused'); focusedPanel = p; p?.classList.add('focused');
    }, true);

    // ---------- workspace: drag the gaps between panels to resize; ` maximises the panel you're in ----------
    const main = $('panel-ec').parentElement, LAYOUT = 'torus-motion-layout';
    const setRow = r => { main.style.setProperty('--rowA', r + 'fr'); main.style.setProperty('--rowB', (1 - r) + 'fr'); };
    const applyLayout = L => { if (L?.col) main.style.setProperty('--col', L.col + 'px'); if (L?.row) setRow(L.row); };
    try { applyLayout(JSON.parse(localStorage.getItem(LAYOUT) || 'null')); } catch {}
    const gapAt = ev => {
        const ec = $('panel-ec').getBoundingClientRect(), pr = $('panel-project').getBoundingClientRect();
        if (Math.abs(ev.clientX - (ec.right + 1.5)) < 5) return 'col';
        if (Math.abs(ev.clientY - (ec.bottom + 1.5)) < 5 && ev.clientY < pr.bottom) return 'row';
        return null;
    };
    main.addEventListener('pointermove', ev => { if (ev.target === main && !main.dataset.resizing) main.style.cursor = { col: 'col-resize', row: 'row-resize' }[gapAt(ev)] || ''; });
    main.addEventListener('pointerdown', ev => {
        if (ev.target !== main) return;
        const which = gapAt(ev); if (!which) return;
        ev.preventDefault(); main.setPointerCapture(ev.pointerId); main.dataset.resizing = which;
        const box = main.getBoundingClientRect();
        const move = e => {
            if (which === 'col') { const c = Math.max(300, Math.min(box.width - 420, e.clientX - box.left - 4)); main.style.setProperty('--col', c + 'px'); }
            else { const usable = box.height - 22 - 12, top = Math.max(160, Math.min(usable - 160, e.clientY - box.top - 4)); main.dataset.row = (top / usable).toFixed(4); setRow(main.dataset.row); }
        };
        const up = () => {
            main.removeEventListener('pointermove', move); main.removeEventListener('pointerup', up); delete main.dataset.resizing;
            try { localStorage.setItem(LAYOUT, JSON.stringify({ col: parseFloat(main.style.getPropertyValue('--col')) || undefined, row: Number(main.dataset.row) || undefined })); } catch {}
            if (view.width > 1) fitPlate(view.width, view.height); drawTicks();
        };
        main.addEventListener('pointermove', move); main.addEventListener('pointerup', up);
    });
    main.addEventListener('dblclick', ev => { if (ev.target === main && gapAt(ev)) { main.style.removeProperty('--col'); main.style.removeProperty('--rowA'); main.style.removeProperty('--rowB'); delete main.dataset.row; try { localStorage.removeItem(LAYOUT); } catch {} } });
    function toggleMax(panel) {
        panel = panel || focusedPanel || $('panel-program');
        const on = !main.classList.contains('maxed') || !panel.classList.contains('max');
        for (const p of main.querySelectorAll('.pp-panel')) p.classList.toggle('max', on && p === panel);
        main.classList.toggle('maxed', on);
        requestAnimationFrame(() => { if (view.width > 1) fitPlate(view.width, view.height); drawTicks(); });
    }
    for (const t of document.querySelectorAll('.pp-tabs')) t.addEventListener('dblclick', ev => { if (ev.target.closest('button,.pp-tabs')) toggleMax(t.closest('.pp-panel')); });

    // ---------- Effect Controls ----------
    const curLayer = () => state.layers.find(L => L.id === state.target) || null;
    const targetFx = () => curLayer()?.fx || state.fx;
    const targetName = () => curLayer()?.name || state.clip?.name || 'the clip';
    function applyEffect(id, quiet) {
        const v = targetFx()[id], e = EFFECTS.find(x => x.id === id);
        if (!v || !e) return;
        v.applied = true; v.on = true; state.open.add(id); state.selectedFx = id;
        markStarts(); buildEffects(); showTab('ec'); changed();
        document.querySelector('.ec-fx[data-id="' + id + '"]')?.scrollIntoView({ block: 'nearest' });
        if (!quiet) status(e.name + ' applied to ' + targetName() + (state.clip ? '' : '. Import a clip to see it.'));
    }
    function removeEffect(id) {
        const e = EFFECTS.find(x => x.id === id);
        if (!e || e.always) return;
        targetFx()[id] = defaults()[id]; state.open.delete(id);
        if (state.selectedFx === id) state.selectedFx = null;
        markStarts(); buildEffects(); changed();
        status(e.name + ' removed');
    }
    function resetEffect(id) {
        const e = EFFECTS.find(x => x.id === id), fxs = targetFx(), v = fxs[id], d = defaults()[id];
        fxs[id] = { ...d, on: v.on, applied: v.applied };
        markStarts(); buildEffects(); changed();
        status(e.name + ' reset');
    }
    // A property: stopwatch, name, a blue value you drag (or click to type), keyframe navigation,
    // and on the right its own lane of keyframes across the clip.
    function propRow(e, v, key, text, min, max, fmt) {
        const row = el('div', 'ec-row ec-prop'), props = el('div', 'props'), lane = el('div', 'lane');
        const watch = el('button', 'stopwatch'); watch.type = 'button'; watch.innerHTML = ICON.watch;
        const name = el('span', 'prop-name', text); name.title = text;
        const val = el('span', 'scrubval'); val.tabIndex = 0; val.setAttribute('role', 'slider');
        val.setAttribute('aria-label', e.name + ': ' + text); val.setAttribute('aria-valuemin', min); val.setAttribute('aria-valuemax', max);
        const nav = el('span', 'knav'), bPrev = el('button', 'prev'), bAdd = el('button', 'add'), bNext = el('button', 'next');
        for (const [b, ic, t] of [[bPrev, ICON.prev, 'Go to previous keyframe'], [bAdd, ICON.key, 'Add/remove keyframe'], [bNext, ICON.next, 'Go to next keyframe']]) { b.type = 'button'; b.innerHTML = ic; b.title = t; b.setAttribute('aria-label', t + ' (' + text + ')'); nav.append(b); }
        props.append(watch, name, val, nav);
        row.append(props, lane);
        const frame = () => state.index, keys = () => v.keys?.[key] || [], now = () => keyedValue(v, key, frame());
        const clamp = x => Math.max(min, Math.min(max, Math.round(x)));
        const commit = (x, final) => {
            x = clamp(x);
            if (keys().length) setKey(v, key, frame(), x); else v[key] = x;
            markStarts(); sync(); drawLane();
            if (final) { drawKeyMarks(); if (v.on) changed(); } else if (v.on) live();
        };
        const sync = () => {
            const k = keys(), here = k.some(q => q[0] === frame()), x = now();
            val.textContent = fmt(Math.round(x)); val.setAttribute('aria-valuenow', Math.round(x)); val.setAttribute('aria-valuetext', val.textContent);
            watch.setAttribute('aria-pressed', String(k.length > 0));
            watch.title = k.length ? 'Turn off animation (deletes this property’s keyframes)' : 'Toggle animation: keyframe this property here';
            watch.setAttribute('aria-label', watch.title + ' (' + text + ')');
            row.classList.toggle('animated', k.length > 0);
            bAdd.classList.toggle('here', here);
            for (const d of lane.querySelectorAll('.kf')) d.classList.toggle('here', Number(d.dataset.f) === frame());
        };
        const drawLane = () => {
            lane.replaceChildren();
            const k = keys();
            if (!k.length || !state.clip) return;
            if (k.length > 1) { const sp = el('i', 'kspan'); sp.style.left = along(k[0][0]); sp.style.width = 'calc((100% - 12px) * ' + ((k[k.length - 1][0] - k[0][0]) / Math.max(1, lastFrame())) + ')'; lane.append(sp); }
            for (const [f, x] of k) {
                const d = el('button', 'kf'); d.type = 'button'; d.dataset.f = f; d.style.left = along(f);
                const sel = state.selKey && state.selKey.v === v && state.selKey.key === key && state.selKey.f === f;
                d.classList.toggle('sel', !!sel);
                d.title = text + ' = ' + fmt(Math.round(x)) + ' at ' + timecode(f, state.clip.fps) + '. Drag to move it in time; Delete removes it.'; d.setAttribute('aria-label', text + ' keyframe at ' + timecode(f, state.clip.fps));
                // Click selects and jumps to it; drag moves it in time.
                let mv = null;
                d.onpointerdown = ev => { ev.stopPropagation(); if (ev.button) return; d.setPointerCapture(ev.pointerId); mv = { from: f, at: f, moved: false }; };
                d.onpointermove = ev => {
                    if (!mv) return;
                    const to = frameAt(ev, lane);
                    if (to === mv.at || keys().some(q => q[0] === to)) return;
                    const q = keys().find(q => q[0] === mv.at); if (!q) return;
                    q[0] = to; keys().sort((a, b) => a[0] - b[0]); mv.at = to; mv.moved = true;
                    d.style.left = along(to); d.dataset.f = to;
                };
                d.onpointerup = ev => {
                    if (!mv) return;
                    const m = mv; mv = null; ev.stopPropagation();
                    state.selKey = { v, key, f: m.at, name: text };
                    if (m.moved) { drawLane(); drawKeyMarks(); if (v.on) changed(); status(text + ' keyframe moved to ' + timecode(m.at, state.clip.fps)); }
                    else { for (const o of document.querySelectorAll('.lane .kf.sel')) o.classList.remove('sel'); d.classList.add('sel'); go(m.at); }
                };
                d.onclick = ev => ev.stopPropagation();
                const kq = k.find(q => q[0] === f);
                d.dataset.interp = kq?.[2] || 'smooth';
                d.oncontextmenu = ev => { ev.preventDefault(); ev.stopPropagation(); keyMenu(ev, kq, () => { drawLane(); if (v.on !== false) changed(); }); };
                lane.append(d);
            }
            sync();
        };
        lane.onclick = ev => { if (state.clip) go(frameAt(ev, lane)); };
        watch.onclick = () => {
            if (keys().length) { v[key] = clamp(now()); delete v.keys[key]; status(text + ': animation off'); }
            else { setKey(v, key, frame(), clamp(now())); status(text + ': keyframe at ' + (state.clip ? timecode(frame(), state.clip.fps) : 'frame 1')); }
            sync(); drawLane(); drawKeyMarks(); if (v.on) changed();
        };
        bAdd.onclick = () => {
            if (keys().some(q => q[0] === frame())) removeKey(v, key, frame()); else setKey(v, key, frame(), clamp(now()));
            sync(); drawLane(); drawKeyMarks(); if (v.on) changed();
        };
        bPrev.onclick = () => { const f = [...keys()].reverse().find(q => q[0] < frame()); if (f) go(f[0]); };
        bNext.onclick = () => { const f = keys().find(q => q[0] > frame()); if (f) go(f[0]); };
        // Scrubby value: drag left/right (Shift for coarse, Ctrl/Alt for fine), click to type, arrows to nudge.
        let drag = null;
        val.onpointerdown = ev => { if (ev.button) return; ev.preventDefault(); val.setPointerCapture(ev.pointerId); drag = { x: ev.clientX, v0: now(), moved: false }; };
        val.onpointermove = ev => {
            if (!drag) return;
            const dx = ev.clientX - drag.x;
            if (!drag.moved && Math.abs(dx) < 3) return;
            drag.moved = true; val.classList.add('dragging');
            const rate = (max - min) / 300 * (ev.shiftKey ? 5 : ev.ctrlKey || ev.altKey || ev.metaKey ? 0.2 : 1);
            commit(drag.v0 + dx * Math.max(rate, 0.2), false);
        };
        val.onpointerup = () => { if (!drag) return; const moved = drag.moved; drag = null; val.classList.remove('dragging'); if (moved) commit(now(), true); else edit(); };
        val.onkeydown = ev => {
            if (ev.key === 'ArrowUp' || ev.key === 'ArrowRight') { ev.preventDefault(); ev.stopPropagation(); commit(now() + (ev.shiftKey ? 10 : 1), true); }
            else if (ev.key === 'ArrowDown' || ev.key === 'ArrowLeft') { ev.preventDefault(); ev.stopPropagation(); commit(now() - (ev.shiftKey ? 10 : 1), true); }
            else if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); edit(); }
        };
        const edit = () => {
            const input = el('input', 'scrubval-input'); input.type = 'text'; input.value = Math.round(now()); input.setAttribute('aria-label', text + ' (' + min + ' to ' + max + ')');
            val.replaceWith(input); input.focus(); input.select();
            let done = false;
            const finish = ok => { if (done) return; done = true; const x = Number(input.value); input.replaceWith(val); if (ok && Number.isFinite(x)) commit(x, true); val.focus(); };
            input.onkeydown = ev => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); };
            input.onblur = () => finish(true);
        };
        row._sync = sync; row._lane = drawLane;
        drawLane(); sync();
        return row;
    }
    // Right-click a keyframe: Temporal Interpolation, as in Premiere.
    function keyMenu(ev, q, done) {
        document.querySelector('.kmenu')?.remove();
        if (!q) return;
        const m = el('div', 'pp-menu kmenu'); m.setAttribute('role', 'menu');
        m.append(el('p', 'kmenu-title', 'Temporal Interpolation'));
        for (const [val, text] of [['linear', 'Linear'], ['smooth', 'Auto Bezier (smooth)'], ['easein', 'Ease In'], ['easeout', 'Ease Out'], ['hold', 'Hold']]) {
            const b = el('button', '', ((q[2] || 'smooth') === val ? '✓ ' : ' ') + text); b.type = 'button'; b.setAttribute('role', 'menuitemradio');
            b.onclick = () => { if (val === 'smooth') q.length = 2; else q[2] = val; m.remove(); done(); status('Keyframe interpolation: ' + text); };
            m.append(b);
        }
        const del = el('button', '', ' Delete keyframe'); del.type = 'button';
        del.onclick = () => { m.remove(); const L = q; for (const fxs of [state.fx, ...state.layers.flatMap(x => [x.fx, { mix: x.mix }, { mask: x.mask }])]) for (const v of Object.values(fxs)) for (const [key, arr] of Object.entries(v?.keys || {})) { const at = arr.indexOf(L); if (at >= 0) removeKey(v, key, L[0]); } buildEffects(); changed(); status('Keyframe deleted'); };
        m.append(del);
        document.body.append(m);
        const r = m.getBoundingClientRect();
        m.style.left = Math.min(innerWidth - r.width - 6, ev.clientX) + 'px'; m.style.top = Math.min(innerHeight - r.height - 6, ev.clientY) + 'px';
        m.querySelector('button').focus();
        const close = e => { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('pointerdown', close, true); } };
        document.addEventListener('pointerdown', close, true);
        m.addEventListener('keydown', e => { if (e.key === 'Escape') m.remove(); });
    }
    function selectRow(label, control) {
        const row = el('div', 'ec-row ec-prop plain'), props = el('div', 'props');
        props.append(el('span', 'stopwatch'), el('span', 'prop-name', label), control);
        row.append(props, el('div', 'lane'));
        return row;
    }
    function buildEffects() {
        const list = $('fx-list'), L = curLayer(), fxs = targetFx();
        list.replaceChildren();
        const shown = EFFECTS.filter(e => (fxs[e.id].applied || fxs[e.id].on) && !(L && e.always));
        $('ec-empty').hidden = shown.some(e => !e.always);
        $('ec-empty').textContent = L ? 'This adjustment layer has no effects yet. Press Add (A) to pick a look or effect for it.' : 'Press Add (A) to pick a look or effect. Each one is previewed on this frame.';
        $('ec-src').textContent = L ? L.name + ' · ' + (state.clip ? timecode(L.start, state.clip.fps) + ' to ' + timecode(L.end, state.clip.fps) : '') : 'Clip · ' + (state.clip?.name || 'no clip');
        $('panel-ec').style.setProperty('--ls', L && state.clip ? 'calc(6px + (100% - 12px) * ' + (L.start / Math.max(1, lastFrame())) + ')' : '0px');
        $('panel-ec').style.setProperty('--le', L && state.clip ? 'calc(6px + (100% - 12px) * ' + (L.end / Math.max(1, lastFrame())) + ')' : '100%');
        if (L) list.append(opacityBlock(L));
        for (const e of shown) {
            const v = fxs[e.id], open = state.open.has(e.id);
            const box = el('div', 'ec-fx' + (open ? ' open' : '') + (v.on ? ' live' : '') + (state.selectedFx === e.id ? ' selected' : ''));
            box.dataset.id = e.id;
            const head = el('div', 'ec-row fx-title'), props = el('div', 'props');
            const tw = el('button', 'twirl'); tw.type = 'button'; tw.innerHTML = ICON.twirl; tw.setAttribute('aria-expanded', String(open)); tw.setAttribute('aria-label', (open ? 'Collapse ' : 'Expand ') + e.name);
            const fxb = el('button', 'fxtoggle', 'fx'); fxb.type = 'button'; fxb.setAttribute('aria-pressed', String(v.on)); fxb.disabled = !!e.always;
            fxb.title = v.on ? 'Bypass ' + e.name : 'Turn ' + e.name + ' back on'; fxb.setAttribute('aria-label', fxb.title);
            const nm = el('button', 'fx-name', e.name); nm.type = 'button'; nm.title = e.detail;
            props.append(tw, fxb, nm);
            const rs = el('button', 'iconbtn'); rs.type = 'button'; rs.innerHTML = ICON.reset; rs.title = 'Reset ' + e.name; rs.setAttribute('aria-label', rs.title); props.append(rs);
            if (!e.always) { const rm = el('button', 'iconbtn'); rm.type = 'button'; rm.innerHTML = ICON.remove; rm.title = 'Remove ' + e.name + ' (Delete)'; rm.setAttribute('aria-label', rm.title); rm.onclick = () => removeEffect(e.id); props.append(rm); }
            head.append(props, el('div', 'lane'));
            const toggleOpen = () => { state.open.has(e.id) ? state.open.delete(e.id) : state.open.add(e.id); box.classList.toggle('open'); tw.setAttribute('aria-expanded', String(state.open.has(e.id))); };
            tw.onclick = toggleOpen;
            nm.onclick = () => { state.selectedFx = e.id; for (const b of list.querySelectorAll('.ec-fx')) b.classList.toggle('selected', b === box); };
            nm.ondblclick = toggleOpen;
            fxb.onclick = () => { v.on = !v.on; buildEffects(); markStarts(); changed(); status(e.name + (v.on ? ' on' : ' bypassed')); };
            rs.onclick = () => resetEffect(e.id);
            const body = el('div', 'ec-body');
            const det = el('p', 'ec-detail clamp', e.detail); det.title = 'Click to read more'; det.onclick = () => det.classList.toggle('clamp'); body.append(det);
            if (FX_PRESETS[e.id]) body.append(selectRow('Preset', fxPresetSelect(e, v)));
            if (e.place) {
                const b = el('button', 'pp-btn', 'Place centre on the monitor'); b.type = 'button';
                b.onclick = () => { state.picking = e.id; state.pickFx = fxs; document.body.classList.add('picking'); status('Click the Program monitor where the centre should be.'); };
                body.append(selectRow('Centre', b));
            }
            if (e.needs === 'depth') {
                if (!hasDepth()) { const b = el('button', 'pp-btn', 'Estimate depth from the video'); b.type = 'button'; b.onclick = () => { showTab('passes'); estimateDepth(); }; body.append(selectRow('Needs depth', b)); }
                else { const b = el('button', 'pp-btn', 'Pick focus on the monitor'); b.type = 'button'; b.onclick = () => { state.picking = 'focus'; document.body.classList.add('picking'); status('Click the Program monitor where focus should land.'); }; body.append(selectRow('Focus', b)); }
            }
            for (const [key, options] of Object.entries(e.choices || {})) {
                if (key === 'follow' && !hasGroupA()) continue;   // needs group A: Blender passes or a tracked subject
                // More than two options, or long names: a dropdown, as in Premiere's Effect Controls.
                if (options.length > 2 || options.some(o => o[1].length > 14)) {
                    const sel = el('select'); sel.setAttribute('aria-label', e.name + ' ' + (CHOICE_LABELS[key] || key));
                    for (const [val, text] of options) { const o = el('option', '', text); o.value = val; sel.append(o); }
                    sel.value = v[key] ?? options[0][0];
                    sel.onchange = () => { v[key] = sel.value; markStarts(); if (v.on) changed(); };
                    body.append(selectRow(CHOICE_LABELS[key] || key[0].toUpperCase() + key.slice(1), sel));
                    continue;
                }
                const chips = el('span', 'ec-chips'); chips.setAttribute('role', 'group');
                for (const [val, text] of options) {
                    const b = el('button', '', text); b.type = 'button'; b.setAttribute('aria-pressed', String(v[key] === val));
                    b.onclick = () => { v[key] = val; for (const x of chips.children) x.setAttribute('aria-pressed', String(x === b)); markStarts(); if (v.on) changed(); };
                    chips.append(b);
                }
                body.append(selectRow(CHOICE_LABELS[key] || key[0].toUpperCase() + key.slice(1), chips));
            }
            if (e.id === 'lut') {
                const sel = el('select'); sel.setAttribute('aria-label', 'LUT');
                const none = el('option', '', state.luts.size ? 'Choose a LUT…' : 'No LUTs loaded'); none.value = ''; sel.append(none);
                const groups = [['Film prints (spektrafilm)', [...state.luts].filter(([, L]) => L.bundled)], ['Loaded', [...state.luts].filter(([, L]) => !L.bundled)]];
                for (const [label, items] of groups) { if (!items.length) continue; const og = el('optgroup'); og.label = label; for (const [id, L] of items) { const o = el('option', '', L.name); o.value = id; og.append(o); } sel.append(og); }
                sel.value = state.luts.has(v.lutId) ? v.lutId : '';
                sel.onchange = () => { v.lutId = sel.value || null; changed(); };
                const load = el('button', 'pp-btn', 'Load .cube…'); load.type = 'button'; load.onclick = () => $('lut-input').click();
                const wrap = el('span', 'ec-chips'); wrap.append(sel, load);
                body.append(selectRow('LUT', wrap));
            }
            // The first three settings stay in view; the rest, the drive and Where fold into More settings.
            const moreRows = [];
            e.params.forEach(([key, text, min, max, , fmt], i) => { const r = propRow(e, v, key, text, min, max, fmt); if (i < 3 || e.params.length <= 4) body.append(r); else moreRows.push(r); });
            if (!e.noDrive) {
                const sel = el('select'); sel.setAttribute('aria-label', e.name + ' driven by');
                for (const [val, text] of DRIVES) { const o = el('option', '', text); o.value = val; sel.append(o); }
                sel.value = v.drive;
                const amt = propRow(e, v, 'driveAmount', 'Drive amount', 0, 100, pct);
                amt.hidden = v.drive === 'none';
                sel.onchange = () => { v.drive = sel.value; amt.hidden = v.drive === 'none'; markStarts(); if (v.on) changed(); };
                moreRows.push(selectRow('Driven by', sel), amt);
            }
            if (!e.noDrive || e.where) {
                const groups = usedGroups();
                if (groups.length) {
                    const ws = el('select'); ws.setAttribute('aria-label', e.name + ' where');
                    for (const [val, text] of [['all', 'Whole frame'], ...groups.flatMap(G => [['in' + G, G === 'A' ? 'Only ' + groupAName(true).replace(/^G/, 'g').replace(/^T/, 'the t') : 'Only group ' + G], ['out' + G, G === 'A' ? groupAName(false) : 'All but group ' + G]])]) { const o = el('option', '', text); o.value = val; ws.append(o); }
                    ws.value = groups.some(G => v.where === 'in' + G || v.where === 'out' + G) ? v.where : 'all';
                    ws.onchange = () => { v.where = ws.value; if (v.on) changed(); };
                    moreRows.push(selectRow('Where', ws));
                }
            }
            if (moreRows.length) {
                const more = el('details', 'ec-more'), sum = el('summary', '', 'More settings (' + moreRows.length + ')');
                more.open = state.moreOpen?.has(e.id) || false;
                more.ontoggle = () => { (state.moreOpen ||= new Set())[more.open ? 'add' : 'delete'](e.id); };
                more.append(sum, ...moreRows); body.append(more);
            }
            body.append(det);
            box.append(head, body);
            list.append(box);
        }
        window.dispatchEvent(new CustomEvent('morph:effects'));
        drawTree();
        drawKeyMarks();
        drawMaskOverlay();
    }
    function refreshKeyed() { for (const r of document.querySelectorAll('.ec-prop')) r._sync?.(); }
    function redrawLanes() { for (const r of document.querySelectorAll('.ec-prop')) r._lane?.(); }

    // ---------- Effects bin ----------
    let currentStart = '';
    // The preset whose values match the effect now, or '' (Custom).
    function matchingPreset(id, v) {
        return (FX_PRESETS[id] || []).find(([, p]) => Object.entries(p).every(([k, x]) => (v.keys?.[k]?.length ? keyedValue(v, k, state.index) : v[k]) === x))?.[0] || '';
    }
    function fxPresetSelect(e, v) {
        const sel = el('select'); sel.setAttribute('aria-label', e.name + ' preset');
        const custom = el('option', '', 'Custom'); custom.value = ''; sel.append(custom);
        for (const [name] of FX_PRESETS[e.id]) { const o = el('option', '', name); o.value = name; sel.append(o); }
        sel.value = matchingPreset(e.id, v);
        sel.onchange = () => {
            const p = FX_PRESETS[e.id].find(x => x[0] === sel.value); if (!p) return;
            // Animated properties keep their animation: the preset sets a key at the playhead instead.
            for (const [k, x] of Object.entries(p[1])) { if (v.keys?.[k]?.length) setKey(v, k, state.index, x); else v[k] = x; }
            markStarts(); buildEffects(); if (v.on) changed();
            status(e.name + ': ' + p[0]);
        };
        return sel;
    }
    // A layered preset: replaces the clip's effects and any layers an earlier layered preset made; your own layers stay.
    function applyLayered(name, b) {
        if (!state.clip) { report('Import a clip or image first.'); return; }
        const P = LAYERED[name], subj = hasGroupA();
        const fresh = defaults();
        for (const [id, vals] of Object.entries(P.clip)) { Object.assign(fresh[id], vals); fresh[id].applied = fresh[id].on || fresh[id].applied; }
        if (fresh.field.follow === 'A' && !subj) fresh.field.follow = 'keys';
        state.fx = fresh;
        for (const L of state.layers.filter(x => x.fromPreset)) dropLayerEngine(L.id);
        state.layers = state.layers.filter(x => !x.fromPreset);
        const n = lastFrame(), ranged = state.inPoint !== null || state.outPoint !== null;
        const start = ranged ? state.inPoint ?? 0 : 0, end = ranged ? state.outPoint ?? n : n;
        for (const spec of P.layers) {
            const L = { id: 'L' + (++state.layerSeq), name: spec.name, start, end: Math.max(start + 1, end), visible: true, fromPreset: name, fx: defaults(),
                mix: { opacity: spec.opacity ?? 100, blend: spec.blend || 'normal', keys: {} }, mask: newMask() };
            for (const [id, vals] of Object.entries(spec.fx)) { Object.assign(L.fx[id], vals); L.fx[id].applied = L.fx[id].on || L.fx[id].applied; }
            if (spec.mask === 'inA' || spec.mask === 'outA') {
                if (subj) L.mask.type = spec.mask;
                else Object.assign(L.mask, { type: 'ellipse', x: 50, y: 50, w: 45, h: 60, feather: 35, invert: spec.mask === 'outA' });
            }
            state.layers.push(L);
        }
        state.target = null; state.open = new Set(Object.keys(P.clip));
        buildEffects(); markStarts(); b?.setAttribute('aria-pressed', 'true'); showTab('ec'); changed();
        const masked = P.layers.some(l => l.mask === 'inA' || l.mask === 'outA');
        status('Layered preset ' + name + ': ' + P.layers.length + (P.layers.length === 1 ? ' layer' : ' layers') + ' over the clip' + (masked && !subj ? '. No subject yet, so the layers use a soft ellipse; track the subject (Subject & sound) to fit them to it.' : '.'));
    }
    function markStarts() { currentStart = ''; for (const b of [...$('starts').children, ...$('layered').children]) b.setAttribute('aria-pressed', 'false'); }
    function applyStart(name, b) {
        const fresh = defaults();
        for (const [id, vals] of Object.entries(STARTS[name])) { Object.assign(fresh[id], vals); fresh[id].applied = fresh[id].on || fresh[id].applied; }
        if (curLayer()) curLayer().fx = fresh; else state.fx = fresh;
        state.open = new Set(Object.keys(STARTS[name]).filter(id => fresh[id].on));
        buildEffects(); markStarts(); currentStart = name; b?.setAttribute('aria-pressed', 'true'); showTab('ec'); changed();
        status(name === 'Clean' ? 'All effects removed from ' + targetName() : 'Preset ' + name + ' applied to ' + targetName());
    }
    function buildStarts() {
        const lbox = $('layered');
        for (const [name, P] of Object.entries(LAYERED)) {
            const b = el('button', 'tree-item preset'); b.type = 'button'; b.setAttribute('aria-pressed', 'false');
            b.innerHTML = '<span class="fx-ico">fx</span>'; b.append(el('span', '', name));
            b.title = name + ': ' + P.detail + ' (double-click to apply; replaces the clip’s effects and adds ' + P.layers.length + (P.layers.length === 1 ? ' adjustment layer' : ' adjustment layers') + ')';
            b.dataset.search = (name + ' ' + P.detail).toLowerCase();
            b.ondblclick = () => applyLayered(name, b);
            b.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); applyLayered(name, b); } };
            lbox.append(b);
        }
        const box = $('starts');
        for (const name of Object.keys(STARTS)) {
            const b = el('button', 'tree-item preset'); b.type = 'button'; b.setAttribute('aria-pressed', 'false');
            b.innerHTML = '<span class="fx-ico">fx</span>'; b.append(el('span', '', name));
            b.title = name === 'Clean' ? 'Remove every effect (double-click)' : 'Preset: ' + name + ' (double-click to apply, replaces the current effects)';
            b.dataset.search = name.toLowerCase();
            b.ondblclick = () => applyStart(name, b);
            b.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); applyStart(name, b); } };
            box.append(b);
        }
    }
    function drawTree() {
        const box = $('fx-folders'), q = ($('fx-search').value || '').trim().toLowerCase();
        const was = new Set([...box.querySelectorAll('details')].filter(d => d.open).map(d => d.dataset.stage));
        const first = !box.childElementCount;
        box.replaceChildren();
        const stages = [...new Set(EFFECTS.filter(e => !e.always).map(e => e.stage))];
        let any = false;
        for (const stage of stages) {
            const items = EFFECTS.filter(e => !e.always && e.stage === stage && (!q || (e.name + ' ' + e.detail + ' ' + stage).toLowerCase().includes(q)));
            if (!items.length) continue;
            any = true;
            const d = el('details'); d.dataset.stage = stage; d.open = q ? true : first || was.has(stage);
            const sm = el('summary'); sm.innerHTML = '<span class="folder-ico"></span>'; sm.append(el('span', '', stage)); d.append(sm);
            for (const e of items) {
                const v = targetFx()[e.id], b = el('button', 'tree-item' + (v.applied ? ' applied' : '')); b.type = 'button';
                b.innerHTML = '<span class="fx-ico">fx</span>'; b.append(el('span', '', e.name));
                b.title = e.detail + '\n\nDouble-click to apply, or drag onto the clip.';
                b.draggable = true;
                b.ondragstart = ev => { ev.dataTransfer.setData('text/x-torus-fx', e.id); ev.dataTransfer.effectAllowed = 'copy'; };
                b.ondblclick = () => applyEffect(e.id);
                b.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); applyEffect(e.id); } };
                d.append(b);
            }
            box.append(d);
        }
        if (!any) box.append(el('p', 'nomatch', 'No effects match “' + q + '”.'));
        for (const b of [...$('starts').children, ...$('layered').children]) b.hidden = !!q && !b.dataset.search.includes(q);
    }
    $('fx-search').oninput = drawTree;
    // Effects dragged from the bin apply where they land: the clip, the monitor or Effect Controls.
    for (const target of [$('clip-bar'), $('stage'), $('fx-list'), $('panel-ec')]) {
        target.addEventListener('dragover', ev => { if (ev.dataTransfer.types.includes('text/x-torus-fx')) { ev.preventDefault(); ev.stopPropagation(); ev.dataTransfer.dropEffect = 'copy'; $('clip-bar').classList.add('drop'); } });
        target.addEventListener('dragleave', () => $('clip-bar').classList.remove('drop'));
        target.addEventListener('drop', ev => { const id = ev.dataTransfer.getData('text/x-torus-fx'); if (!id) return; ev.preventDefault(); ev.stopPropagation(); $('clip-bar').classList.remove('drop'); document.body.classList.remove('dragging'); if (target === $('clip-bar')) state.target = null; applyEffect(id); });
    }

    // ---------- Project bin ----------
    let thumb = null;
    async function drawBin(newClip) {
        const box = $('bin');
        if (newClip && state.clip) { try { thumb = await state.clip.frame(Math.min(state.clip.count - 1, Math.floor(state.clip.count / 3)), 128, Math.round(128 * state.clip.H0 / state.clip.W0)); } catch { thumb = null; } }
        box.replaceChildren();
        const item = (icon, name, meta) => { const r = el('div', 'bin-item'), t = el('div', 'thumb'); if (icon instanceof HTMLCanvasElement) t.append(icon); else t.textContent = icon; const m = el('div'); m.append(el('b', '', name), el('span', '', meta)); r.append(t, m); box.append(r); };
        if (state.clip) { const c = state.clip; item(thumb || 'clip', c.name, c.W0 + ' × ' + c.H0 + ' · ' + (+c.fps.toFixed(3)) + ' fps · ' + timecode(c.count, c.fps) + (c.kind === 'frames' ? ' · frames' : '')); }
        if (state.look) item('look', state.look.name, 'Texture Lab look · ' + state.look.layers.length + ' layers');
        const own = [...state.luts.values()].filter(L => !L.bundled);
        if (own.length) item('LUT', own.length === 1 ? own[0].name : own.length + ' LUTs', '3D LUT' + (own.length > 1 ? 's' : '') + ' · ' + own.map(L => L.size + '³').join(', '));
        if (state.depthAI) item('depth', 'Depth (estimated)', state.depthAI.z.length + ' frames · Video Depth Anything · ' + state.depthAI.backend);
        if (state.passes) item('EXR', 'Blender passes', state.passes.files.length + ' frames' + (state.passes.crypto ? ' · ' + Object.keys(state.passes.manifest).length + ' objects' : ''));
        if (!box.childElementCount) box.append(el('p', 'hint', 'Nothing imported yet.'));
    }

    // ---------- timeline ----------
    function workArea() {
        const n = lastFrame();
        let a = state.inPoint ?? state.index, b = state.outPoint ?? Math.min(n, a + Math.round((state.clip?.fps || 24) * 2) - 1);
        if (b <= a) b = Math.min(n, a + 1);
        if (b <= a) a = Math.max(0, b - 1);
        return [a, b];
    }
    function exportRange() {
        if ($('range').value === 'frame') return [state.index, state.index];
        if ($('range').value === 'preview' && (state.inPoint !== null || state.outPoint !== null)) return [state.inPoint ?? 0, state.outPoint ?? lastFrame()];
        if ($('range').value === 'preview' && state.preview) return [state.preview.start, state.preview.start + state.preview.frames.length - 1];
        return [0, lastFrame()];
    }
    function drawTicks() {
        const box = $('ticks'); box.replaceChildren();
        if (!state.clip) return;
        const n = lastFrame(), fps = Math.max(1, Math.round(state.clip.fps)), w = box.clientWidth || 600;
        const steps = [1, 2, 5, 10, fps / 2, fps, 2 * fps, 5 * fps, 10 * fps, 30 * fps, 60 * fps].filter(x => x >= 1).sort((a, b) => a - b);
        const major = steps.find(s => w * s / Math.max(1, n) >= 96) || steps[steps.length - 1];
        const minor = steps.slice().reverse().find(s => s < major && major % s === 0 && w * s / Math.max(1, n) >= 7);
        if (minor) for (let f = 0; f <= n; f += minor) { if (f % major) { const t = el('i'); t.style.left = (100 * f / Math.max(1, n)) + '%'; box.append(t); } }
        for (let f = 0; f <= n; f += major) {
            const t = el('i', 'major'); t.style.left = (100 * f / Math.max(1, n)) + '%';
            const lab = el('b', '', timecode(f, state.clip.fps)); lab.style.left = (100 * f / Math.max(1, n)) + '%';
            box.append(t); if (f < n - major * 0.4 || f === 0) box.append(lab);
        }
    }
    function drawInOut() {
        const n = lastFrame(), has = !!state.clip && (state.inPoint !== null || state.outPoint !== null);
        for (const [box, pad] of [[$('inout'), 8], [$('ec-inout'), 6]]) {
            if (!box) continue;
            box.hidden = !has;
            if (!has) continue;
            const a = state.inPoint ?? 0, b = state.outPoint ?? n;
            box.style.left = 'calc(' + pad + 'px + (100% - ' + 2 * pad + 'px) * ' + (n ? a / n : 0) + ')';
            box.style.width = 'calc((100% - ' + 2 * pad + 'px) * ' + (n ? (b - a) / n : 0) + ')';
        }
    }
    function drawRenderBar(start, upTo) {
        const n = lastFrame(), band = $('preview-band'), p = state.preview, active = !!state.clip && (EFFECTS.some(e => !e.always && state.fx[e.id].on) || !!state.look || state.layers.some(L => L.visible && EFFECTS.some(e => !e.always && L.fx[e.id].on)));
        $('unrendered').hidden = !active;
        const a = p ? p.start : start, b = p ? p.start + p.frames.length - 1 : upTo;
        band.hidden = !(n && a !== undefined && b !== undefined && b >= a);
        if (!band.hidden) { band.style.left = (100 * a / n) + '%'; band.style.width = (100 * Math.max(1, b - a) / n) + '%'; }
    }
    function drawKeyMarks() {
        const box = $('key-marks'), n = lastFrame();
        box.replaceChildren();
        const frames = new Set();
        for (const fxs of [state.fx, ...state.layers.filter(L => L.visible).map(L => L.fx)]) for (const v of Object.values(fxs)) if (v.on) for (const k of Object.values(v.keys || {})) for (const [f] of k) frames.add(f);
        for (const L of state.layers) { for (const [f] of L.mix.keys?.opacity || []) frames.add(f); if (L.mask?.pathKeys?.length <= 60) for (const [f] of L.mask.pathKeys) frames.add(f); }
        if (n) for (const f of frames) { const i = el('i'); i.style.left = (100 * f / n) + '%'; box.append(i); }
        drawTicks(); drawInOut(); drawRenderBar(); redrawLanes(); drawTracks();
        movePlayhead(state.index || 0);
    }
    function movePlayhead(i) {
        const n = lastFrame(), p = n ? i / n : 0;
        $('tl-area').style.setProperty('--p', p);
        $('panel-ec').style.setProperty('--ph', 'calc(6px + (100% - 12px) * ' + p + ')');
    }
    // Dragging on the ruler or the clip moves the playhead, as in Premiere.
    for (const target of [$('tl-ruler'), $('ec-ruler')]) {
        const box = target;
        let down = false;
        target.addEventListener('pointerdown', ev => { if (!state.clip || ev.button) return; down = true; target.setPointerCapture(ev.pointerId); ev.preventDefault(); go(frameAt(ev, box)); });
        target.addEventListener('pointermove', ev => { if (down) go(frameAt(ev, box)); });
        target.addEventListener('pointerup', () => { down = false; });
    }
    $('ec-ruler').innerHTML = '<div class="inout" id="ec-inout" hidden></div>';
    new ResizeObserver(() => drawTicks()).observe($('tl-ruler'));
    function markIn() { if (!state.clip) return; state.inPoint = state.index; if (state.outPoint !== null && state.outPoint <= state.inPoint) state.outPoint = null; drawInOut(); estimate(); status('In: ' + timecode(state.index, state.clip.fps)); }
    function markOut() { if (!state.clip) return; state.outPoint = state.index; if (state.inPoint !== null && state.inPoint >= state.outPoint) state.inPoint = null; drawInOut(); estimate(); status('Out: ' + timecode(state.index, state.clip.fps)); }
    function clearInOut() { state.inPoint = state.outPoint = null; drawInOut(); estimate(); status('In and Out cleared'); }

    // ---------- adjustment layers: timeline, selection, editing ----------
    function setTarget(id, quiet) {
        state.target = id && state.layers.some(L => L.id === id) ? id : null;
        state.selectedFx = null; state.selKey = null;
        if (state.penDrawing && state.penDrawing !== state.target) { const P = state.layers.find(x => x.id === state.penDrawing); if (P && !P.mask.closed) { P.mask.pts = []; P.mask.type = 'none'; } state.penDrawing = null; }
        buildEffects(); showTab('ec');
        if (!quiet) status(state.target ? curLayer().name + ' selected: effects you add go on this layer.' : 'Clip selected: effects you add go on the clip.');
    }
    function addLayer(withFx) {
        if (!state.clip) return;
        const n = lastFrame(), fresh = state.inPoint !== null || state.outPoint !== null;
        const start = fresh ? state.inPoint ?? 0 : 0, end = fresh ? state.outPoint ?? n : n;
        const L = { id: 'L' + (++state.layerSeq), name: 'Adjustment Layer ' + state.layerSeq, start, end: Math.max(start + 1, end), visible: true, fx: defaults(), mix: { opacity: 100, blend: 'normal', keys: {} }, mask: newMask() };
        state.layers.push(L);
        state.target = L.id;
        if (withFx) { L.fx[withFx].on = L.fx[withFx].applied = true; state.open.add(withFx); }
        buildEffects(); showTab('ec'); changed();
        status(L.name + ' added' + (withFx ? ' with ' + EFFECTS.find(e => e.id === withFx).name : '') + '. It affects everything below it from ' + timecode(L.start, state.clip.fps) + ' to ' + timecode(L.end, state.clip.fps) + '. Drag it to move, drag its ends to trim.');
        return L;
    }
    function removeLayer(id) {
        const L = state.layers.find(x => x.id === id);
        if (!L) return;
        state.layers = state.layers.filter(x => x !== L); dropLayerEngine(id);
        if (state.target === id) state.target = null;
        buildEffects(); changed();
        status(L.name + ' deleted');
    }
    // Opacity, Premiere's fixed effect on every layer: keyframe it for fades.
    function opacityBlock(L) {
        const box = el('div', 'ec-fx open live'), head = el('div', 'ec-row fx-title'), props = el('div', 'props');
        const tw = el('span', 'twirl'); tw.innerHTML = ICON.twirl;
        props.append(tw, el('span', 'fxtoggle on', 'fx'), el('span', 'fx-name', 'Opacity'));
        const del = el('button', 'iconbtn'); del.type = 'button'; del.innerHTML = ICON.remove; del.title = 'Delete ' + L.name; del.setAttribute('aria-label', del.title); del.onclick = () => removeLayer(L.id);
        props.append(del);
        head.append(props, el('div', 'lane'));
        const body = el('div', 'ec-body');
        L.mask ||= newMask();
        const M = L.mask, eM = { id: 'mask', name: 'Mask' };
        // Mask: where this layer's effects reach. Ellipse works on any clip; group A needs Blender passes.
        const ms = el('select'); ms.setAttribute('aria-label', 'Mask');
        const opts = [['none', 'None (whole frame)'], ['ellipse', 'Ellipse'], ['pen', 'Pen (free draw)']].concat(hasGroupA() ? [['inA', groupAName(true)], ['outA', groupAName(false)]] : []);
        for (const [v, t] of opts) { const o = el('option', '', t); o.value = v; ms.append(o); }
        ms.value = opts.some(o => o[0] === M.type) ? M.type : 'none';
        ms.onchange = () => { M.type = ms.value; if (M.type === 'pen' && !(M.pts?.length || M.pathKeys?.length)) startPen(L); buildEffects(); changed(); };
        body.append(selectRow('Mask', ms));
        if (M.type !== 'none') {
            if (M.type === 'ellipse') {
                const place = el('button', 'pp-btn', 'Drag it on the monitor'); place.type = 'button'; place.title = 'The ellipse is drawn on the Program monitor while this layer is selected: drag inside it to move it, drag its edge to resize.';
                place.onclick = () => status('Drag inside the ellipse on the monitor to move it; drag its edge to resize. Turn on a stopwatch to animate it.');
                body.append(selectRow('Ellipse', place));
                for (const [key, text, min, max, fmt] of [['x', 'Centre across', 0, 100, pct], ['y', 'Centre down', 0, 100, pct], ['w', 'Width', 1, 200, pct], ['h', 'Height', 1, 200, pct]]) body.append(propRow(eM, M, key, text, min, max, fmt));
            }
            if (M.type === 'pen') {
                const redraw = el('button', 'pp-btn', state.penDrawing === L.id ? 'Drawing: click on the monitor' : 'Draw again'); redraw.type = 'button';
                redraw.title = 'Click to add points, drag while clicking for a curve, click the first point (or press Enter) to close. Esc cancels.';
                redraw.onclick = () => { startPen(L); buildEffects(); };
                body.append(selectRow('Pen', redraw), pathRow(L));
                body.append(propRow(eM, M, 'expand', 'Expansion', -100, 100, v => (v > 0 ? '+' : '') + v));
            }
            if (M.type === 'pen' || M.type === 'ellipse') {
                const tb = el('span', 'ec-chips');
                const back = el('button', '', '◀ Track backward'), fwd = el('button', '', 'Track forward ▶');
                back.type = fwd.type = 'button';
                back.title = 'Follow the subject under the mask back to the layer’s start, keying the mask every frame';
                fwd.title = 'Follow the subject under the mask to the layer’s end, keying the mask every frame';
                back.onclick = () => trackMask(L, -1); fwd.onclick = () => trackMask(L, 1);
                tb.append(back, fwd);
                body.append(selectRow('Track mask', tb));
            }
            body.append(propRow(eM, M, 'feather', 'Feather', 0, 100, pct));
            const inv = el('input'); inv.type = 'checkbox'; inv.checked = !!M.invert; inv.setAttribute('aria-label', 'Invert mask');
            inv.onchange = () => { M.invert = inv.checked; changed(); };
            body.append(selectRow('Inverted', inv));
        }
        body.append(propRow({ id: 'opacity', name: 'Opacity' }, L.mix, 'opacity', 'Opacity', 0, 100, pct));
        const bs = el('select'); bs.setAttribute('aria-label', 'Blend mode');
        for (const [v, t] of BLEND_NAMES) { const o = el('option', '', t); o.value = v; bs.append(o); }
        bs.value = L.mix.blend || 'normal';
        bs.onchange = () => { L.mix.blend = bs.value; changed(); };
        body.append(selectRow('Blend mode', bs));
        box.append(head, body);
        return box;
    }
    function drawTracks() {
        queueMicrotask(() => window.dispatchEvent(new CustomEvent('morph:layers')));
        const heads = $('layer-heads'), lanes = $('layer-tracks'), n = lastFrame();
        heads.replaceChildren(); lanes.replaceChildren();
        $('clip-bar').classList.toggle('selected', !!state.clip && !state.target);
        [...state.layers].reverse().forEach(L => {
            const idx = state.layers.indexOf(L) + 2;
            const h = el('div', 'trackhead');
            const eye = el('button', 'eye'); eye.type = 'button'; eye.setAttribute('aria-pressed', String(L.visible));
            eye.innerHTML = L.visible ? '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6A17 17 0 0 0 2 12s4 7 10 7a9.6 9.6 0 0 0 4.4-1.1"/></svg>';
            eye.title = (L.visible ? 'Hide ' : 'Show ') + 'track V' + idx; eye.setAttribute('aria-label', eye.title);
            eye.onclick = () => { L.visible = !L.visible; changed(); };
            h.append(el('b', '', 'V' + idx), eye);
            heads.append(h);
            const track = el('div', 'track');
            const bar = el('div', 'clipbar adjust' + (state.target === L.id ? ' selected' : '') + (L.visible ? '' : ' off'));
            bar.tabIndex = 0; bar.setAttribute('role', 'button'); bar.setAttribute('aria-label', L.name + ': select to edit its effects');
            bar.style.left = 'calc(8px + (100% - 16px) * ' + (n ? L.start / n : 0) + ')';
            bar.style.width = 'calc((100% - 16px) * ' + (n ? (L.end - L.start) / n : 1) + ')';
            const count = EFFECTS.filter(e => !e.always && L.fx[e.id].on).length;
            const badge = el('b', 'fxbadge' + (count ? ' on' : ''), 'fx'); badge.title = count ? count + ' effects' : 'No effects yet';
            const name = el('span', 'barname', L.name);
            const hl = el('i', 'trim l'), hr = el('i', 'trim r');
            hl.title = 'Drag to trim the start'; hr.title = 'Drag to trim the end';
            bar.append(hl, badge, name, hr);
            if (L.mix.keys?.opacity?.length || L.mix.opacity < 100) { const op = el('span', 'barop', Math.round(keyedValue(L.mix, 'opacity', state.index)) + '%'); op.title = 'Opacity at the playhead'; bar.append(op); }
            // Click selects; drag the body to move; drag an end to trim; double-click the name to rename.
            let drag = null;
            bar.onpointerdown = ev => {
                if (ev.button) return;
                ev.preventDefault(); ev.stopPropagation();
                bar.setPointerCapture(ev.pointerId);
                const mode = ev.target === hl ? 'l' : ev.target === hr ? 'r' : 'move';
                drag = { mode, f0: frameAt(ev, $('tl-ruler')), s: L.start, e: L.end, moved: false, retarget: state.target !== L.id };
                // Select now without rebuilding the timeline under the pointer; Effect Controls follows on release.
                state.target = L.id;
                for (const o of document.querySelectorAll('#tl-area .clipbar')) o.classList.toggle('selected', o === bar);
                $('panel-timeline').classList.add('focused'); focusedPanel?.classList.remove('focused'); focusedPanel = $('panel-timeline');
            };
            bar.onpointermove = ev => {
                if (!drag) return;
                const d = frameAt(ev, $('tl-ruler')) - drag.f0;
                if (!d && !drag.moved) return;
                drag.moved = true;
                if (drag.mode === 'move') { const len = drag.e - drag.s, s0 = Math.max(0, Math.min(n - len, drag.s + d)); L.start = s0; L.end = s0 + len; }
                else if (drag.mode === 'l') L.start = Math.max(0, Math.min(L.end - 1, drag.s + d));
                else L.end = Math.min(n, Math.max(L.start + 1, drag.e + d));
                bar.style.left = 'calc(8px + (100% - 16px) * ' + (L.start / n) + ')';
                bar.style.width = 'calc((100% - 16px) * ' + ((L.end - L.start) / n) + ')';
                status(L.name + ': ' + timecode(L.start, state.clip.fps) + ' to ' + timecode(L.end, state.clip.fps));
            };
            bar.onpointerup = () => {
                if (!drag) return;
                const moved = drag.moved;
                const re = drag.retarget; drag = null;
                if (re) { state.selectedFx = null; state.selKey = null; showTab('ec'); }
                if (moved) { dropLayerEngine(L.id); buildEffects(); changed(); } else { buildEffects(); status(L.name + ' selected: effects you add go on this layer.'); }
            };
            name.ondblclick = ev => {
                ev.stopPropagation();
                const input = el('input'); input.type = 'text'; input.value = L.name; input.className = 'barname-input'; input.setAttribute('aria-label', 'Layer name');
                name.replaceWith(input); input.focus(); input.select();
                let done = false;
                const finish = ok => { if (done) return; done = true; if (ok && input.value.trim()) L.name = input.value.trim(); drawTracks(); buildEffects(); };
                input.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
                input.onblur = () => finish(true);
                input.onpointerdown = e => e.stopPropagation();
            };
            bar.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); setTarget(L.id); } };
            for (const t of [bar, track]) {
                t.addEventListener('dragover', ev => { if (ev.dataTransfer.types.includes('text/x-torus-fx')) { ev.preventDefault(); ev.stopPropagation(); bar.classList.add('drop'); } });
                t.addEventListener('dragleave', () => bar.classList.remove('drop'));
                t.addEventListener('drop', ev => { const id = ev.dataTransfer.getData('text/x-torus-fx'); if (!id) return; ev.preventDefault(); ev.stopPropagation(); bar.classList.remove('drop'); document.body.classList.remove('dragging'); state.target = L.id; applyEffect(id); });
            }
            track.append(bar);
            lanes.append(track);
        });
    }
    // "Mask Path": its own stopwatch, keyframe navigation and lane, like Premiere's.
    function pathRow(L) {
        const M = L.mask, row = el('div', 'ec-row ec-prop'), props = el('div', 'props'), lane = el('div', 'lane');
        const watch = el('button', 'stopwatch'); watch.type = 'button'; watch.innerHTML = ICON.watch;
        const nav = el('span', 'knav'), bPrev = el('button', 'prev'), bAdd = el('button', 'add'), bNext = el('button', 'next');
        for (const [b, ic, t] of [[bPrev, ICON.prev, 'Previous mask path keyframe'], [bAdd, ICON.key, 'Add/remove mask path keyframe'], [bNext, ICON.next, 'Next mask path keyframe']]) { b.type = 'button'; b.innerHTML = ic; b.title = t; b.setAttribute('aria-label', t); nav.append(b); }
        const info = el('span', 'scrubval static');
        props.append(watch, el('span', 'prop-name', 'Mask path'), info, nav);
        row.append(props, lane);
        const keys = () => M.pathKeys || (M.pathKeys = []);
        const sync = () => {
            const k = keys(), here = k.some(q => q[0] === state.index);
            info.textContent = pathAt(M, state.index).length + ' points' + (M.closed ? '' : ' (open)');
            watch.setAttribute('aria-pressed', String(k.length > 0)); watch.title = k.length ? 'Turn off mask path animation' : 'Animate the mask path'; watch.setAttribute('aria-label', watch.title);
            row.classList.toggle('animated', k.length > 0); bAdd.classList.toggle('here', here);
        };
        const draw = () => {
            lane.replaceChildren();
            const k = keys(); if (!k.length || !state.clip) { sync(); return; }
            if (k.length > 1) { const sp = el('i', 'kspan'); sp.style.left = along(k[0][0]); sp.style.width = 'calc((100% - 12px) * ' + ((k[k.length - 1][0] - k[0][0]) / Math.max(1, lastFrame())) + ')'; lane.append(sp); }
            const dense = k.length > 40;
            for (const [f] of k) { const d = el('button', 'kf' + (dense ? ' tick' : '')); d.type = 'button'; d.style.left = along(f); d.title = 'Mask path at ' + timecode(f, state.clip.fps); d.onclick = ev => { ev.stopPropagation(); go(f); }; lane.append(d); }
            sync();
        };
        lane.onclick = ev => { if (state.clip) go(frameAt(ev, lane)); };
        watch.onclick = () => { if (keys().length) { M.pts = pathAt(M, state.index).map(p => p.slice()); M.pathKeys = []; } else M.pathKeys = [[state.index, (M.pts || []).map(p => p.slice())]]; draw(); drawKeyMarks(); changed(); };
        bAdd.onclick = () => { const k = keys(), at = k.findIndex(q => q[0] === state.index); if (at >= 0) { if (k.length > 1) k.splice(at, 1); } else setPath(M, state.index, pathAt(M, state.index)); draw(); drawKeyMarks(); changed(); };
        bPrev.onclick = () => { const f = [...keys()].reverse().find(q => q[0] < state.index); if (f) go(f[0]); };
        bNext.onclick = () => { const f = keys().find(q => q[0] > state.index); if (f) go(f[0]); };
        row._sync = sync; row._lane = draw;
        draw();
        return row;
    }
    function startPen(L) {
        const M = L.mask;
        M.type = 'pen'; M.pts = []; M.closed = false; M.pathKeys = [];
        state.penDrawing = L.id;
        drawMaskOverlay();
        status('Pen: click on the Program monitor to add points; drag while clicking for a curve; click the first point or press Enter to close. Esc cancels.');
    }
    function closePen() {
        const L = curLayer(); if (!L || state.penDrawing !== L.id) return;
        if ((L.mask.pts || []).length < 3) { status('A mask needs at least three points.'); return; }
        L.mask.closed = true; state.penDrawing = null;
        buildEffects(); changed();
        status('Mask closed. Drag points to reshape, drag inside to move, double-click a point to make it smooth or sharp, right-click a point to delete it. Track forward follows the subject.');
    }
    // Follow the subject under a mask with optical flow: fit a similarity (move, scale, turn) to the motion inside the
    // mask from frame to frame, apply it to the mask, and key the mask on every frame. Like Premiere's mask tracking.
    async function trackMask(L, dir) {
        if (!state.clip || state.busy) return;
        const M = L.mask;
        if (M.type === 'pen' && (!M.closed || pathAt(M, state.index).length < 3)) { report('Draw and close the mask first.'); return; }
        const from = Math.max(L.start, Math.min(L.end, state.index)), to = dir > 0 ? L.end : L.start;
        if (from === to) { report('The playhead is at the ' + (dir > 0 ? 'end' : 'start') + ' of the layer. Move it to where tracking should begin.'); return; }
        stopPlayback(); setBusy(true, 'track');
        const fw = 320, fh = Math.max(16, Math.round(320 * state.clip.H0 / state.clip.W0));
        const c = T.canvas(fw, fh), g = T.context(c), mc = T.canvas(fw, fh), mg = T.context(mc);
        const grayAt = async i => { g.drawImage(await state.clip.frame(i, fw, fh), 0, 0, fw, fh); return M_.luminance(g.getImageData(0, 0, fw, fh).data, fw * fh); };
        let shape = M.type === 'pen' ? pathAt(M, from).map(p => p.slice()) : (() => { const r = resolveFx({ m: M }, from).m; return { x: r.x, y: r.y, w: r.w, h: r.h }; })();
        const key = (i, sh) => {
            if (M.type === 'pen') { if (!M.pathKeys?.length) M.pathKeys = [[from, pathAt(M, from).map(p => p.slice())]]; setPath(M, i, sh); }
            else for (const k of ['x', 'y', 'w', 'h']) setKey(M, k, i, Math.round(sh[k] * 10) / 10);
        };
        key(from, shape);
        let prev = await grayAt(from), done = 0, msg = '';
        const total = Math.abs(to - from);
        try {
            for (let i = from + dir; dir > 0 ? i <= to : i >= to; i += dir) {
                if (state.cancel) break;
                const cur = await grayAt(i), f = M_.flow(prev, cur, fw, fh);   // cur(x + f) ≈ prev(x): where each point went
                // Samples inside the mask (slightly shrunk, to stay on the subject rather than its edge).
                mg.setTransform(1, 0, 0, 1, 0, 0); mg.clearRect(0, 0, fw, fh); mg.fillStyle = '#fff';
                if (M.type === 'pen') mg.fill(new Path2D(pathD(shape, fw, fh, true)));
                else { mg.beginPath(); mg.ellipse(shape.x / 100 * fw, shape.y / 100 * fh, shape.w / 200 * fw, shape.h / 200 * fh, 0, 0, 2 * Math.PI); mg.fill(); }
                const md = mg.getImageData(0, 0, fw, fh).data, P = [], Q = [];
                const step = Math.max(1, Math.round(Math.sqrt(fw * fh / 1600)));
                for (let y = 0; y < fh; y += step) for (let x = 0; x < fw; x += step) { const p = y * fw + x; if (md[4 * p + 3] > 200) { P.push([x, y]); Q.push([x + f.u[p], y + f.v[p]]); } }
                let A = { s: 1, c: 1, sn: 0, tx: 0, ty: 0 };
                if (P.length >= 6) {
                    // Least-squares similarity (Umeyama), robust: refit once without the worst quarter of residuals.
                    const fit = (P, Q) => {
                        let mx = 0, my = 0, nx = 0, ny = 0; const n = P.length;
                        for (let j = 0; j < n; j++) { mx += P[j][0]; my += P[j][1]; nx += Q[j][0]; ny += Q[j][1]; }
                        mx /= n; my /= n; nx /= n; ny /= n;
                        let a = 0, b = 0, vv = 0;
                        for (let j = 0; j < n; j++) { const px = P[j][0] - mx, py = P[j][1] - my, qx = Q[j][0] - nx, qy = Q[j][1] - ny; a += px * qx + py * qy; b += px * qy - py * qx; vv += px * px + py * py; }
                        const sc = Math.hypot(a, b) / Math.max(1e-6, vv), th = Math.atan2(b, a);
                        const s = Math.max(0.9, Math.min(1.1, sc)), co = Math.cos(th) * s, sn = Math.sin(th) * s;
                        return { co, sn, tx: nx - (co * mx - sn * my), ty: ny - (sn * mx + co * my), s };
                    };
                    let F = fit(P, Q);
                    const res = P.map((p, j) => Math.hypot(F.co * p[0] - F.sn * p[1] + F.tx - Q[j][0], F.sn * p[0] + F.co * p[1] + F.ty - Q[j][1]));
                    const cut = [...res].sort((a, b) => a - b)[Math.floor(res.length * 0.75)];
                    const keep = res.map(r => r <= cut);
                    F = fit(P.filter((_, j) => keep[j]), Q.filter((_, j) => keep[j]));
                    A = F;
                } else if (P.length) { let tx = 0, ty = 0; for (let j = 0; j < P.length; j++) { tx += Q[j][0] - P[j][0]; ty += Q[j][1] - P[j][1]; } A = { co: 1, sn: 0, tx: tx / P.length, ty: ty / P.length, s: 1 }; }
                else A = { co: 1, sn: 0, tx: 0, ty: 0, s: 1 };
                const map = (x, y) => [(A.co * x / 100 * fw - A.sn * y / 100 * fh + A.tx) / fw * 100, (A.sn * x / 100 * fw + A.co * y / 100 * fh + A.ty) / fh * 100];
                if (M.type === 'pen') shape = shape.map(p => { const [x, y] = map(p[0], p[1]); return [x, y, p[2]]; });
                else { const [x, y] = map(shape.x, shape.y); shape = { x, y, w: shape.w * A.s, h: shape.h * A.s }; }
                key(i, shape);
                prev = cur; done++;
                if (done % 4 === 0) { status('Tracking mask · ' + done + ' of ' + total + ' frames'); state.index = i; $('scrub').value = i; label(i); await wait(); }
            }
            msg = (state.cancel ? 'Tracking stopped after ' : 'Mask tracked through ') + done + ' frames. Where it drifts, drag the mask on that frame: it keys that frame.';
        } catch (e) { console.error(e); report('Tracking stopped. ' + e.message); }
        finally { setBusy(false); buildEffects(); changed(); if (msg) setTimeout(() => status(msg), 600); }
    }
    // The selected layer's mask, drawn on the monitor. Ellipse: drag inside to move, near the edge to resize.
    // Pen: click to add points while drawing; afterwards drag points or the inside, double-click a point to smooth it.
    function drawMaskOverlay() {
        const L = curLayer(), svg = $('mask-overlay'), M = L?.mask, hb = $('mask-handles');
        const type = L && M && state.clip ? M.type : 'none';
        const on = type === 'ellipse' || type === 'pen';
        svg.toggleAttribute('hidden', !on); hb.replaceChildren();
        svg.classList.toggle('drawing', state.penDrawing === L?.id && type === 'pen');
        $('mask-ell').style.display = $('mask-feather').style.display = type === 'ellipse' ? '' : 'none';
        $('mask-path').style.display = type === 'pen' ? '' : 'none';
        if (!on) return;
        svg.classList.toggle('inv', !!M.invert);
        if (type === 'ellipse') {
            const r = resolveFx({ m: M }, state.index).m, f = Math.max(0, Math.min(0.99, r.feather / 100));
            for (const [id, k] of [['mask-ell', 1], ['mask-feather', 1 - f]]) { const e = $(id); e.setAttribute('cx', r.x); e.setAttribute('cy', r.y); e.setAttribute('rx', Math.max(0.5, r.w / 2 * k)); e.setAttribute('ry', Math.max(0.5, r.h / 2 * k)); }
            return;
        }
        const pts = pathAt(M, state.index);
        $('mask-path').setAttribute('d', pathD(pts, 100, 100, M.closed));
        pts.forEach((p, q) => {
            const h = el('i', 'vtx' + (p[2] ? ' smooth' : '') + (q === 0 ? ' first' : ''));
            h.style.left = p[0] + '%'; h.style.top = p[1] + '%';
            h.title = M.closed ? 'Drag to move · double-click: smooth/sharp · right-click: delete' : q === 0 && pts.length > 2 ? 'Click to close the mask' : '';
            h.dataset.i = q;
            hb.append(h);
        });
    }
    {
        const svg = $('mask-overlay'), hb = $('mask-handles');
        let drag = null;
        const setM = (M, key, val) => { if (M.keys?.[key]?.length) setKey(M, key, state.index, Math.round(val)); else M[key] = Math.round(val); };
        const pos = ev => { const b = $('view').getBoundingClientRect(); return [Math.max(0, Math.min(100, (ev.clientX - b.left) / b.width * 100)), Math.max(0, Math.min(100, (ev.clientY - b.top) / b.height * 100))]; };
        // Pen drawing: clicks anywhere on the monitor add points.
        svg.addEventListener('pointerdown', ev => {
            const L = curLayer(); if (!L) return;
            const M = L.mask;
            if (M.type === 'pen' && state.penDrawing === L.id) {
                ev.preventDefault(); ev.stopPropagation(); svg.setPointerCapture(ev.pointerId);
                const [x, y] = pos(ev);
                M.pts.push([x, y, 0]);
                drag = { pen: true, idx: M.pts.length - 1, x0: ev.clientX, y0: ev.clientY };
                drawMaskOverlay(); return;
            }
            if (M.type === 'pen' && ev.target === $('mask-path') && M.closed) {
                ev.preventDefault(); ev.stopPropagation(); svg.setPointerCapture(ev.pointerId);
                drag = { all: true, M, p0: pos(ev), pts: pathAt(M, state.index).map(p => p.slice()) }; return;
            }
            if (M.type !== 'ellipse') return;
            const b = svg.getBoundingClientRect(), r = resolveFx({ m: M }, state.index).m;
            const px = (ev.clientX - b.left) / b.width * 100, py = (ev.clientY - b.top) / b.height * 100;
            const nx = (px - r.x) / Math.max(0.5, r.w / 2), ny = (py - r.y) / Math.max(0.5, r.h / 2), d = Math.hypot(nx, ny);
            if (d > 1.15) return;
            ev.preventDefault(); ev.stopPropagation(); svg.setPointerCapture(ev.pointerId);
            drag = { M, mode: d > 0.85 ? 'size' : 'move', px, py, r: { ...r }, nx, ny };
        });
        svg.addEventListener('pointermove', ev => {
            if (!drag) return;
            if (drag.pen) { if (Math.hypot(ev.clientX - drag.x0, ev.clientY - drag.y0) > 5) { curLayer().mask.pts[drag.idx][2] = 1; drawMaskOverlay(); } return; }
            if (drag.all) { const [x, y] = pos(ev), dx = x - drag.p0[0], dy = y - drag.p0[1]; setPath(drag.M, state.index, drag.pts.map(p => [p[0] + dx, p[1] + dy, p[2]])); drawMaskOverlay(); return; }
            const b = svg.getBoundingClientRect(), px = (ev.clientX - b.left) / b.width * 100, py = (ev.clientY - b.top) / b.height * 100, { M, r } = drag;
            if (drag.mode === 'move') { setM(M, 'x', Math.max(0, Math.min(100, r.x + px - drag.px))); setM(M, 'y', Math.max(0, Math.min(100, r.y + py - drag.py))); }
            else {
                if (Math.abs(drag.nx) > 0.35) setM(M, 'w', Math.max(1, Math.min(200, Math.abs(px - r.x) * 2)));
                if (Math.abs(drag.ny) > 0.35) setM(M, 'h', Math.max(1, Math.min(200, Math.abs(py - r.y) * 2)));
            }
            drawMaskOverlay(); refreshKeyed();
        });
        svg.addEventListener('pointerup', () => { if (!drag) return; const was = drag; drag = null; if (was.pen) return; redrawLanes(); changed(); });
        // Vertex handles: close (first point while drawing), drag, double-click to smooth, right-click to delete.
        hb.addEventListener('pointerdown', ev => {
            const h = ev.target.closest('.vtx'), L = curLayer(); if (!h || !L) return;
            const M = L.mask, q = Number(h.dataset.i);
            ev.preventDefault(); ev.stopPropagation();
            if (state.penDrawing === L.id) { if (q === 0 && M.pts.length >= 3) closePen(); return; }
            if (ev.button) return;
            h.setPointerCapture(ev.pointerId);
            drag = { vtx: q, M, pts: pathAt(M, state.index).map(p => p.slice()), h };
        });
        hb.addEventListener('pointermove', ev => {
            if (!drag?.vtx && drag?.vtx !== 0) return;
            const [x, y] = pos(ev); drag.pts[drag.vtx][0] = x; drag.pts[drag.vtx][1] = y;
            setPath(drag.M, state.index, drag.pts); drawMaskOverlay();
        });
        hb.addEventListener('pointerup', () => { if (drag?.vtx === undefined) return; drag = null; redrawLanes(); changed(); });
        hb.addEventListener('dblclick', ev => {
            const h = ev.target.closest('.vtx'), L = curLayer(); if (!h || !L || !L.mask.closed) return;
            const pts = pathAt(L.mask, state.index).map(p => p.slice()), q = Number(h.dataset.i);
            pts[q][2] = pts[q][2] ? 0 : 1;
            // Smoothness belongs to the vertex across all keys.
            if (L.mask.pathKeys?.length) for (const [, ks] of L.mask.pathKeys) if (ks[q]) ks[q][2] = pts[q][2];
            setPath(L.mask, state.index, pts); drawMaskOverlay(); changed();
        });
        hb.addEventListener('contextmenu', ev => {
            const h = ev.target.closest('.vtx'), L = curLayer(); if (!h || !L) return;
            ev.preventDefault();
            const M = L.mask, q = Number(h.dataset.i);
            if (pathAt(M, state.index).length <= 3) { status('A mask needs at least three points.'); return; }
            if (M.pathKeys?.length) for (const k of M.pathKeys) k[1].splice(q, 1);
            if (M.pts?.length > q) M.pts.splice(q, 1);
            drawMaskOverlay(); changed();
        });
        // Double-click the path line to add a point there.
        svg.addEventListener('dblclick', ev => {
            const L = curLayer(); if (!L || L.mask.type !== 'pen' || !L.mask.closed) return;
            const [x, y] = pos(ev), pts = pathAt(L.mask, state.index);
            let best = 0, bd = 1e9;
            for (let q = 0; q < pts.length; q++) { const a = pts[q], b = pts[(q + 1) % pts.length]; const d = Math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - y); if (d < bd) { bd = d; best = q; } }
            const ins = [x, y, 1];
            if (L.mask.pathKeys?.length) for (const k of L.mask.pathKeys) { const a = k[1][best], b = k[1][(best + 1) % k[1].length]; k[1].splice(best + 1, 0, [(a[0] + b[0]) / 2 + (x - (pts[best][0] + pts[(best + 1) % pts.length][0]) / 2), (a[1] + b[1]) / 2 + (y - (pts[best][1] + pts[(best + 1) % pts.length][1]) / 2), 1]); }
            else L.mask.pts.splice(best + 1, 0, ins);
            drawMaskOverlay(); changed();
        });
    }
    {
        const svg = $('mask-overlay');
        let drag = null;
        const setM = (M, key, val) => { if (M.keys?.[key]?.length) setKey(M, key, state.index, Math.round(val)); else M[key] = Math.round(val); };
        svg.addEventListener('pointerdown', ev => {
            const L = curLayer(); if (!L) return;
            const M = L.mask, b = svg.getBoundingClientRect(), r = resolveFx({ m: M }, state.index).m;
            const px = (ev.clientX - b.left) / b.width * 100, py = (ev.clientY - b.top) / b.height * 100;
            const nx = (px - r.x) / Math.max(0.5, r.w / 2), ny = (py - r.y) / Math.max(0.5, r.h / 2), d = Math.hypot(nx, ny);
            if (d > 1.15) return;
            ev.preventDefault(); ev.stopPropagation(); svg.setPointerCapture(ev.pointerId);
            drag = { M, mode: d > 0.85 ? 'size' : 'move', px, py, r: { ...r }, nx, ny };
        });
        svg.addEventListener('pointermove', ev => {
            if (!drag) return;
            const b = svg.getBoundingClientRect(), px = (ev.clientX - b.left) / b.width * 100, py = (ev.clientY - b.top) / b.height * 100, { M, r } = drag;
            if (drag.mode === 'move') { setM(M, 'x', Math.max(0, Math.min(100, r.x + px - drag.px))); setM(M, 'y', Math.max(0, Math.min(100, r.y + py - drag.py))); }
            else {
                if (Math.abs(drag.nx) > 0.35) setM(M, 'w', Math.max(1, Math.min(200, Math.abs(px - r.x) * 2)));
                if (Math.abs(drag.ny) > 0.35) setM(M, 'h', Math.max(1, Math.min(200, Math.abs(py - r.y) * 2)));
            }
            drawMaskOverlay(); refreshKeyed();
        });
        svg.addEventListener('pointerup', () => { if (!drag) return; drag = null; redrawLanes(); changed(); });
    }
    $('clip-bar').addEventListener('pointerdown', ev => { if (ev.button || !state.clip) return; setTarget(null, false); });
    $('clip-bar').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); setTarget(null); } });
    $('add-layer').onclick = () => addLayer();
    $('bin-new-layer').onclick = () => addLayer();
    // Drop an effect on the empty space above the clip: a new adjustment layer carrying that effect.
    const area = $('tl-area');
    area.addEventListener('dragover', ev => {
        if (!ev.dataTransfer.types.includes('text/x-torus-fx') || !state.clip || ev.target.closest('.clipbar')) return;
        ev.preventDefault(); $('track-drop').hidden = false;
    });
    area.addEventListener('dragleave', ev => { if (!area.contains(ev.relatedTarget)) $('track-drop').hidden = true; });
    area.addEventListener('drop', ev => {
        $('track-drop').hidden = true;
        const id = ev.dataTransfer.getData('text/x-torus-fx');
        if (!id || !state.clip || ev.target.closest('.clipbar')) return;
        ev.preventDefault(); ev.stopPropagation(); document.body.classList.remove('dragging');
        addLayer(id);
    });
    // Clicking empty track space selects nothing in particular: the clip.
    area.addEventListener('pointerdown', ev => { if (ev.target === area || ev.target.classList.contains('track')) { if (state.target) setTarget(null); } });

    function buildMotionControls() {
        const box = $('motion-controls');
        box.replaceChildren();
        const m = state.motion, reset = () => { if (state.preview) { clearPreview(); status('Motion settings changed. Render In to Out again to see them.'); } };
        box.append(
            slider('motion-hold', 'Hold to surfaces', 0, 100, m.hold, pct, v => { m.hold = v; }, reset),
            slider('motion-light', 'Follow the light', 0, 100, m.light, pct, v => { m.light = v; }, reset),
            slider('motion-key', 'Fresh keyframe every', 1, 96, m.keyEvery, v => v === 1 ? 'Every frame (recursive)' : v + ' frames', v => { m.keyEvery = v; }, reset),
            slider('motion-tol', 'Tolerance to change', 0, 100, m.tolerance ?? 15, pct, v => { m.tolerance = v; }, reset),
            slider('motion-consist', 'Temporal consistency (de-flicker)', 0, 100, m.consist ?? 0, v => v ? pct(v) : 'Off', v => { m.consist = v; }, reset));
        const hint = el('p', 'hint', 'Hold keeps the look on the moving surfaces. Lower it for more frame-to-frame life. Temporal consistency then removes remaining flicker: it follows the past where the original frames agree and the look where they change (Shekhar et al. 2023).');
        box.append(hint);
    }
    buildStarts(); buildEffects(); buildMotionControls(); drawBin(); loadBundledLuts();

    // ---------- menus, buttons ----------
    const menu = $('import-menu'), menuBtn = $('mode-import');
    const openMenu = on => { menu.hidden = !on; menuBtn.setAttribute('aria-expanded', String(on)); if (on) menu.querySelector('button')?.focus(); };
    menuBtn.onclick = () => openMenu(menu.hidden);
    document.addEventListener('pointerdown', ev => { if (!menu.hidden && !ev.target.closest('.pp-menu-wrap')) openMenu(false); });
    menu.addEventListener('keydown', ev => {
        const items = [...menu.querySelectorAll('button')], i = items.indexOf(document.activeElement);
        if (ev.key === 'Escape') { openMenu(false); menuBtn.focus(); }
        if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(i + 1) % items.length].focus(); }
        if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    });
    const pick = (id, input) => { $(id).onclick = () => { openMenu(false); $(input).click(); }; };
    pick('open-lut', 'lut-input');
    $('lut-input').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) loadLutFiles(fs); };
    pick('open-clip', 'clip-input'); pick('open-image', 'image-input'); pick('open-frames', 'frames-input'); pick('load-look', 'look-input'); pick('open-setup', 'setup-input'); pick('open-passes', 'passes-input');
    $('add-passes').onclick = () => $('passes-input').click();
    $('est-depth').onclick = estimateDepth;
    $('clear-depth').onclick = () => { state.depthAI = null; $('depth-info').textContent = 'No depth yet.'; buildEffects(); drawBin(); changed(); };
    $('passes-input').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) loadPasses(fs); };
    $('clear-passes').onclick = () => { state.passes = null; drawPasses(); buildEffects(); drawBin(); changed(); };
    $('save-setup').onclick = saveSetup;
    $('clip-input').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openSource(() => videoSource(f), 'clip'); };
    $('image-input').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) openImages(fs); };
    $('frames-input').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) openSource(() => framesSource(fs), 'frames'); };
    $('look-input').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadLookFile(f); };
    $('setup-input').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openSetup(f); };
    $('lab-look').onclick = () => labLook(false);
    $('clear-look').onclick = () => { state.look = null; state.lookRecipe = null; state.assets = new Map(); drawLook(); changed(); };
    $('design-look').onclick = designOnFrame;
    $('render-preview').onclick = renderPreview;
    const openExport = () => {
        if ($('export-open').disabled) return;
        const still = state.clip?.kind === 'still';
        $('range').value = still ? 'frame' : state.inPoint !== null || state.outPoint !== null ? 'preview' : 'all';
        if (still) { $('format').value = 'png'; $('size').value = 'full'; }
        estimate(); $('export-sheet').showModal();
    };
    $('export-open').onclick = openExport;
    $('export').onclick = () => { $('export-sheet').close(); exportClip(); };
    for (const b of document.querySelectorAll('[data-open]')) b.onclick = () => $(b.dataset.open).click();
    $('mark-in').onclick = markIn; $('mark-out').onclick = markOut;
    $('go-in').onclick = () => go(state.inPoint ?? 0); $('go-out').onclick = () => go(state.outPoint ?? lastFrame());
    $('step-back').onclick = () => go(state.index - 1); $('step-fwd').onclick = () => go(state.index + 1);
    const setMode = m => { $('view-mode').value = m; $('view-mode').onchange(); };
    $('compare-btn').onclick = () => setMode($('view-mode').value === 'split' ? 'result' : 'split');
    // Drag the compare line.
    const wipeTo = ev => { const r = view.getBoundingClientRect(); state.split = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)); if (state.lastPainted) paint(state.lastPainted); };
    view.addEventListener('pointerdown', ev => { if ($('view-mode').value !== 'split' || state.picking) return; view.setPointerCapture(ev.pointerId); wipeTo(ev); });
    view.addEventListener('pointermove', ev => { if (view.hasPointerCapture?.(ev.pointerId)) wipeTo(ev); });
    $('cancel').onclick = () => { state.cancel = true; status('Stopping…'); };
    $('play').onclick = play;
    view.addEventListener('click', ev => {
        const id = state.picking;
        const fxs = state.pickFx || state.fx;
        if (!id || id === 'focus' || !fxs[id]) return;
        state.picking = null; document.body.classList.remove('picking');
        const r = view.getBoundingClientRect(), v = fxs[id];
        const x = Math.round(100 * (ev.clientX - r.left) / r.width), y = Math.round(100 * (ev.clientY - r.top) / r.height);
        for (const [k, val] of [['x', x], ['y', y]]) { if (v.keys?.[k]?.length) setKey(v, k, state.index, val); else v[k] = val; }
        if (!v.on) { v.on = true; v.applied = true; }
        buildEffects(); changed();
        status('Centre placed at ' + x + '%, ' + y + '%' + (v.keys?.x?.length ? ' (keyed at this frame).' : '.'));
    });
    view.addEventListener('click', async ev => {
        if (state.picking !== 'focus' || !hasDepth() || !state.clip) return;
        state.picking = null; document.body.classList.remove('picking');
        const r = view.getBoundingClientRect(), u = (ev.clientX - r.left) / r.width, w = (ev.clientY - r.top) / r.height;
        let z;
        if (state.passes?.depth) {
            const P = state.passes, exr = TorusEXR.parse(await P.files[Math.min(P.files.length - 1, state.index)].arrayBuffer());
            const Z = Object.values(await exr.channels(n => /(^|\.)(Depth\.Z|Z)$/.test(n)))[0];
            z = Z[Math.min(exr.height - 1, Math.floor(w * exr.height)) * exr.width + Math.min(exr.width - 1, Math.floor(u * exr.width))];
        } else { const D = depthAIFor(state.index); z = D.data[Math.min(D.h - 1, Math.floor(w * D.h)) * D.w + Math.min(D.w - 1, Math.floor(u * D.w))]; }
        if (!(z < 1e8)) { report('That point is empty background. Pick a surface.'); return; }
        const [n0, n1] = depthRange(), v = targetFx().dof, f = Math.round(Math.max(0, Math.min(100, 100 * (z - n0) / (n1 - n0 || 1))));
        if (v.keys?.focus?.length) setKey(v, 'focus', state.index, f); else v.focus = f;
        if (!v.on) { v.on = true; v.applied = true; }
        buildEffects(); changed();
        status('Focus set to ' + z.toFixed(2) + ' (' + f + '% into the scene).');
    });
    // ---------- subject tracking (EdgeTAM) ----------
    // Pick: each click on the monitor adds a point (Alt-click: not the subject) and re-segments this frame at once.
    // Track: EdgeTAM carries the subject from this frame to both ends of the clip; it then serves as group A.
    function drawSubjectDots() {
        const plate = $('plate');
        plate.querySelectorAll('.subject-dot').forEach(d => d.remove());
        const pk = state.subjectPick;
        if (!pk || pk.frame !== state.index || (state.subject && state.picking !== 'subject')) return;
        for (const p of pk.points) { const d = el('span', 'subject-dot' + (p.label ? '' : ' neg')); d.style.left = (100 * p.x) + '%'; d.style.top = (100 * p.y) + '%'; plate.append(d); }
        if (pk.box) { const b = el('span', 'subject-dot box'); Object.assign(b.style, { left: 100 * pk.box[0] + '%', top: 100 * pk.box[1] + '%', width: 100 * (pk.box[2] - pk.box[0]) + '%', height: 100 * (pk.box[3] - pk.box[1]) + '%' }); plate.append(b); }
    }
    // The model's prompt: a dragged box first (as SAM's two corner labels), then the clicks.
    const subjectPrompt = pk => (pk.box ? [{ x: pk.box[0], y: pk.box[1], label: 2 }, { x: pk.box[2], y: pk.box[3], label: 3 }] : []).concat(pk.points);
    const trackFrameSize = () => { const { W0, H0 } = state.clip, k = Math.min(1, 1024 / Math.max(W0, H0)); return [even(W0 * k), even(H0 * k)]; };
    let segRun = 0;
    async function segmentPick() {
        const pk = state.subjectPick, run = ++segRun;
        if (!pk || (!pk.points.length && !pk.box)) { if (pk) pk.logits = null; showFrame(state.index, true); syncButtons(); return; }
        $('subject-info').textContent = 'Finding the subject…';
        try {
            const [w, h] = trackFrameSize(), frame = await state.clip.frame(pk.frame, w, h);
            const r = await TorusTrackAI.segment(frame, subjectPrompt(pk), t => { status(t); $('subject-info').textContent = t; });
            if (run !== segRun) return;
            pk.logits = r.logits;
            const what = [pk.box && 'a box', pk.points.length && pk.points.length + (pk.points.length === 1 ? ' point' : ' points')].filter(Boolean).join(' and ');
            $('subject-info').textContent = r.score > 0 ? 'Subject from ' + what + ' on frame ' + (pk.frame + 1) + '. Click to add, Alt-click to exclude, right-click to undo, then Track through the clip.' : 'Nothing found there. Drag a box around the subject, or click squarely on it.';
            status('Subject found on this frame (' + TorusTrackAI.backend + '). Track through the clip when it looks right.');
            if (state.index === pk.frame) { if (state.lastPainted?.index === pk.frame) paint(state.lastPainted); else showFrame(pk.frame, true); }
        } catch (e) {
            console.error(e);
            $('subject-info').textContent = 'The tracking model could not run: ' + (e.message || e);
            report('Subject tracking failed. ' + (e.message || e) + (location.protocol === 'file:' ? ' Start Morphogenesis from the launcher (it needs a local server to download the model).' : ''));
        } finally { syncButtons(); }
    }
    function startSubjectPick() {
        if (!state.clip || state.busy) return;
        if (!window.TorusTrackAI) { report('The tracking module did not load.'); return; }
        stopPlayback();
        if (!state.subjectPick || state.subjectPick.frame !== state.index) state.subjectPick = { frame: state.index, points: [], box: null, logits: null };
        state.picking = 'subject'; document.body.classList.add('picking');
        drawSubjectDots();
        status('Drag a box around the subject on the monitor, or click it. Alt-click marks what is not the subject. Enter tracks, Esc stops.');
        TorusTrackAI.load(t => status(t)).then(() => status('Tracking model ready (' + TorusTrackAI.backend + '). Click the subject.')).catch(e => report('The tracking model could not start: ' + e.message));
    }
    view.addEventListener('click', ev => {
        if (state.picking !== 'subject' || !state.clip) return;
        if (boxDrag.justDrew) { boxDrag.justDrew = false; return; }
        const r = view.getBoundingClientRect(), pk = state.subjectPick;
        if (pk.frame !== state.index) { pk.frame = state.index; pk.points = []; pk.box = null; }
        pk.points.push({ x: Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)), label: !ev.altKey });
        drawSubjectDots(); segmentPick();
    });
    view.addEventListener('contextmenu', ev => {
        // Right-click while picking removes the last point, then the box.
        const pk = state.subjectPick;
        if (state.picking !== 'subject' || !pk || (!pk.points.length && !pk.box)) return;
        ev.preventDefault(); if (pk.points.length) pk.points.pop(); else pk.box = null; drawSubjectDots(); segmentPick();
    });
    // Drag on the monitor while picking: a box around the subject (best for glass, smoke and other see-through things).
    const boxDrag = { on: false, justDrew: false, x0: 0, y0: 0 };
    const boxEl = el('div', 'subject-box'); boxEl.hidden = true; $('plate').append(boxEl);
    const norm = ev => { const r = view.getBoundingClientRect(); return [Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)), r]; };
    view.addEventListener('pointerdown', ev => {
        if (state.picking !== 'subject' || ev.button !== 0) return;
        const [x, y] = norm(ev); Object.assign(boxDrag, { on: true, x0: x, y0: y, sx: ev.clientX, sy: ev.clientY });
        view.setPointerCapture(ev.pointerId);
    });
    view.addEventListener('pointermove', ev => {
        if (!boxDrag.on) return;
        if (Math.hypot(ev.clientX - boxDrag.sx, ev.clientY - boxDrag.sy) < 6) return;
        const [x, y] = norm(ev);
        Object.assign(boxEl.style, { left: 100 * Math.min(x, boxDrag.x0) + '%', top: 100 * Math.min(y, boxDrag.y0) + '%', width: 100 * Math.abs(x - boxDrag.x0) + '%', height: 100 * Math.abs(y - boxDrag.y0) + '%' });
        boxEl.hidden = false;
    });
    view.addEventListener('pointerup', ev => {
        if (!boxDrag.on) return;
        boxDrag.on = false; boxEl.hidden = true;
        if (Math.hypot(ev.clientX - boxDrag.sx, ev.clientY - boxDrag.sy) < 6) return;   // a click, handled above
        const [x, y] = norm(ev), pk = state.subjectPick;
        if (pk.frame !== state.index) { pk.frame = state.index; pk.points = []; }
        pk.box = [Math.min(x, boxDrag.x0), Math.min(y, boxDrag.y0), Math.max(x, boxDrag.x0), Math.max(y, boxDrag.y0)];
        boxDrag.justDrew = true; setTimeout(() => { boxDrag.justDrew = false; }, 0);
        drawSubjectDots(); segmentPick();
    });
    async function trackSubject() {
        const pk = state.subjectPick;
        if (!state.clip || state.busy || !pk || (!pk.points.length && !pk.box)) return;
        state.picking = null; document.body.classList.remove('picking');
        const clip = state.clip, n = clip.count, [w, h] = trackFrameSize();
        stopPlayback(); setBusy(true, 'track');
        $('subject-info').textContent = 'Tracking…';
        try {
            const r = await TorusTrackAI.track({ count: n, start: pk.frame, points: subjectPrompt(pk), getFrame: i => clip.frame(i, w, h),
                onStatus: t => { status(t); $('subject-info').textContent = t; }, isCancelled: () => state.cancel });
            const k = Math.min(1, 480 / Math.max(clip.W0, clip.H0));
            state.subject = { masks: r.masks, scores: r.scores, w: Math.max(8, Math.round(clip.W0 * k)), h: Math.max(8, Math.round(clip.H0 * k)), start: pk.frame, points: pk.points.map(p => ({ ...p })), box: pk.box, backend: r.backend, clip: clip.name };
            subjectCache.clear();
            const lost = [...r.scores].filter(v => v <= 0).length;
            $('subject-info').textContent = 'Subject tracked on ' + n + ' frames (' + r.backend + ', ' + Math.round(r.seconds) + ' s)' + (lost ? '; not visible on ' + lost + '.' : '.') + ' It is group A now: Show › Subject checks it; Where, layer masks and the Torus field can use it.';
            status('Subject tracked through ' + n + ' frames in ' + Math.round(r.seconds) + ' s. Show › Subject on the monitor to check it.');
            for (const L of state.layers) dropLayerEngine(L.id);
        } catch (e) {
            console.error(e);
            $('subject-info').textContent = e.message === 'cancelled' ? 'Stopped. The points are kept: Track again when ready.' : 'Tracking failed: ' + (e.message || e);
            if (e.message !== 'cancelled') report('Subject tracking failed. ' + (e.message || e));
        } finally { setBusy(false); drawSubjectDots(); buildEffects(); drawBin(); changed(); }
    }
    function clearSubject(quiet) {
        state.subject = null; state.subjectPick = null; subjectCache.clear();
        if (state.picking === 'subject') { state.picking = null; document.body.classList.remove('picking'); }
        $('subject-info').textContent = 'No subject yet. Pick subject, then drag a box around it on the monitor or click it. Alt-click marks what is not the subject.';
        drawSubjectDots();
        if (!quiet) { for (const L of state.layers) dropLayerEngine(L.id); buildEffects(); drawBin(); changed(); }
    }
    $('pick-subject').onclick = startSubjectPick;
    $('track-subject').onclick = trackSubject;
    $('clear-subject').onclick = () => clearSubject(false);
    // Motion estimate: classic CPU flow or NeuFlow v2.
    function syncEstimator() {
        const v = state.motion.estimator || 'classic';
        for (const b of $('estimator').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === v));
        $('estimator-info').textContent = v === 'neuflow' ? (TorusFlowAI.ready ? 'NeuFlow v2 ready (' + TorusFlowAI.backend + ').' : 'NeuFlow v2 loads with the next render (WebGPU; falls back to Classic without it).') : 'Classic: a multi-scale gradient flow on the CPU. Starts instantly; loses track on large or fast motion.';
    }
    $('estimator').addEventListener('click', ev => {
        const b = ev.target.closest('button[data-v]'); if (!b) return;
        state.motion.estimator = b.dataset.v; syncEstimator();
        if (b.dataset.v === 'neuflow') TorusFlowAI.load(t => { $('estimator-info').textContent = t; }).then(syncEstimator).catch(e => { $('estimator-info').textContent = 'NeuFlow could not start: ' + e.message; });
        if (state.preview) { clearPreview(); status('Motion estimate changed. Render In to Out again to see it.'); }
    });
    syncEstimator();
    // Sound
    $('use-clip-sound').onclick = () => loadSound(null);
    $('load-sound').onclick = () => $('sound-input').click();
    $('sound-input').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadSound(f); };
    $('clear-sound').onclick = () => { state.sound = null; TorusSound.stop(); syncSound(); buildEffects(); changed(); status('Sound removed'); };
    $('sound-offset').onchange = () => { if (state.sound && !state.sound.fromClip) { state.sound.offset = Math.max(0, Number($('sound-offset').value) || 0); drawSoundLane(); changed(); } };
    new ResizeObserver(() => drawSoundLane()).observe($('a1-track'));
    syncSound();
    $('scrub').oninput = () => go(Number($('scrub').value));
    $('view-mode').onchange = () => {
        $('compare-btn').setAttribute('aria-pressed', String($('view-mode').value === 'split'));
        const p = state.preview, last = state.lastPainted;
        if (p && state.index >= p.start && state.index < p.start + p.frames.length) paint(p.frames[state.index - p.start]);
        else if (last?.result && last.index === state.index) paint(last);   // already rendered: just show it another way
        else showFrame(state.index, true);
    };
    $('fps').onchange = () => { const v = Number($('fps').value); if (state.clip && v > 0) { state.clip.fps = v; $('scrub').max = state.clip.count - 1; $('clip-size').textContent = timecode(state.clip.count, v); label(state.index); drawKeyMarks(); estimate(); } };
    $('size').onchange = () => { estimate(); };
    $('res').onchange = () => { clearPreview(); drawKeyMarks(); if (state.clip) showFrame(state.index, true); status('Playback resolution ' + $('res').selectedOptions[0].text + '. Export uses the size you choose in Export.'); };
    $('range').onchange = estimate;
    new ResizeObserver(() => { if (view.width > 1) fitPlate(view.width, view.height); }).observe($('stage'));

    // Mouse clicks on tabs, mode and transport buttons hand the keyboard back to the workspace, so shortcuts
    // (Space, Enter, I/O, arrows) keep working right after a click, as they do in Premiere.
    document.addEventListener('click', ev => { const b = ev.target.closest?.('.pp-tabs button, .pp-transport button, .pp-modes > button, .ec-row .twirl, .fxtoggle, .fx-name, .iconbtn, .knav button, .stopwatch'); if (b && ev.detail > 0) b.blur(); }, true);
    // ---------- keyboard: Premiere Pro's defaults where they apply ----------
    document.addEventListener('keydown', e => {
        if ($('export-sheet').open) return;
        const mod = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        if (mod && !e.altKey) {
            // Undo/redo: in a text field the browser's own undo applies to the text.
            const inText = e.target.closest?.('input:not([type=range]),textarea,[contenteditable]');
            if (!inText && k === 'z') { e.preventDefault(); stepUndo(e.shiftKey ? 1 : -1); return; }
            if (!inText && k === 'y' && e.ctrlKey) { e.preventDefault(); stepUndo(1); return; }
            if (k === 'i') { e.preventDefault(); openMenu(true); return; }
            if (k === 'm') { e.preventDefault(); openExport(); return; }
            if (k === 's') { e.preventDefault(); saveSetup(); return; }
            if (k === 'o') { e.preventDefault(); $('setup-input').click(); return; }
            if (e.shiftKey && k === 'x') { e.preventDefault(); clearInOut(); return; }
            return;
        }
        if (e.altKey) return;
        const typing = e.target.closest('input,select,textarea,[contenteditable]') && e.target.type !== 'range';
        if (typing) return;
        const onButton = e.target.closest('button');
        if (state.penDrawing && (k === 'Enter' || k === 'Escape')) {
            e.preventDefault();
            if (k === 'Enter') closePen();
            else { const L = state.layers.find(x => x.id === state.penDrawing); state.penDrawing = null; if (L && !L.mask.closed) { L.mask.pts = []; L.mask.type = 'none'; } buildEffects(); changed(); status('Pen cancelled'); }
            return;
        }
        if (k === ' ' || k === 'l' || k === 'k') {
            if (onButton && k === ' ') return;
            e.preventDefault();
            if (k === 'k') { stopPlayback(); return; }
            if (state.clip && !state.busy && state.clip.count > 1) { if (k === 'l' && state.playing) return; play(); }
            return;
        }
        if (!state.clip) return;
        if (k === 'ArrowRight' || k === 'ArrowLeft') { if (e.target.getAttribute?.('role') === 'slider') return; e.preventDefault(); go(state.index + (e.shiftKey ? 5 : 1) * (k === 'ArrowRight' ? 1 : -1)); }
        else if (k === 'ArrowUp' || k === 'ArrowDown') {
            if (e.target.getAttribute?.('role') === 'slider') return;
            e.preventDefault();
            const all = [...new Set([state.fx, ...state.layers.map(L => L.fx), ...state.layers.map(L => ({ mix: { ...L.mix, on: true } }))].flatMap(fxs => Object.values(fxs)).filter(v => v.on).flatMap(v => Object.values(v.keys || {}).flat().map(q => q[0])))].concat(0, lastFrame()).sort((a, b) => a - b);
            const f = k === 'ArrowDown' ? all.find(x => x > state.index) : [...all].reverse().find(x => x < state.index);
            if (f !== undefined) go(f);
        }
        else if (k === 'Home' || k === 'End') { e.preventDefault(); go(k === 'Home' ? 0 : lastFrame()); }
        else if (k === 'i') { e.preventDefault(); if (e.shiftKey) go(state.inPoint ?? 0); else markIn(); }
        else if (k === 'o') { e.preventDefault(); if (e.shiftKey) go(state.outPoint ?? lastFrame()); else markOut(); }
        else if (k === 'Enter' && !onButton && state.picking === 'subject') { e.preventDefault(); trackSubject(); }
        else if (k === 'Enter' && !onButton) { e.preventDefault(); if (!state.busy) renderPreview(); }
        else if (k === '\\') { e.preventDefault(); setMode($('view-mode').value === 'split' ? 'result' : 'split'); }
        else if ((k === 'Delete' || k === 'Backspace') && focusedPanel === $('panel-ec') && (state.selKey || state.selectedFx)) {
            e.preventDefault();
            const sk = state.selKey;
            if (sk && sk.v.keys?.[sk.key]?.some(q => q[0] === sk.f)) { removeKey(sk.v, sk.key, sk.f); state.selKey = null; buildEffects(); changed(); status(sk.name + ' keyframe deleted'); }
            else if (state.selectedFx) removeEffect(state.selectedFx);
        }
        else if ((k === 'Delete' || k === 'Backspace') && focusedPanel === $('panel-timeline') && curLayer()) { e.preventDefault(); removeLayer(curLayer().id); }
        else if (k === '`') { e.preventDefault(); toggleMax(); }
        else if (k === 'Escape' && state.picking) { const was = state.picking; state.picking = null; document.body.classList.remove('picking'); if (was === 'subject') { drawSubjectDots(); if (state.lastPainted) paint(state.lastPainted); } status('Cancelled'); }
    });
    document.body.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); document.body.classList.add('dragging'); } });
    document.body.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
    document.body.addEventListener('drop', async e => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault(); document.body.classList.remove('dragging');
        const files = [...e.dataTransfer.files];
        if (files.some(f => /\.exr$/i.test(f.name))) { await loadPasses(files); return; }
        const cubes = files.filter(f => /\.cube$/i.test(f.name));
        if (cubes.length) { await loadLutFiles(cubes); return; }
        const setup = files.find(f => /\.torusmotion$/i.test(f.name));
        if (setup) { await openSetup(setup); return; }
        const study = files.find(f => /\.(torus|zip)$/i.test(f.name));
        if (study) { await loadLookFile(study); return; }
        const video = files.find(f => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(f.name));
        if (video) { openSource(() => videoSource(video), 'clip'); return; }
        const images = files.filter(f => /\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(f.name));
        if (images.length) openImages(images);
    });
    if (location.protocol === 'file:' || !TorusHandoff.available) $('lab-look').title = 'Start Morphogenesis from the launcher to receive looks from the Texture Lab';
    TorusHandoff.listen('look', () => labLook(true));
    window.TorusMotionLab = { state, resolveFx, setKey, keyedValue, loadPasses, passesFor, processRange, openSource, videoSource, framesSource, useRecipe, loadLookFile, exportClip, renderPreview, showFrame, engineFx, STARTS, applyEffect, removeEffect, showTab,
        setTarget, addLayer, removeLayer, applyStart, applyLayered, stepUndo, canUndo: () => undo.at > 0 || !!undo.timer, canRedo: () => undo.at < undo.stack.length - 1,
        buildEffects, changed, hasGroupA, curLayer, targetFx, groupAName, status, report, fitView: () => { if (view.width > 1) fitPlate(view.width, view.height); drawTicks(); } };
    syncButtons();
    status('Import a clip, an image or frames to start (Ctrl+I)');
})();
