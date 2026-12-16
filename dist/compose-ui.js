// Region panel, cut-out handle, alignment checks and smart tools.
function createComposeUI(api) {
    const $ = (id) => document.getElementById(id), state = api.state;
    const overlay = $('region-layer'), octx = overlay.getContext('2d');
    const mover = $('move-layer'), box = $('move-box'), checkLayer = $('check-layer'), cctx = checkLayer.getContext('2d');
    let tool = null, showRegion = false, check = null, stroke = null, sam = null, assetTarget = null, drag = null, overlayTimer = 0;
    const layer = () => api.active();
    const env = () => api.envFor(layer());
    const bandSource = (r) => ['depth', 'light', 'subject', 'mask'].includes(r.source);
    const newId = () => (crypto.randomUUID ? crypto.randomUUID() : 'a' + Date.now() + Math.random().toString(16).slice(2));

    // ---------- region panel ----------
    function slider(key, label, r) {
        const row = document.createElement('div');
        row.className = 'field';
        row.innerHTML = '<div class="field-line"><label></label><output></output></div><input type="range" min="0" max="100" step="1">';
        const input = row.querySelector('input'), out = row.querySelector('output');
        input.id = 'region-' + key; row.querySelector('label').htmlFor = input.id; row.querySelector('label').textContent = label;
        input.value = r[key];
        const update = () => { input.style.setProperty('--fill', input.value + '%'); out.textContent = input.value + '%'; };
        update();
        input.oninput = () => { r[key] = Number(input.value); update(); changed(); };
        return row;
    }
    function changed() { api.schedule(); if (showRegion || tool) queueOverlay(); }
    function buildRegion() {
        const l = layer(), panel = $('region-panel');
        panel.hidden = !l || !state.a;
        if (panel.hidden) return;
        const r = l.region;
        $('region-source').value = r.source;
        const box = $('region-controls');
        box.replaceChildren();
        if (r.source !== 'all') {
            if (bandSource(r)) box.append(slider('lo', 'From', r), slider('hi', 'To', r));
            box.append(slider('soft', 'Softness', r), slider('edge', 'Living edge', r), slider('snap', 'Snap to anatomy', r), slider('seam', 'Junction seam', r));
        }
        const on = r.source !== 'all';
        $('region-pick').hidden = !bandSource(r);
        $('region-mask').hidden = r.source !== 'mask';
        $('region-paint').hidden = $('region-erase').hidden = r.source !== 'paint';
        $('region-clear').hidden = r.source !== 'paint' || !r.strokes.length;
        $('region-brush').hidden = !(tool === 'paint' || tool === 'erase');
        $('region-invert').hidden = $('region-show').hidden = !on;
        $('seam-colours').hidden = !on || !r.seam;
        $('region-invert').setAttribute('aria-pressed', String(r.invert));
        $('region-show').setAttribute('aria-pressed', String(showRegion));
        for (const b of $('seam-colours').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.seam === r.seamColour));
        for (const [id, t] of [['region-pick', 'pick'], ['region-paint', 'paint'], ['region-erase', 'erase'], ['region-sam', 'sam']]) $(id).setAttribute('aria-pressed', String(tool === t));
        $('region-hint').textContent = {
            all: 'The layer covers the whole artwork. Choose where it lives to make regions seen differently.',
            depth: 'Depth band: 0% is farthest, 100% nearest. Pick band, then click the artwork.',
            light: 'Luminance band of the original plate. Pick band, then click a tone.',
            subject: 'Prominence band: where the artwork’s own subject sits.',
            mask: !r.mask ? 'Load a mask image, or select an area with Smart select.' : /^Smart selection/.test(state.assets.get(r.mask)?.name || '') ? 'Smart selection: the edge snaps to the plate’s anatomy. Add a living edge and a seam to make the junction the event.' : 'Category mask: choose the band of mask values to use (white = 100%). Blender Object-Index masks work well.',
            paint: 'Paint where this layer lives. The edge still snaps to the plate’s anatomy.',
        }[r.source];
    }
    $('region-source').onchange = (e) => {
        const r = layer().region;
        r.source = e.target.value;
        if (r.source === 'mask' && !r.mask) { r.lo = 50; r.hi = 100; }
        if (r.source === 'subject' && r.lo === 55 && r.hi === 100) r.lo = 45;
        tool = null; buildRegion(); changed(); syncOverlays();
    };
    $('region-invert').onclick = () => { const r = layer().region; r.invert = !r.invert; buildRegion(); changed(); };
    $('region-show').onclick = () => { showRegion = !showRegion; buildRegion(); syncOverlays(); queueOverlay(); };
    for (const b of $('seam-colours').querySelectorAll('button')) b.onclick = () => { layer().region.seamColour = b.dataset.seam; buildRegion(); changed(); };
    const setTool = (t) => { tool = tool === t ? null : t; if (tool !== 'sam') sam = null; buildRegion(); syncOverlays(); queueOverlay(); if (tool) overlay.focus(); };
    $('region-pick').onclick = () => setTool('pick');
    $('region-paint').onclick = () => setTool('paint');
    $('region-erase').onclick = () => setTool('erase');
    $('region-clear').onclick = () => { layer().region.strokes = []; buildRegion(); changed(); };
    $('region-mask').onclick = () => $('mask-input').click();
    $('region-sam').onclick = () => {
        if (tool === 'sam') { setTool('sam'); return; }
        sam = { points: [], result: null }; setTool('sam');
        api.status('Smart select: click to add, Shift-click to remove');
    };
    $('mask-input').onchange = async (e) => {
        const f = e.target.files[0]; e.target.value = '';
        if (!f) return;
        try { addMask(await asset(f, f.name)); } catch { api.report('Could not read that mask. Use a PNG or JPEG.'); }
    };
    async function asset(blob, name) { return { id: newId(), name, type: blob.type || 'image/png', blob, image: await api.decodeBlob(blob) }; }
    function addMask(a) {
        const r = layer().region;
        state.assets.set(a.id, a);
        r.source = 'mask'; r.mask = a.id; r.lo = 50; r.hi = 100;
        buildRegion(); changed();
    }

    // ---------- viewport overlay for region tools ----------
    function queueOverlay() { clearTimeout(overlayTimer); overlayTimer = setTimeout(drawOverlay, 60); }
    function drawOverlay() {
        const l = layer();
        if (!l || !state.a || overlay.hidden) return;
        let w, h, m;
        if (sam?.result) { const c = sam.result; w = c.width; h = c.height; const d = c.getContext('2d').getImageData(0, 0, w, h).data; m = new Float32Array(w * h); for (let p = 0; p < m.length; p++) m[p] = d[4 * p] / 255; }
        else { const f = Treatments.regionPreview(l, env()); w = f.w; h = f.h; m = f.m; }
        if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
        const im = octx.createImageData(w, h);
        for (let p = 0; p < m.length; p++) {
            const v = m[p], edge = v > 0.4 && v < 0.6, k = 4 * p;
            if (edge) { im.data[k] = 216; im.data[k + 1] = 170; im.data[k + 2] = 82; im.data[k + 3] = 235; }
            else { im.data[k] = 10; im.data[k + 1] = 15; im.data[k + 2] = 29; im.data[k + 3] = Math.round((1 - v) * 170); }
        }
        octx.putImageData(im, 0, 0);
        if (sam) for (const p of sam.points) {
            octx.beginPath(); octx.arc(p.x * w, p.y * h, Math.max(4, w / 160), 0, 7);
            octx.fillStyle = p.label ? '#d8aa52' : '#e07a86'; octx.fill(); octx.lineWidth = 1.5; octx.strokeStyle = '#10140f'; octx.stroke();
        }
    }
    const pos = (e) => { const b = overlay.getBoundingClientRect(); return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }; };
    overlay.addEventListener('contextmenu', (e) => { if (tool === 'sam') e.preventDefault(); });
    overlay.onpointerdown = async (e) => {
        const l = layer(), r = l?.region;
        if (!r || !tool) return;
        const p = pos(e);
        if (tool === 'pick') {
            const v = Treatments.valueAt(l, env(), p.x, p.y);
            r.lo = Math.round(Math.max(0, v - 0.14) * 100); r.hi = v + 0.14 >= 0.95 ? 100 : Math.round((v + 0.14) * 100);
            tool = null; buildRegion(); changed(); syncOverlays(); return;
        }
        if (tool === 'paint' || tool === 'erase') {
            overlay.setPointerCapture(e.pointerId);
            stroke = { mode: tool === 'paint' ? 'add' : 'erase', r: Number($('region-brush-size').value) / 200, pts: [[p.x, p.y]] };
            r.strokes.push(stroke); live(p, p); return;
        }
        if (tool === 'sam') await samClick(p, e.shiftKey || e.altKey || e.button === 2 ? 0 : 1);
    };
    overlay.onpointermove = (e) => {
        if (!stroke) return;
        const p = pos(e), last = stroke.pts[stroke.pts.length - 1];
        if (Math.hypot(p.x - last[0], p.y - last[1]) < stroke.r * 0.25) return;
        stroke.pts.push([p.x, p.y]); live({ x: last[0], y: last[1] }, p);
    };
    overlay.onpointerup = () => { if (!stroke) return; stroke = null; buildRegion(); changed(); };
    function live(a, b) {
        const s = Math.min(overlay.width, overlay.height);
        octx.save(); octx.lineCap = 'round'; octx.lineWidth = 2 * stroke.r * s;
        octx.strokeStyle = stroke.mode === 'add' ? 'rgba(216,170,82,.55)' : 'rgba(10,15,29,.75)';
        octx.beginPath(); octx.moveTo(a.x * overlay.width, a.y * overlay.height); octx.lineTo(b.x * overlay.width, b.y * overlay.height); octx.stroke(); octx.restore();
    }
    overlay.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); tool = null; sam = null; buildRegion(); syncOverlays(); } };

    // ---------- smart select (Segment Anything) ----------
    async function samClick(p, label) {
        if (sam.busy) return;
        sam.points.push({ x: p.x, y: p.y, label });
        sam.busy = true; drawOverlay(); syncSamBar();
        try {
            const out = await TorusSmart.select(state.image, sam.points, (t) => api.status(t));
            if (!sam) return;
            sam.result = out.canvas; api.status('Selection ready · score ' + out.score.toFixed(2));
        } catch (err) {
            console.error(err);
            api.report('Smart select could not load. It needs an internet connection the first time.');
            if (sam) sam.points.pop();
        } finally { if (sam) { sam.busy = false; drawOverlay(); syncSamBar(); } }
    }
    function syncSamBar() {
        const bar = $('region-bar'), on = tool === 'sam';
        bar.hidden = !on;
        if (!on) return;
        $('region-bar-text').textContent = sam?.busy ? 'Selecting…' : sam?.points.length ? sam.points.length + ' point' + (sam.points.length > 1 ? 's' : '') + ' · Shift-click removes' : 'Click what this layer should live on';
        $('region-bar-undo').hidden = !sam?.points.length;
        $('region-bar-done').disabled = !sam?.result || sam.busy;
    }
    $('region-bar-undo').onclick = async () => {
        if (!sam || sam.busy) return;
        sam.points.pop(); sam.result = null;
        if (sam.points.length) { const last = sam.points.pop(); await samClick(last, last.label); } else { drawOverlay(); syncSamBar(); }
    };
    $('region-bar-cancel').onclick = () => { tool = null; sam = null; buildRegion(); syncOverlays(); };
    $('region-bar-done').onclick = async () => {
        if (!sam?.result) return;
        const blob = await new Promise((ok) => sam.result.toBlob(ok, 'image/png'));
        const a = await asset(blob, 'Smart selection.png');
        tool = null; sam = null; addMask(a); syncOverlays();
        const r = layer().region; if (r.snap < 50) r.snap = 50;
    };

    // ---------- cut-out handle ----------
    function moveActive() {
        const l = layer();
        return !!(l && l.mode === 'image' && l.visible && state.assets.get(l.asset) && !tool && !state.compare && !state.map && !api.isBusy());
    }
    function drawBox() {
        const l = layer(), a = state.assets.get(l.asset)?.image;
        if (!a || !state.image) return;
        const s = l.settings, pw = state.image.naturalWidth, ph = state.image.naturalHeight;
        const wPct = s.size, hPct = s.size * (pw / ph) * (a.naturalHeight / a.naturalWidth);
        Object.assign(box.style, { left: s.x + '%', top: s.y + '%', width: wPct + '%', height: hPct + '%', transform: `translate(-50%,-50%) rotate(${s.rotate}deg)` });
    }
    mover.onpointerdown = (e) => {
        if (!moveActive()) return;
        mover.setPointerCapture(e.pointerId);
        const s = layer().settings;
        drag = { x: e.clientX, y: e.clientY, sx: s.x, sy: s.y, rect: mover.getBoundingClientRect() };
        mover.classList.add('dragging');
    };
    mover.onpointermove = (e) => {
        if (!drag) return;
        const s = layer().settings;
        s.x = Math.round(Math.max(-50, Math.min(150, drag.sx + (100 * (e.clientX - drag.x)) / drag.rect.width)));
        s.y = Math.round(Math.max(-50, Math.min(150, drag.sy + (100 * (e.clientY - drag.y)) / drag.rect.height)));
        drawBox(); api.schedule();
    };
    mover.onpointerup = () => { if (!drag) return; drag = null; mover.classList.remove('dragging'); api.buildControls(); };
    let wheelTimer = 0;
    mover.onwheel = (e) => {
        if (!moveActive()) return;
        e.preventDefault();
        const s = layer().settings;
        if (e.shiftKey) s.rotate = ((s.rotate + (e.deltaY > 0 ? 2 : -2) + 540) % 360) - 180;
        else s.size = Math.round(Math.max(2, Math.min(300, s.size * Math.exp(-e.deltaY * 0.0012))));
        drawBox(); api.schedule();
        clearTimeout(wheelTimer); wheelTimer = setTimeout(api.buildControls, 250);
    };
    mover.onkeydown = (e) => {
        if (!moveActive()) return;
        const s = layer().settings, step = e.shiftKey ? 5 : 1;
        const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
        if (!moves) return;
        e.preventDefault(); s.x = Math.max(-50, Math.min(150, s.x + moves[0])); s.y = Math.max(-50, Math.min(150, s.y + moves[1]));
        drawBox(); api.schedule(); clearTimeout(wheelTimer); wheelTimer = setTimeout(api.buildControls, 250);
    };
    function chooseAsset(targetId) { assetTarget = targetId; $('asset-input').click(); }
    $('asset-input').onchange = async (e) => {
        const f = e.target.files[0]; e.target.value = '';
        if (!f) return;
        if (!state.image) { api.report('Open the artwork first, then add cut-outs.'); return; }
        try { api.addImageLayer(await asset(f, f.name), assetTarget); }
        catch { api.report('Could not open that image. Try a PNG, JPEG or WebP file.'); }
    };

    // ---------- alignment checks ----------
    for (const b of $('checks').querySelectorAll('[data-check]')) b.onclick = () => { check = check === b.dataset.check ? null : b.dataset.check; syncOverlays(); rendered(); };
    function rendered() {
        for (const b of $('checks').querySelectorAll('[data-check]')) b.setAttribute('aria-pressed', String(check === b.dataset.check));
        if (!check || state.map || !state.a) { checkLayer.hidden = true; $('check-readout').textContent = 'Diagnostics, not a score.'; return; }
        const r = Treatments.diagnose($('art'));
        checkLayer.hidden = false;
        if (checkLayer.width !== r.w || checkLayer.height !== r.h) { checkLayer.width = r.w; checkLayer.height = r.h; }
        const im = cctx.createImageData(r.w, r.h);
        for (let p = 0; p < r.L.length; p++) {
            const k = 4 * p, x = p % r.w, y = Math.floor(p / r.w);
            if (check === 'value') { const v = Math.round(Math.round(r.L[p] * 6) / 6 * 255); im.data[k] = im.data[k + 1] = im.data[k + 2] = v; im.data[k + 3] = 255; }
            else if (check === 'empty' && r.empty[p] > 0.5) { const s = (x + y) % 6 < 2; im.data[k] = 255; im.data[k + 1] = 60; im.data[k + 2] = 200; im.data[k + 3] = s ? 210 : 70; }
            else if (check === 'clip' && r.clip[p]) { im.data[k] = 255; im.data[k + 1] = 40; im.data[k + 2] = 40; im.data[k + 3] = 200; }
        }
        cctx.putImageData(im, 0, 0);
        const pct = (v) => (v * 100 < 1 ? (v * 100).toFixed(1) : Math.round(v * 100)) + '%';
        $('check-readout').textContent = check === 'value' ? 'Value view: six tones. One dominant event should read at thumbnail size.'
            : check === 'empty' ? `Empty dark areas: ${pct(r.emptyShare)} of the artwork${r.emptyShare > 0.08 ? ' — fill them with intention (guide §8).' : '.'}`
            : `Broad clipped whites: ${pct(r.clipShare)}${r.clipShare > 0.02 ? ' — restore local contrast before dimming (guide §11).' : '.'}`;
    }

    // ---------- smart depth ----------
    $('estimate-depth').onclick = async () => {
        if (!state.image || state.loading) return;
        const b = $('estimate-depth');
        b.disabled = true;
        try {
            const c = await TorusSmart.depth(state.image, (t) => api.status(t));
            const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
            Texture.setDepth(state.a, c);
            Object.assign(state, { depthImage: c, depthFile: blob, depthName: 'Depth Anything V2 (estimated).png' });
            api.updateMaps(); api.schedule(); api.status('Depth estimated');
        } catch (err) {
            console.error(err);
            api.report('Depth estimation could not load. It needs an internet connection the first time.');
            api.ready();
        } finally { b.disabled = false; }
    };

    function syncOverlays() {
        const l = layer(), regionTool = !!tool && !!l && !state.compare && !state.map;
        overlay.hidden = !(regionTool || (showRegion && l && Treatments.hasRegion(l) && !state.compare && !state.map));
        overlay.classList.toggle('tooling', regionTool);
        overlay.style.cursor = tool === 'pick' || tool === 'sam' ? 'crosshair' : tool ? 'cell' : 'default';
        const m = moveActive();
        mover.hidden = !m;
        if (m) drawBox();
        syncSamBar();
        if (!overlay.hidden) queueOverlay();
    }
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && tool && document.activeElement !== overlay) { tool = null; sam = null; buildRegion(); syncOverlays(); } });
    let lastLayer = null;
    function sync() {
        if (layer()?.id !== lastLayer) { lastLayer = layer()?.id; tool = null; sam = null; }
        if (tool && (!layer() || state.compare || state.map)) { tool = null; sam = null; }
        buildRegion(); syncOverlays();
    }
    // For the tool strip and the subject tool (shell.js).
    async function useMask(blob, name) { const a = await asset(blob, name); tool = null; sam = null; addMask(a); syncOverlays(); const r = layer().region; if (r.snap < 50) r.snap = 50; buildRegion(); }
    return { sync, rendered, chooseAsset, useMask, setTool, get tool() { return tool; }, showRegion: (on) => { showRegion = on; buildRegion(); syncOverlays(); queueOverlay(); } };
}
