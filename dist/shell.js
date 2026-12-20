/* Texture Lab shell, canvas-first: slim top bar, floating tool dock, layer cards (layer-panel.js),
   the Add gallery with live thumbnails of your own image, a command bar (Ctrl/Cmd+K), the Subject / World switch,
   zoom and pan, scrubbable values, shortcuts, Select subject (EdgeTAM) and the Check cold read (UNISAL).
   The lab itself (studio.js) is driven through window.TorusLab. */
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    const mod = e => mac ? e.metaKey : e.ctrlKey;
    const keyName = k => k.replace('Mod', mac ? '⌘' : 'Ctrl').replace('Shift', mac ? '⇧' : 'Shift').replace('Alt', mac ? '⌥' : 'Alt').replace(/\+/g, mac ? '' : '+');
    const typing = e => { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && !(t.tagName === 'INPUT' && t.type === 'range'); };

    // ---------- scrubbable values (drag left/right; click to type) ----------
    function scrubbable(el, { get, set, step = 1, min = -Infinity, max = Infinity, onEnd }) {
        if (!el || el.dataset.scrub) return;
        el.dataset.scrub = '1';
        let drag = null;
        el.addEventListener('pointerdown', e => {
            if (e.button !== 0 || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('editing')) return;
            e.preventDefault(); el.setPointerCapture(e.pointerId);
            drag = { x: e.clientX, v0: Number(get()), moved: false };
        });
        el.addEventListener('pointermove', e => {
            if (!drag) return;
            const dx = e.clientX - drag.x;
            if (Math.abs(dx) > 2) drag.moved = true;
            if (!drag.moved) return;
            const k = e.shiftKey ? 10 : (e.altKey || e.ctrlKey || e.metaKey) ? 0.1 : 1;
            set(Math.max(min, Math.min(max, drag.v0 + Math.round(dx * k / 2) * step)));
        });
        el.addEventListener('pointerup', () => {
            if (!drag) return;
            const moved = drag.moved; drag = null;
            if (moved) { onEnd?.(); return; }
            el.classList.add('editing');
            const input = document.createElement('input');
            input.value = String(get()); input.setAttribute('aria-label', 'Value');
            const keep = el.textContent; el.textContent = ''; el.append(input); input.focus(); input.select();
            const done = ok => {
                if (!el.classList.contains('editing')) return;
                el.classList.remove('editing'); input.remove(); el.textContent = keep;
                const n = parseFloat(input.value);
                if (ok && Number.isFinite(n)) { set(Math.max(min, Math.min(max, n))); onEnd?.(); } else set(get());
            };
            input.onkeydown = ev => { ev.stopPropagation(); if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); };
            input.onblur = () => done(true);
        });
        el.addEventListener('keydown', e => {
            if (el.classList.contains('editing')) return;
            const d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -1 : 0;
            if (!d) return;
            e.preventDefault();
            set(Math.max(min, Math.min(max, Number(get()) + d * step * (e.shiftKey ? 10 : 1))));
        });
    }
    function enhanceField(row) {
        const out = row.querySelector('.field-line output'), input = row.querySelector('input[type=range]');
        if (!out || !input || out.dataset.scrub) return;
        out.tabIndex = 0; out.setAttribute('role', 'spinbutton'); out.title = 'Drag to change, click to type';
        scrubbable(out, {
            get: () => Number(input.value), min: Number(input.min), max: Number(input.max), step: Number(input.step) || 1,
            set: v => { input.value = String(v); input.dispatchEvent(new Event('input', { bubbles: true })); },
            onEnd: () => input.dispatchEvent(new Event('change', { bubbles: true }))
        });
    }
    new MutationObserver(muts => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.classList?.contains('field')) enhanceField(n); n.querySelectorAll?.('.field').forEach(enhanceField); } })
        .observe(document.body, { childList: true, subtree: true });
    window.TorusShell = { scrubbable };
    window.TorusThumbs = {};

    document.addEventListener('DOMContentLoaded', () => {
        const L = window.TorusLab;
        if (!L) return;
        document.querySelectorAll('.field').forEach(enhanceField);
        const stage = $('stage'), plate = $('plate'), G = window.TorusGfx;
        $('cmd-kbd').textContent = mac ? '⌘K' : 'Ctrl K';
        const lay = () => L.active();

        // ---------- zoom and pan ----------
        const view = { z: 1, tx: 0, ty: 0 };
        const percent = () => {
            const img = L.state.image;
            if (!img) return 100;
            const duo = document.body.classList.contains('compare-duo-active') ? $('duo-canvas-a') : null;
            const w = (duo && duo.offsetWidth) || plate.offsetWidth;
            return w * view.z / img.naturalWidth * 100;
        };
        function applyView() {
            const fitted = view.z === 1 && !view.tx && !view.ty;
            plate.style.transform = fitted ? '' : `translate(${view.tx}px, ${view.ty}px) scale(${view.z})`;
            const p = Math.round(percent());
            $('zoom-label').textContent = fitted ? 'Fit' : p + '%';
            $('zoom-label').title = fitted ? 'Showing the whole artwork at ' + p + '%. Click for 100%.' : 'Fit on screen (Ctrl+0)';
            $('zoom-status').textContent = p + '%';
            queueSharpen();
        }
        function zoomAt(z1, cx, cy) {
            const r = plate.getBoundingClientRect();
            if (cx === undefined) { const s = stage.getBoundingClientRect(); cx = s.left + s.width / 2; cy = s.top + s.height / 2; }
            const C = { x: r.left + r.width / 2, y: r.top + r.height / 2 }, z0 = view.z;
            z1 = Math.max(0.1, Math.min(64, z1));
            view.tx += (cx - C.x) * (1 - z1 / z0); view.ty += (cy - C.y) * (1 - z1 / z0); view.z = z1;
            if (Math.abs(z1 - 1) < 1e-4) { view.z = 1; view.tx = view.ty = 0; }
            applyView();
        }
        const STEPS = [1 / 8, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];
        function stepZoom(dir, cx, cy) {
            if (!L.state.image) return;
            const p = percent() / 100, k = view.z / p;
            const next = dir > 0 ? STEPS.find(s => s > p * 1.001) : [...STEPS].reverse().find(s => s < p * 0.999);
            if (next) zoomAt(next * k, cx, cy);
        }
        const fit = () => { view.z = 1; view.tx = view.ty = 0; applyView(); };
        const actual = () => { const img = L.state.image; if (img) zoomAt(img.naturalWidth / plate.offsetWidth); };
        $('zoom-in').onclick = () => stepZoom(1);
        $('zoom-out').onclick = () => stepZoom(-1);
        $('zoom-label').onclick = () => (view.z === 1 && !view.tx && !view.ty ? actual() : fit());
        new ResizeObserver(() => applyView()).observe(stage);
        window.addEventListener('torus:view', () => applyView());
        stage.addEventListener('wheel', e => {
            if (!L.state.image) return;
            if (mod(e) || e.ctrlKey || e.altKey) { e.preventDefault(); zoomAt(view.z * Math.exp(-e.deltaY * (e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 30 ? 0.02 : 0.0018)), e.clientX, e.clientY); return; }
            if (e.target.closest('#move-layer')) return;
            if (view.z === 1) return;
            e.preventDefault();
            view.tx -= e.shiftKey ? e.deltaY : e.deltaX; view.ty -= e.shiftKey ? 0 : e.deltaY; applyView();
        }, { passive: false });
        let spaceHeld = false, pan = null;
        stage.addEventListener('pointerdown', e => {
            const hand = tool === 'hand' || spaceHeld || e.button === 1;
            if (tool === 'zoom' && !spaceHeld && e.button === 0) { e.stopPropagation(); e.preventDefault(); stepZoom(e.altKey ? -1 : 1, e.clientX, e.clientY); return; }
            if (!hand) return;
            e.stopPropagation(); e.preventDefault();
            stage.setPointerCapture(e.pointerId);
            pan = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty };
            stage.classList.add('panning');
        }, true);
        stage.addEventListener('pointermove', e => { if (!pan) return; view.tx = pan.tx + e.clientX - pan.x; view.ty = pan.ty + e.clientY - pan.y; if (view.z === 1 && (view.tx || view.ty)) view.z = 1.0000001; applyView(); }, true);
        stage.addEventListener('pointerup', () => { if (!pan) return; pan = null; stage.classList.remove('panning'); }, true);

        let quality = 'auto';
        try { quality = localStorage.getItem('texlab.quality') || 'auto'; } catch {}
        let sharpenTimer = 0;
        function queueSharpen() { clearTimeout(sharpenTimer); sharpenTimer = setTimeout(sharpenFor, 450); }
        function sharpenFor() {
            const img = L.state.image; if (!img) return;
            const full = Math.max(img.naturalWidth, img.naturalHeight);
            const need = Math.max(plate.offsetWidth, plate.offsetHeight) * view.z * (window.devicePixelRatio || 1);
            const want = quality === 'fast' ? 1250 : quality === 'full' ? full : need > 1400 ? (need > 2700 ? 3840 : 2560) : 1250;
            const target = Math.min(full, want);
            if (Math.round(target) !== Math.round(Math.min(full, L.previewLong))) L.setPreviewLong(target);
        }
        function setQuality(q) { quality = q; try { localStorage.setItem('texlab.quality', q); } catch {} sharpenFor(); }

        // ---------- the subject ----------
        let subjectId = null, pendingScope = null;
        const subjectAsset = () => subjectId && L.state.assets.get(subjectId) ? subjectId : null;
        function findSubject() {
            for (const l of L.layers()) { const a = l.region?.source === 'mask' && L.state.assets.get(l.region.mask); if (a && /^Subject selection/.test(a.name)) return l.region.mask; }
            return null;
        }
        function setScope(scope) {
            const l = lay(); if (!l) return;
            const r = l.region;
            if (scope === 'all') r.source = 'all';
            else {
                const id = subjectAsset() || findSubject();
                if (!id) { pendingScope = scope; setTool('subject'); return; }
                subjectId = id;
                Object.assign(r, { source: 'mask', mask: id, invert: scope === 'world', lo: 50, hi: 100 });
                if (r.snap < 50) r.snap = 50;
            }
            L.compose.sync(); L.drawPanel(); L.schedule(); syncScope();
        }
        function syncScope() {
            const l = lay(); if (!l) return;
            const r = l.region, a = r?.source === 'mask' && L.state.assets.get(r.mask);
            const scope = !r || r.source === 'all' ? 'all' : a && /^Subject selection/.test(a.name) ? (r.invert ? 'world' : 'subject') : 'custom';
            for (const b of $('scope').querySelectorAll('button')) { b.setAttribute('aria-checked', String(b.dataset.scope === scope)); if (b.dataset.scope === 'custom') b.hidden = scope !== 'custom'; }
            const s = $('scope').querySelector('[data-scope="subject"]'), w = $('scope').querySelector('[data-scope="world"]');
            const has = !!(subjectAsset() || findSubject());
            s.title = has ? 'Only on the subject' : 'Select the subject first (box or click), then apply only to it';
            w.title = has ? 'Everything except the subject' : 'Select the subject first, then apply to everything around it';
        }
        for (const b of $('scope').querySelectorAll('button')) b.onclick = () => { if (b.dataset.scope === 'custom') { $('region-sec').open = true; return; } setScope(b.dataset.scope); };
        window.addEventListener('torus:layers', () => { syncScope(); syncTools(); quickLooks(); });
        // A clean lab suggests a few looks, previewed on the artwork, instead of an empty list.
        let quickTimer = 0;
        function quickLooks() {
            let box = document.getElementById('quick-looks');
            if (L.layers().length || !L.state.image) { box?.remove(); return; }
            if (!box) { box = document.createElement('div'); box.id = 'quick-looks'; box.className = 'quick'; $('empty-layers').after(box); }
            clearTimeout(quickTimer);
            quickTimer = setTimeout(() => {
                if (!thumbs.begin()) return;
                box.replaceChildren();
                const head = document.createElement('div'); head.className = 'quick-head'; head.textContent = 'Try a look'; box.append(head);
                const grid = document.createElement('div'); grid.className = 'quick-grid'; box.append(grid);
                for (const [kind, name] of [['start', 'Oracle light'], ['start', 'Bubble film'], ['start', 'Glory'], ['start', 'Cyberdither']]) {
                    if (!(kind === 'start' ? G.looks[name] : G.layered[name])) continue;
                    const b = document.createElement('button'); b.type = 'button'; b.className = 'qcard'; b.title = 'Apply ' + name;
                    const img = document.createElement('img'); img.alt = ''; const t = document.createElement('span'); t.textContent = name;
                    b.append(img, t); b.onclick = () => applyLook(kind, name); grid.append(b);
                    thumbs.get('look:' + name, stepsOf(kind, name), url => { img.src = url; });
                }
                const all = document.createElement('button'); all.type = 'button'; all.className = 'link quick-all'; all.textContent = 'Browse all looks and effects'; all.onclick = () => openGallery();
                box.append(all);
            }, 300);
        }
        window.addEventListener('torus:rendered', () => { if (!L.layers().length && !document.querySelector('#quick-looks img[src]')) quickLooks(); });
        window.addEventListener('torus:rendered', syncScope);
        window.addEventListener('torus:loaded', () => { subjectId = findSubject(); fit(); sharpenFor(); thumbs.clear(); });

        // ---------- tools ----------
        const TOOLS = [
            { id: 'move', icon: 't-move', name: 'Move', key: 'V', hint: 'Select a cut-out layer, then drag it on the artwork. Scroll scales it, Shift+scroll rotates it.' },
            { id: 'hand', icon: 't-hand', name: 'Hand', key: 'H', hint: 'Drag to pan. Hold Space with any tool to pan.' },
            { id: 'zoom', icon: 't-zoom', name: 'Zoom', key: 'Z', hint: 'Click to zoom in, Alt-click to zoom out.' },
            '|',
            { id: 'subject', icon: 't-subject', name: 'Select subject', key: 'W', ai: true, hint: 'Drag a box around the subject or click it. Then any layer can go on the subject or on the world.' },
            { id: 'sam', icon: 't-wand', name: 'Smart select', key: 'Q', ai: true, hint: 'Click what this layer should live on; Shift-click removes.' },
            { id: 'brush', icon: 't-brush', name: 'Paint where', key: 'B', hint: 'Paint where this layer lives.' },
            { id: 'eraser', icon: 't-eraser', name: 'Erase where', key: 'E', hint: 'Erase where this layer lives.' },
            { id: 'band', icon: 't-band', name: 'Pick a band', key: 'J', hint: 'Click a tone, depth or prominence; this layer lives in the band around it.' },
            '|',
            { id: 'origin', icon: 't-origin', name: 'Place origin', key: 'O', for: ['organic', 'attention', 'colony'], hint: 'Click where growth starts, or where attention sits.' },
            { id: 'feed', icon: 't-feed', name: 'Guide growth', key: 'G', for: ['organic'], hint: 'Paint routes the colony should feed along.' },
            { id: 'fibre', icon: 't-fibre', name: 'Fibre studio', key: 'F', for: ['organic'], hint: 'Choose a fibre on the artwork to lock it, then regrow one side.' },
        ];
        let tool = 'move';
        const bar = $('toolbar');
        function buildTools() {
            bar.replaceChildren();
            const m = lay()?.mode;
            let lastSep = true;
            for (const t of TOOLS) {
                if (t === '|') { if (!lastSep) { const s = document.createElement('span'); s.className = 'tsep'; bar.append(s); lastSep = true; } continue; }
                if (t.for && !t.for.includes(m)) continue;
                const b = document.createElement('button');
                b.type = 'button'; b.dataset.tool = t.id; b.setAttribute('aria-label', t.name + ' (' + t.key + ')'); b.setAttribute('aria-pressed', String(tool === t.id));
                if (t.ai) b.classList.add('ai');
                b.innerHTML = '<svg><use href="#' + t.icon + '"/></svg><span class="tool-tip">' + t.name + '<kbd>' + t.key + '</kbd></span>';
                b.onclick = () => setTool(t.id);
                if (['sam', 'brush', 'eraser', 'band'].includes(t.id) && !lay()) { b.disabled = true; b.querySelector('.tool-tip').textContent = t.name + ': add a layer first'; }
                bar.append(b); lastSep = false;
            }
            if (lastSep) bar.lastChild?.remove();
        }
        function syncTools() {
            const t = TOOLS.find(x => x.id === tool);
            if (t?.for && !t.for.includes(lay()?.mode)) { tool = 'move'; }
            buildTools(); syncToolOpts();
        }
        function needLayer() { if (!lay()) { L.report('Add or select a layer first.'); return false; } return true; }
        function regionSource(src) { const sel = $('region-source'); if (sel.value !== src) { sel.value = src; sel.dispatchEvent(new Event('change')); } }
        function stopModes() {
            if (L.compose.tool) L.compose.setTool(L.compose.tool);
            if (!$('subject-bar').hidden) subject.cancel();
            if (!$('origin-picker').hidden) L.startOrigin();
            if (!$('brush-tools').hidden) $('brush-done').click();
        }
        function setTool(id) {
            const t = TOOLS.find(x => x.id === id); if (!t) return;
            stopModes();
            tool = id;
            stage.classList.toggle('hand', id === 'hand');
            stage.classList.toggle('zoom-tool', id === 'zoom');
            if (id === 'subject') { if (L.state.image) subject.start(); else tool = 'move'; }
            else if (id === 'sam') { if (needLayer()) { regionSource('mask'); $('region-sam').click(); } else tool = 'move'; }
            else if (id === 'band') { if (needLayer()) { if (!['depth', 'light', 'subject', 'mask'].includes($('region-source').value)) regionSource('light'); L.compose.setTool('pick'); } else tool = 'move'; }
            else if (id === 'brush' || id === 'eraser') { if (needLayer()) { regionSource('paint'); L.compose.setTool(id === 'brush' ? 'paint' : 'erase'); } else tool = 'move'; }
            else if (id === 'origin') L.startOrigin();
            else if (id === 'feed') document.querySelector('[data-brush="feed"]').click();
            else if (id === 'fibre') { $('fibre-sec').open = true; if (!$('lock-fibre').disabled) $('lock-fibre').click(); }
            buildTools(); syncToolOpts();
        }
        function syncToolOpts() {
            const t = TOOLS.find(x => x.id === tool), opts = $('tool-opts');
            opts.replaceChildren();
            if (tool === 'move' || !t) { opts.hidden = true; return; }
            if (tool === 'brush' || tool === 'eraser' || tool === 'feed') {
                const src = tool === 'feed' ? $('brush-size') : $('region-brush-size');
                const lab = document.createElement('label'); lab.textContent = 'Size';
                const r = document.createElement('input'); r.type = 'range'; r.min = src.min; r.max = src.max; r.value = src.value;
                const sync = () => r.style.setProperty('--fill', (100 * (r.value - r.min) / (r.max - r.min)) + '%'); sync();
                r.oninput = () => { src.value = r.value; src.dispatchEvent(new Event('input', { bubbles: true })); sync(); };
                lab.append(r); opts.append(lab);
            }
            if (tool === 'zoom' || tool === 'hand') for (const [label, fn] of [['Fit', fit], ['100%', actual]]) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = fn; opts.append(b); }
            const hint = document.createElement('span'); hint.textContent = t.hint; opts.append(hint);
            opts.hidden = false;
        }
        setInterval(() => {
            let back = false;
            if (['brush', 'eraser', 'band', 'sam'].includes(tool) && !L.compose.tool) back = true;
            if (tool === 'origin' && $('origin-picker').hidden) back = true;
            if (tool === 'feed' && $('brush-tools').hidden) back = true;
            if (tool === 'subject' && $('subject-bar').hidden) back = true;
            if (back) { tool = 'move'; buildTools(); syncToolOpts(); }
        }, 400);

        // ---------- Select subject (EdgeTAM, one image) ----------
        const subject = (() => {
            const cv = $('subject-layer'), g = cv.getContext('2d');
            let pts = [], logits = null, busy = false, box = null, frame = null, run = 0;
            function frameCanvas() {
                const src = L.source(); if (!src) return null;
                const k = Math.min(1, 1024 / Math.max(src.width, src.height)), c = document.createElement('canvas');
                c.width = Math.round(src.width * k); c.height = Math.round(src.height * k); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
                return c;
            }
            function draw() {
                const w = cv.width = Math.max(2, Math.round(plate.offsetWidth)), h = cv.height = Math.max(2, Math.round(plate.offsetHeight));
                g.clearRect(0, 0, w, h);
                if (logits) {
                    const a = TorusTrackAI.alpha(logits, w, h), im = g.createImageData(w, h);
                    for (let p = 0; p < a.length; p++) { const v = a[p] / 255, edge = v > 0.4 && v < 0.6; im.data[4 * p] = edge ? 239 : 8; im.data[4 * p + 1] = edge ? 230 : 8; im.data[4 * p + 2] = edge ? 207 : 12; im.data[4 * p + 3] = edge ? 245 : Math.round((1 - v) * 170); }
                    g.putImageData(im, 0, 0);
                }
                g.lineWidth = 1.5;
                if (box) { g.strokeStyle = '#fff'; g.setLineDash([5, 4]); g.strokeRect(box.x0 * w, box.y0 * h, (box.x1 - box.x0) * w, (box.y1 - box.y0) * h); g.setLineDash([]); }
                for (const p of pts) { g.beginPath(); g.arc(p.x * w, p.y * h, 5, 0, 7); g.fillStyle = p.label ? '#efe6cf' : '#e0607a'; g.fill(); g.strokeStyle = '#000'; g.stroke(); }
                $('subject-bar-text').textContent = busy ? 'Finding the subject…' : logits ? 'Click to add, Alt-click to remove, then Use as subject.' : 'Drag a box around the subject, or click it.';
                $('subject-bar-done').disabled = !logits || busy;
            }
            async function segment() {
                if (!window.TorusTrackAI) { L.report('The subject model is not available here.'); return; }
                const my = ++run; busy = true; draw();
                try {
                    frame ||= frameCanvas();
                    const prompts = [...pts];
                    if (box) prompts.push({ x: box.x0, y: box.y0, label: 2 }, { x: box.x1, y: box.y1, label: 3 });
                    const r = await TorusTrackAI.segment(frame, prompts, t => L.status(t));
                    if (my !== run) return;
                    logits = r.logits; L.status('Subject found');
                } catch (e) { console.error(e); L.report('Select subject could not run: ' + (e.message || e)); }
                finally { if (my === run) { busy = false; draw(); } }
            }
            const pos = e => { const b = cv.getBoundingClientRect(); return { x: Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)), y: Math.max(0, Math.min(1, (e.clientY - b.top) / b.height)) }; };
            let drag = null;
            cv.onpointerdown = e => { if (busy) return; cv.setPointerCapture(e.pointerId); drag = { a: pos(e), alt: e.altKey }; };
            cv.onpointermove = e => { if (!drag) return; const b = pos(e); if (Math.abs(b.x - drag.a.x) + Math.abs(b.y - drag.a.y) > 0.01) { box = { x0: Math.min(drag.a.x, b.x), y0: Math.min(drag.a.y, b.y), x1: Math.max(drag.a.x, b.x), y1: Math.max(drag.a.y, b.y) }; drag.box = true; draw(); } };
            cv.onpointerup = () => { if (!drag) return; const d = drag; drag = null; if (!d.box) pts.push({ ...d.a, label: d.alt ? 0 : 1 }); segment(); };
            cv.onkeydown = e => { if (e.key === 'Escape') cancel(); if (e.key === 'Enter' && logits) done(); };
            function start() {
                pts = []; logits = null; box = null; frame = null;
                cv.hidden = false; $('subject-bar').hidden = false; draw(); cv.focus();
                window.TorusTrackAI?.load(t => L.status(t)).catch(e => L.report('The subject model could not load: ' + (e.message || e)));
            }
            function cancel() { run++; busy = false; cv.hidden = true; $('subject-bar').hidden = true; pts = []; logits = null; box = null; }
            async function done() {
                if (!logits) return;
                const src = L.source(), k = Math.min(1, 1024 / Math.max(src.width, src.height)), w = Math.round(src.width * k), h = Math.round(src.height * k);
                const a = TorusTrackAI.alpha(logits, w, h), c = document.createElement('canvas'); c.width = w; c.height = h;
                const g2 = c.getContext('2d'), im = g2.createImageData(w, h);
                for (let p = 0; p < a.length; p++) { im.data[4 * p] = im.data[4 * p + 1] = im.data[4 * p + 2] = a[p]; im.data[4 * p + 3] = 255; }
                g2.putImageData(im, 0, 0);
                const blob = await new Promise(ok => c.toBlob(ok, 'image/png'));
                cancel();
                const scope = pendingScope; pendingScope = null;
                if (lay()) {
                    const keep = { ...lay().region };
                    await L.compose.useMask(blob, 'Subject selection.png');
                    subjectId = lay().region.mask;
                    if (scope) { setScope(scope); L.status(scope === 'world' ? 'This layer now treats everything except the subject.' : 'This layer now lives on the subject.'); }
                    else { Object.assign(lay().region, keep); L.compose.sync(); L.schedule(); L.status('Subject selected. Choose Subject or World on any layer.'); }
                } else {
                    // No layer yet: keep the subject for the first one.
                    const a2 = { id: 'subj-' + Date.now(), name: 'Subject selection.png', type: 'image/png', blob, image: await createImageBitmap(blob) };
                    L.state.assets.set(a2.id, a2); subjectId = a2.id;
                    L.status('Subject selected. Choose Subject or World on any layer.');
                }
                syncScope();
            }
            $('subject-bar-cancel').onclick = () => { pendingScope = null; cancel(); };
            $('subject-bar-done').onclick = done;
            $('region-subject').onclick = () => setTool('subject');
            new ResizeObserver(() => { if (!cv.hidden) draw(); }).observe(plate);
            return { start, cancel };
        })();

        // ---------- looks and adding ----------
        const ORDER = ['refract', 'dof', 'holo', 'glow', 'glare', 'halation', 'grade', 'lut', 'finish', 'grain', 'cybernetics', 'numogram', 'dither', 'vhs', 'crt'];
        function lookSteps(fx, extra = {}) {
            const steps = [];
            for (const id of ORDER) {
                const v = fx?.[id]; if (!v || v.on === false || !G.STILL.includes(id)) continue;
                const mode = G.modeOf(id), p = L.presets[mode]; if (!p) continue;
                const settings = { ...p.defaults };
                for (const [k, x] of Object.entries(G.toLayer(v))) if (k in p.defaults && k !== 'intensity') settings[k] = x;
                if (extra.blend) settings.blend = extra.blend;
                if (extra.opacity !== undefined) settings.intensity = extra.opacity;
                steps.push({ mode, settings, scope: extra.scope, name: (extra.prefix || '') + p.name });
            }
            return steps;
        }
        function stepsOf(kind, name) {
            if (kind === 'start') return lookSteps(G.looks[name]);
            const look = G.layered[name], steps = lookSteps(look.clip || {});
            for (const ly of look.layers || []) steps.push(...lookSteps(ly.fx || {}, { scope: ly.mask === 'inA' ? 'subject' : ly.mask === 'outA' ? 'world' : null, blend: ly.blend, opacity: ly.opacity, prefix: ly.name + ' · ' }));
            return steps;
        }
        function regionFor(scope) {
            if (!scope) return undefined;
            const id = subjectAsset() || findSubject();
            return id ? { source: 'mask', mask: id, lo: 50, hi: 100, soft: 30, snap: 50, invert: scope === 'world' } : { source: 'subject', lo: 45, hi: 100, soft: 40, invert: scope === 'world' };
        }
        function applyLook(kind, name) {
            if (!L.state.image) return;
            const steps = stepsOf(kind, name);
            for (const s of steps) L.addLayer(s.mode, { settings: s.settings, region: regionFor(s.scope), name: s.name });
            L.status(steps.length ? name + ': ' + steps.length + ' layer' + (steps.length > 1 ? 's' : '') + ' added.' : name + ' needs a moving clip; use it in Morphogenesis.');
        }
        const usable = fx => Object.keys(fx || {}).filter(id => G.STILL.includes(id) && fx[id]?.on !== false);

        // ---------- the Add gallery: every look and effect, previewed on your own image ----------
        const thumbs = (() => {
            const cache = new Map();
            let base = null, baseKey = 0, queue = [], running = false;
            const TW = 288, TH = 216;
            function snapshot() {
                const art = $('art'); if (!art.width) return null;
                const c = document.createElement('canvas'); c.width = TW; c.height = TH;
                const g = c.getContext('2d'), s = Math.max(TW / art.width, TH / art.height), w = art.width * s, h = art.height * s;
                g.fillStyle = '#0c0c0f'; g.fillRect(0, 0, TW, TH);
                g.drawImage(art, (TW - w) / 2, (TH - h) / 2, w, h);
                return g.getImageData(0, 0, TW, TH);
            }
            function render(steps) {
                const im = new ImageData(new Uint8ClampedArray(base.data), TW, TH);
                for (const s of steps) {
                    if (!G.isFx(s.mode)) continue;
                    if (s.mode === 'fx-lut' && !G.lutReady(s.settings.lut)) G.loadLut(s.settings.lut);
                    if (s.scope) continue; // subject/world parts are shown on the full image only
                    G.preview(s.mode, s.settings, im);
                }
                const c = document.createElement('canvas'); c.width = TW; c.height = TH; c.getContext('2d').putImageData(im, 0, 0);
                return c.toDataURL('image/jpeg', 0.86);
            }
            async function pump() {
                if (running) return; running = true;
                while (queue.length) {
                    const job = queue.shift();
                    if (cache.has(job.key)) { job.done(cache.get(job.key)); continue; }
                    await new Promise(r => setTimeout(r, 0));
                    try { const url = render(job.steps); cache.set(job.key, url); job.done(url); } catch (e) { console.warn(e); }
                }
                running = false;
            }
            return {
                begin() { const b = snapshot(); if (!b) return false; base = b; baseKey++; cache.clear(); queue = []; return true; },
                get(key, steps, done) { if (cache.has(key)) return done(cache.get(key)); queue.push({ key, steps, done }); pump(); },
                cancel() { queue = []; },
                clear() { cache.clear(); }
            };
        })();
        const TABS = [['all', 'All'], ['looks', 'Looks'], ['light', 'Light & lens'], ['film', 'Film & colour'], ['signal', 'Holo, digital & analog'], ['texture', 'Textures & growth'], ['image', 'Images']];
        function catalogue() {
            const items = [];
            for (const [name, fx] of Object.entries(G.looks)) if (usable(fx).length) items.push({ tab: 'looks', group: 'Looks', kind: 'start', name, detail: usable(fx).map(id => L.presets[G.modeOf(id)]?.name).join(' · '), key: 'look:' + name });
            for (const [name, look] of Object.entries(G.layered)) {
                const all = { ...(look.clip || {}) }; for (const ly of look.layers || []) Object.assign(all, ly.fx);
                if (usable(all).length) items.push({ tab: 'looks', group: 'Subject and world', kind: 'layered', name, detail: look.detail, key: 'layered:' + name, badge: 'Subject · World' });
            }
            const TAB_OF = { 'Light & lens': 'light', Film: 'film', Holographic: 'signal', Digital: 'signal', Analog: 'signal', Cybernetic: 'signal', 'Colour & light': 'film', Surface: 'texture', Grow: 'texture', Perception: 'texture', Composite: 'image' };
            for (const [mode, p] of Object.entries(L.presets)) {
                const tab = TAB_OF[p.group] || 'texture';
                items.push({ tab, group: G.isFx(mode) ? p.group : ({ film: 'Colour treatments', texture: p.group === 'Grow' ? 'Growth' : p.group === 'Perception' ? 'Perception' : 'Surface textures', image: 'Images' })[tab] || p.group, kind: mode === 'image' ? 'image' : 'mode', mode, name: mode === 'image' ? 'Place an image' : p.name, detail: (p.detail || '').split('. ')[0] + '.', key: 'mode:' + mode, badge: G.isFx(mode) ? 'GPU' : null });
            }
            return items;
        }
        let galleryTab = 'all';
        function openGallery(tab) {
            if (!L.state.image) return;
            closeAll();
            galleryTab = tab || galleryTab;
            $('gallery').hidden = false;
            thumbs.begin();
            $('gallery-q').value = '';
            drawGallery();
            setTimeout(() => $('gallery-q').focus(), 30);
        }
        function closeGallery() { $('gallery').hidden = true; thumbs.cancel(); }
        function drawGallery() {
            const q = $('gallery-q').value.trim().toLowerCase(), tabs = $('gallery-tabs'), body = $('gallery-body');
            tabs.replaceChildren(...TABS.map(([k, n]) => { const b = document.createElement('button'); b.type = 'button'; b.role = 'tab'; b.textContent = n; b.setAttribute('aria-selected', String(k === galleryTab)); b.onclick = () => { galleryTab = k; drawGallery(); }; return b; }));
            const items = catalogue().filter(it => (galleryTab === 'all' || it.tab === galleryTab) && (!q || (it.name + ' ' + it.detail + ' ' + it.group).toLowerCase().includes(q)));
            body.replaceChildren();
            let group = null, grid = null;
            for (const it of items) {
                if (it.group !== group) { group = it.group; const h = document.createElement('div'); h.className = 'gal-group'; h.textContent = group; grid = document.createElement('div'); grid.className = 'gal-grid'; body.append(h, grid); }
                const b = document.createElement('button'); b.type = 'button'; b.className = 'gcard'; b.title = it.detail;
                const th = document.createElement('div'); th.className = 'gthumb';
                const img = document.createElement('img'); img.alt = ''; th.append(img);
                if (it.badge) { const bd = document.createElement('span'); bd.className = 'gbadge'; bd.textContent = it.badge; th.append(bd); }
                const tx = document.createElement('div'); tx.className = 'gtext'; tx.innerHTML = '<b></b><span></span>'; tx.firstChild.textContent = it.name; tx.lastChild.textContent = it.detail;
                b.append(th, tx);
                const steps = it.kind === 'mode' ? (G.isFx(it.mode) ? [{ mode: it.mode, settings: L.presets[it.mode].defaults }] : null) : it.kind === 'image' ? null : stepsOf(it.kind, it.name);
                if (steps) { th.classList.add('loading'); thumbs.get(it.key, steps, url => { img.src = url; th.classList.remove('loading'); if (it.mode) window.TorusThumbs[it.mode] = url; }); }
                else img.src = it.mode === 'organic' ? 'physarum-swatch.png' : (it.mode || 'image') + '-swatch.png';
                b.onclick = () => {
                    closeGallery();
                    if (it.kind === 'image') L.placeImage();
                    else if (it.kind === 'mode') { L.addLayer(it.mode); L.status(it.name + ' added. Its settings are open in the layer card.'); }
                    else applyLook(it.kind, it.name);
                };
                grid.append(b);
            }
            if (!items.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'Nothing matches “' + q + '”.'; body.append(p); }
        }
        $('add-btn').onclick = () => openGallery();
        $('gallery-close').onclick = closeGallery;
        $('gallery').onclick = e => { if (e.target === $('gallery')) closeGallery(); };
        $('gallery-q').oninput = drawGallery;
        $('gallery').addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeGallery(); } });

        // ---------- Check (cold read) ----------
        const check = (() => {
            const cv = $('attention-layer'), g = cv.getContext('2d');
            let result = null, busy = false, again = false, timer = 0;
            const on = () => $('view-mode').value === 'check';
            const sized = (c, w, h) => { if (c.width !== w) c.width = w; if (c.height !== h) c.height = h; return c; };
            const where = pk => [['far left', 'left of centre', 'centre', 'right of centre', 'far right'][Math.min(4, Math.floor(pk.x * 5))], ['near the top', 'high', '', 'low', 'near the bottom'][Math.min(4, Math.floor(pk.y * 5))]].filter(Boolean).join(', ');
            async function analyse() {
                if (!on() || !L.state.image) return;
                if (busy) { again = true; return; }
                busy = true; chips('reading');
                try {
                    const art = $('art'), k = Math.min(1, 1024 / Math.max(art.width, art.height));
                    const img = document.createElement('canvas'); img.width = Math.round(art.width * k); img.height = Math.round(art.height * k);
                    img.getContext('2d').drawImage(art, 0, 0, img.width, img.height);
                    const D = await TorusAttention.density(img, t => L.status(t));
                    result = { img, D, peaks: TorusAttention.peaks(D), stats: stats(img, D) };
                    L.status('Cold read ready');
                } catch (e) { console.error(e); L.report('The cold read could not run: ' + (e.message || e)); }
                finally { busy = false; paint(); if (again) { again = false; analyse(); } }
            }
            function stats(img, D) {
                const w = 160, h = Math.max(8, Math.round(160 * img.height / img.width)), c = sized(document.createElement('canvas'), w, h), gg = c.getContext('2d', { willReadFrequently: true });
                gg.drawImage(img, 0, 0, w, h);
                const d = gg.getImageData(0, 0, w, h).data, Lm = new Float32Array(w * h);
                for (let p = 0; p < w * h; p++) Lm[p] = (0.2126 * d[4 * p] + 0.7152 * d[4 * p + 1] + 0.0722 * d[4 * p + 2]) / 255;
                const sorted = Float32Array.from(Lm).sort(), p5 = sorted[Math.floor(0.05 * Lm.length)], p95 = sorted[Math.floor(0.95 * Lm.length)];
                let dark = 0, cells = 0;
                for (let y = 0; y + 8 <= h; y += 8) for (let x = 0; x + 8 <= w; x += 8) {
                    let m = 0, m2 = 0; for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { const v = Lm[(y + j) * w + x + i]; m += v; m2 += v * v; }
                    m /= 64; const sd = Math.sqrt(Math.max(0, m2 / 64 - m * m)); cells++; if (m < 0.08 && sd < 0.025) dark++;
                }
                let onSubject = null;
                const id = subjectAsset() || findSubject(), subj = id && L.state.assets.get(id)?.image;
                if (subj) {
                    const mc = sized(document.createElement('canvas'), D.w, D.h), mg = mc.getContext('2d', { willReadFrequently: true });
                    mg.drawImage(subj, 0, 0, D.w, D.h);
                    const md = mg.getImageData(0, 0, D.w, D.h).data; let s = 0;
                    for (let p = 0; p < D.w * D.h; p++) s += D.p[p] * md[4 * p] / 255;
                    onSubject = s;
                }
                return { p5, p95, dark: dark / Math.max(1, cells), onSubject };
            }
            function chips(stateName) {
                const box = $('check-chips');
                box.hidden = !on();
                if (!on()) return;
                const mk = (b, t, title) => { const el = document.createElement('button'); el.type = 'button'; el.innerHTML = '<b></b><span></span>'; el.firstChild.textContent = b; el.lastChild.textContent = t; el.title = title || ''; el.onclick = () => togglePop(el); return el; };
                if (stateName === 'reading' || !result) { box.replaceChildren(mk('Reading', 'where the eye goes…')); return; }
                const { peaks, stats: st } = result;
                const list = [mk('Eye', peaks[0] ? 'first ' + where(peaks[0]) : 'wanders', 'First fixation and its share: ' + (peaks[0] ? Math.round(peaks[0].mass * 100) + '%' : '—'))];
                if (st.onSubject !== null) list.push(mk('Subject', Math.round(st.onSubject * 100) + '%', 'Share of attention on the selected subject'));
                list.push(mk('Range', Math.round(st.p5 * 100) + '–' + Math.round(st.p95 * 100) + '%', 'Tonal range, 5th to 95th percentile'));
                list.push(mk('Empty dark', Math.round(st.dark * 100) + '%', 'Share of the frame that is dark and flat'));
                box.replaceChildren(...list);
            }
            function paint() {
                chips();
                cv.hidden = !on() || !result;
                if (cv.hidden) { $('check-pop').hidden = true; return; }
                const dpr = window.devicePixelRatio || 1;
                const w = sized(cv, Math.round(plate.offsetWidth * dpr), Math.round(plate.offsetHeight * dpr)).width, h = cv.height;
                const { D, peaks, img, stats: st } = result;
                g.clearRect(0, 0, w, h);
                const hc = sized(document.createElement('canvas'), D.w, D.h), hg = hc.getContext('2d'), im = hg.createImageData(D.w, D.h);
                let mx = 0; for (const v of D.p) mx = Math.max(mx, v);
                for (let p = 0; p < D.p.length; p++) { const v = Math.sqrt(D.p[p] / mx); im.data[4 * p] = 8; im.data[4 * p + 1] = 8; im.data[4 * p + 2] = 14; im.data[4 * p + 3] = Math.round(215 * (1 - v)); }
                hg.putImageData(im, 0, 0); g.imageSmoothingQuality = 'high'; g.drawImage(hc, 0, 0, w, h);
                g.font = '600 ' + Math.round(13 * dpr) + 'px "Fira Sans", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
                peaks.forEach((pk, k) => {
                    const x = pk.x * w, y = pk.y * h, r = 13 * dpr;
                    g.lineWidth = 2 * dpr; g.strokeStyle = '#fff'; g.fillStyle = k ? 'rgba(20,20,26,.85)' : 'rgba(239,230,207,.98)';
                    g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke();
                    g.fillStyle = k ? '#fff' : '#1c1810'; g.fillText(String(k + 1), x, y + dpr * 0.5);
                });
                const tw = 176, th = Math.round(tw * img.height / img.width);
                const tc = sized($('check-thumb'), Math.round(tw * dpr), Math.round(th * dpr)), tg = tc.getContext('2d');
                tc.style.height = th + 'px'; tg.imageSmoothingQuality = 'high'; tg.drawImage(img, 0, 0, tc.width, tc.height);
                const vc = sized($('check-values'), 120, Math.max(4, Math.round(120 * img.height / img.width))), vg = vc.getContext('2d', { willReadFrequently: true });
                vc.style.height = th + 'px'; vg.drawImage(img, 0, 0, vc.width, vc.height);
                const vd = vg.getImageData(0, 0, vc.width, vc.height);
                for (let p = 0; p < vd.data.length; p += 4) { const Lv = (0.2126 * vd.data[p] + 0.7152 * vd.data[p + 1] + 0.0722 * vd.data[p + 2]) / 255, q = Math.min(5, Math.floor(Math.pow(Lv, 0.8) * 6)), v = Math.round(18 + q * 47); vd.data[p] = vd.data[p + 1] = vd.data[p + 2] = v; }
                vg.putImageData(vd, 0, 0);
                const rows = [
                    ['Eye lands first', peaks[0] ? where(peaks[0]) + '; holds ' + Math.round(peaks[0].mass * 100) + '% of attention' : 'nowhere in particular'],
                    ['Then', peaks.length > 1 ? peaks.slice(1).map((pk, k) => (k + 2) + ' ' + where(pk)).join('; ') : 'nothing else pulls'],
                    ['Subject', st.onSubject !== null ? 'holds ' + Math.round(st.onSubject * 100) + '% of attention' : 'select the subject to measure it'],
                    ['Tonal range', Math.round(st.p5 * 100) + '–' + Math.round(st.p95 * 100) + '% (5th to 95th percentile)'],
                    ['Empty dark', Math.round(st.dark * 100) + '% of the frame is dark and flat']
                ];
                $('check-lines').replaceChildren(...rows.flatMap(([k, v]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = v; return [dt, dd]; }));
            }
            function togglePop(anchor) {
                const pop = $('check-pop');
                if (!pop.hidden) { pop.hidden = true; return; }
                if (!result) return;
                const r = anchor.getBoundingClientRect();
                pop.style.left = Math.max(10, Math.min(window.innerWidth - 260, r.left)) + 'px'; pop.style.top = (r.bottom + 8) + 'px'; pop.hidden = false;
            }
            function set(onNow) {
                $('view-mode').value = onNow ? 'check' : 'result';
                $('check-toggle').setAttribute('aria-pressed', String(onNow));
                if (onNow) analyse(); else { result = null; }
                paint();
            }
            $('check-toggle').onclick = () => set(!on());
            window.addEventListener('torus:rendered', () => { if (!on()) return; clearTimeout(timer); timer = setTimeout(analyse, 500); });
            new ResizeObserver(() => paint()).observe(plate);
            return { toggle: () => set(!on()) };
        })();

        // ---------- top bar ----------
        $('undo-btn').onclick = () => L.undo();
        $('redo-btn').onclick = () => L.redo();
        const syncHistory = () => { $('undo-btn').disabled = !L.canUndo(); $('redo-btn').disabled = !L.canRedo(); };
        window.addEventListener('torus:history', syncHistory);
        setInterval(syncHistory, 1000);
        const compareSync = () => { const on = $('compare').getAttribute('aria-pressed') === 'true'; };
        new MutationObserver(compareSync).observe($('compare'), { attributes: true });

        // ---------- the ⋯ menu & Export split menu ----------
        const EXPORT_MENU = [
            ['Export PNG (8-bit)', 'Mod+Shift+E', () => L.exportPng(), () => !$('export').disabled],
            ['Export 16-bit PNG Master', 'Mod+Alt+E', () => L.exportPng16(), () => !$('export').disabled && !!window.TorusPNG16],
            ['Export Contact Sheet…', '', () => window.TorusVariations?.openContactSheet(), () => !!L.state.image],
            ['Export fibre passes', '', () => L.exportPasses(), () => !$('export-passes').disabled],
            null,
            ['Save .torus study', 'Mod+S', () => L.saveStudy(), () => !$('save-study').disabled],
        ];
        const MORE = [
            ['Open…', 'Mod+O', () => L.open()], ['Place an image as a cut-out…', 'Mod+Shift+P', () => L.placeImage()], ['Load depth map…', '', () => $('import-depth').click()], null,
            ['Save variation snapshot', 'Shift+S', () => window.TorusVariations?.capture(), () => !!L.state.image],
            ['Variations strip', 'Shift+V', () => window.TorusVariations?.toggle(), null, () => !!window.TorusVariations?.isOpen()],
            ['Export Contact Sheet…', '', () => window.TorusVariations?.openContactSheet(), () => !!L.state.image], null,
            ['Save study', 'Mod+S', () => L.saveStudy(), () => !$('save-study').disabled], ['Export PNG (8-bit)', 'Mod+Shift+E', () => L.exportPng(), () => !$('export').disabled],
            ['Export 16-bit PNG Master', 'Mod+Alt+E', () => L.exportPng16(), () => !$('export').disabled && !!window.TorusPNG16],
            ['Export fibre passes', '', () => L.exportPasses(), () => !$('export-passes').disabled], ['Send to Morphogenesis', '', () => $('send-motion').click(), () => !$('send-motion').disabled], null,
            { sub: 'Preview quality' }, ['Auto (sharper when zoomed in)', '', () => setQuality('auto'), null, () => quality === 'auto'], ['Fast (1250 px)', '', () => setQuality('fast'), null, () => quality === 'fast'], ['Full size', '', () => setQuality('full'), null, () => quality === 'full'], null,
            ['Hide the Layers panel', 'Tab', () => $('maximize').click(), null, () => document.body.classList.contains('expanded')], ['Keyboard shortcuts', '?', () => openCmd('shortcut')],
        ];
        const pop = $('menu-pop');
        let menuOwner = null;
        function showMenu(items, anchor) {
            menuOwner = anchor;
            pop.replaceChildren();
            for (const it of items) {
                if (!it) { pop.append(document.createElement('hr')); continue; }
                if (it.sub) { const s = document.createElement('div'); s.className = 'sub'; s.textContent = it.sub; pop.append(s); continue; }
                const [label, key, fn, enabled, checked] = it;
                const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', checked ? 'menuitemcheckbox' : 'menuitem');
                if (checked) b.setAttribute('aria-checked', String(!!checked()));
                b.textContent = (checked && checked() ? '✓ ' : '') + label;
                if (key) { const k = document.createElement('kbd'); k.textContent = keyName(key); b.append(k); }
                b.disabled = enabled ? !enabled() : false;
                b.onclick = () => { pop.hidden = true; menuOwner = null; fn(); };
                pop.append(b);
            }
            const r = anchor.getBoundingClientRect();
            pop.hidden = false;
            pop.style.left = Math.max(10, Math.min(window.innerWidth - pop.offsetWidth - 10, r.right - pop.offsetWidth)) + 'px'; pop.style.top = (r.bottom + 6) + 'px';
            pop.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
        }
        $('more-btn').onclick = () => (!pop.hidden && menuOwner === $('more-btn') ? (pop.hidden = true, menuOwner = null) : showMenu(MORE, $('more-btn')));
        $('export-menu-btn')?.addEventListener('click', () => (!pop.hidden && menuOwner === $('export-menu-btn') ? (pop.hidden = true, menuOwner = null) : showMenu(EXPORT_MENU, $('export-menu-btn'))));
        document.addEventListener('pointerdown', e => {
            if (!pop.hidden && !e.target.closest('#menu-pop, #more-btn, #export-menu-btn')) { pop.hidden = true; menuOwner = null; }
            if (!$('check-pop').hidden && !e.target.closest('#check-pop, #check-chips')) $('check-pop').hidden = true;
        });
        pop.addEventListener('keydown', e => {
            const items = [...pop.querySelectorAll('button:not(:disabled)')], i = items.indexOf(document.activeElement);
            if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
            if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
            if (e.key === 'Escape') pop.hidden = true;
        });

        // ---------- command bar (Ctrl/Cmd+K) ----------
        function commands() {
            const c = [];
            const add = (group, label, fn, key = '', when = () => true) => c.push({ group, label, fn, key, when });
            add('Actions', 'Add a look or effect…', () => openGallery(), 'A');
            add('Actions', 'Open an image or study…', () => L.open(), 'Mod+O');
            add('Actions', 'Place an image as a cut-out…', () => L.placeImage(), 'Mod+Shift+P');
            add('Actions', 'Save study', () => L.saveStudy(), 'Mod+S', () => !$('save-study').disabled);
            add('Actions', 'Export PNG (8-bit)', () => L.exportPng(), 'Mod+Shift+E', () => !$('export').disabled);
            add('Actions', 'Export 16-bit PNG Master', () => L.exportPng16(), 'Mod+Alt+E', () => !$('export').disabled && !!window.TorusPNG16);
            add('Variations', 'Save variation snapshot', () => window.TorusVariations?.capture(), 'Shift+S', () => !!L.state.image);
            add('Variations', 'Toggle Variations strip', () => window.TorusVariations?.toggle(), 'Shift+V', () => !!L.state.image);
            add('Variations', 'Compare side-by-side (2-up)', () => window.TorusVariations?.compare('duo'), '', () => !!L.state.image);
            add('Variations', 'Export Contact Sheet…', () => window.TorusVariations?.openContactSheet(), '', () => !!L.state.image);
            add('Actions', 'Undo', () => L.undo(), 'Mod+Z', () => L.canUndo());
            add('Actions', 'Redo', () => L.redo(), 'Mod+Shift+Z', () => L.canRedo());
            add('Actions', 'Select the subject', () => setTool('subject'), 'W');
            add('Actions', 'Check: where the eye goes', () => check.toggle(), 'Mod+Shift+C');
            add('Actions', 'Compare with the original', () => L.toggleCompare(), '\\');
            add('Actions', 'Estimate depth (AI)', () => $('estimate-depth').click());
            add('Layer', 'Duplicate layer', () => L.duplicateLayer(lay().id), 'Mod+J', () => !!lay());
            add('Layer', 'Delete layer', () => L.removeLayer(lay().id), 'Delete', () => !!lay());
            add('Layer', 'Apply to the subject only', () => setScope('subject'), '', () => !!lay());
            add('Layer', 'Apply to the world (all but the subject)', () => setScope('world'), '', () => !!lay());
            add('Layer', 'Apply everywhere', () => setScope('all'), 'Mod+D', () => !!lay());
            add('Layer', 'Reset settings', () => $('reset').click(), '', () => !!lay());
            add('View', 'Fit on screen', fit, 'Mod+0'); add('View', 'Zoom to 100%', actual, 'Mod+1');
            add('View', 'Cycle canvas backdrop', () => cycleBackdrop(), '');
            add('View', 'Hide or show the Layers panel', () => $('maximize').click(), 'Tab');
            for (const t of TOOLS) if (t !== '|') add('Tools', t.name, () => setTool(t.id), t.key, () => !t.for || t.for.includes(lay()?.mode));
            for (const it of catalogue()) add(it.kind === 'mode' ? 'Add' : it.kind === 'image' ? 'Add' : 'Looks', (it.kind === 'mode' ? 'Add ' : it.kind === 'image' ? '' : 'Apply look: ') + it.name, () => it.kind === 'image' ? L.placeImage() : it.kind === 'mode' ? L.addLayer(it.mode) : applyLook(it.kind, it.name), '', () => !!L.state.image);
            return c;
        }
        let cmdSel = 0, cmdItems = [];
        function openCmd(mode) {
            closeAll();
            $('cmdk').hidden = false; $('cmdk-q').value = mode === 'shortcut' ? '' : ''; drawCmd(mode === 'shortcut');
            setTimeout(() => $('cmdk-q').focus(), 20);
        }
        function closeCmd() { $('cmdk').hidden = true; }
        function score(label, q) {
            const s = label.toLowerCase(); if (!q) return 1;
            if (s.startsWith(q)) return 3; if (s.split(/[\s:·]+/).some(w => w.startsWith(q))) return 2; if (s.includes(q)) return 1;
            let i = 0; for (const ch of s) if (ch === q[i]) i++; return i === q.length ? 0.5 : 0;
        }
        function drawCmd(shortcuts) {
            const q = $('cmdk-q').value.trim().toLowerCase(), list = $('cmdk-list');
            cmdItems = commands().filter(c => c.when() && (!shortcuts || c.key)).map(c => ({ ...c, s: score(c.label, q) })).filter(c => c.s > 0);
            if (q) cmdItems.sort((a, b) => b.s - a.s);
            cmdItems = cmdItems.slice(0, 60);
            cmdSel = Math.min(cmdSel, Math.max(0, cmdItems.length - 1));
            list.replaceChildren();
            let grp = null;
            cmdItems.forEach((c, i) => {
                if (!q && c.group !== grp) { grp = c.group; const h = document.createElement('div'); h.className = 'grp'; h.textContent = grp; list.append(h); }
                const b = document.createElement('button'); b.type = 'button'; b.role = 'option'; b.setAttribute('aria-selected', String(i === cmdSel));
                b.textContent = c.label;
                if (c.key) { const k = document.createElement('kbd'); k.textContent = keyName(c.key); b.append(k); }
                b.onmouseenter = () => { cmdSel = i; for (const x of list.querySelectorAll('button')) x.setAttribute('aria-selected', String(x === b)); };
                b.onclick = () => { closeCmd(); c.fn(); };
                list.append(b);
            });
        }
        $('cmd-btn').onclick = () => openCmd();
        $('cmdk-q').oninput = () => { cmdSel = 0; drawCmd(); };
        $('cmdk').onclick = e => { if (e.target === $('cmdk')) closeCmd(); };
        $('cmdk-q').onkeydown = e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); cmdSel = Math.min(cmdItems.length - 1, cmdSel + 1); drawCmd(); $('cmdk-list').querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); cmdSel = Math.max(0, cmdSel - 1); drawCmd(); $('cmdk-list').querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }
            else if (e.key === 'Enter') { e.preventDefault(); const c = cmdItems[cmdSel]; if (c) { closeCmd(); c.fn(); } }
            else if (e.key === 'Escape') { e.preventDefault(); closeCmd(); }
        };
        function closeAll() { closeCmd(); closeGallery(); window.TorusVariations?.closeContactSheet?.(); pop.hidden = true; menuOwner = null; $('check-pop').hidden = true; }

        // ---------- resizable right panel & canvas backdrop ----------
        const resizer = $('side-resizer');
        function setSideWidth(w) {
            const clamped = Math.max(280, Math.min(480, Math.round(w)));
            document.documentElement.style.setProperty('--side', clamped + 'px');
            try { localStorage.setItem('texlab.sideWidth', String(clamped)); } catch {}
            L.resizePlate();
        }
        try { const savedW = Number(localStorage.getItem('texlab.sideWidth')); if (savedW >= 280 && savedW <= 480) document.documentElement.style.setProperty('--side', savedW + 'px'); } catch {}
        if (resizer) {
            let rDrag = null;
            resizer.addEventListener('pointerdown', e => {
                if (e.button !== 0) return;
                e.preventDefault(); resizer.setPointerCapture(e.pointerId);
                rDrag = { x: e.clientX, w: $('dock').getBoundingClientRect().width };
                resizer.classList.add('dragging'); document.body.classList.add('resizing');
            });
            resizer.addEventListener('pointermove', e => { if (!rDrag) return; setSideWidth(rDrag.w + (rDrag.x - e.clientX)); });
            resizer.addEventListener('pointerup', () => { if (!rDrag) return; rDrag = null; resizer.classList.remove('dragging'); document.body.classList.remove('resizing'); });
            resizer.ondblclick = () => setSideWidth(348);
        }

        const BGS = [['studio', 'Studio'], ['black', 'Black'], ['mid', 'Mid grey'], ['checker', 'Checker']];
        let bgIdx = 0;
        try { const savedBg = localStorage.getItem('texlab.bg'); const i = BGS.findIndex(([k]) => k === savedBg); if (i >= 0) bgIdx = i; } catch {}
        function applyBackdrop() {
            const [k, label] = BGS[bgIdx];
            $('viewport').dataset.bg = k;
            const lb = $('bg-label'); if (lb) lb.textContent = label;
            try { localStorage.setItem('texlab.bg', k); } catch {}
        }
        function cycleBackdrop() { bgIdx = (bgIdx + 1) % BGS.length; applyBackdrop(); }
        $('bg-cycle')?.addEventListener('click', cycleBackdrop);
        applyBackdrop();

        // ---------- keyboard ----------
        const TOOL_KEYS = Object.fromEntries(TOOLS.filter(t => t !== '|').map(t => [t.key.toLowerCase(), t.id]));
        document.addEventListener('keydown', e => {
            if (e.key === ' ' && !typing(e) && !e.repeat) { spaceHeld = true; stage.classList.add('hand'); }
            if (!$('gallery').hidden || !$('cmdk').hidden || ($('sheet-modal') && !$('sheet-modal').hidden)) { if (e.key === 'Escape') closeAll(); return; }
            if (mod(e) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmd(); return; }
            if (typing(e)) return;
            const k = e.key.toLowerCase();
            if (mod(e)) {
                if (k === 'z' && !e.shiftKey) { e.preventDefault(); L.undo(); return; }
                if ((k === 'z' && e.shiftKey) || (k === 'y' && !mac)) { e.preventDefault(); L.redo(); return; }
                if (k === 'o') { e.preventDefault(); L.open(); return; }
                if (k === 's') { e.preventDefault(); if (!$('save-study').disabled) L.saveStudy(); return; }
                if (k === 'e' && e.altKey) { e.preventDefault(); if (!$('export').disabled) L.exportPng16(); return; }
                if (k === 'e' && e.shiftKey) { e.preventDefault(); if (!$('export').disabled) L.exportPng(); return; }
                if (k === 'p' && e.shiftKey) { e.preventDefault(); L.placeImage(); return; }
                if (k === 'j') { e.preventDefault(); if (lay()) L.duplicateLayer(lay().id); return; }
                if (k === ']') { e.preventDefault(); $('layer-up').click(); return; }
                if (k === '[') { e.preventDefault(); $('layer-down').click(); return; }
                if (k === '=' || k === '+') { e.preventDefault(); stepZoom(1); return; }
                if (k === '-') { e.preventDefault(); stepZoom(-1); return; }
                if (k === '0') { e.preventDefault(); fit(); return; }
                if (k === '1') { e.preventDefault(); actual(); return; }
                if (k === 'c' && e.shiftKey) { e.preventDefault(); check.toggle(); return; }
                if (k === 'd') { e.preventDefault(); if (lay()) setScope('all'); return; }
                return;
            }
            if (e.altKey) return;
            if (e.shiftKey && k === 's') { e.preventDefault(); window.TorusVariations?.capture(); return; }
            if (e.shiftKey && k === 'v') { e.preventDefault(); window.TorusVariations?.toggle(); return; }
            if (e.key === 'Escape') { closeAll(); if (tool !== 'move') setTool('move'); return; }
            if (e.key === 'Delete' || e.key === 'Backspace') { if (lay() && !e.target.closest('#plate')) { e.preventDefault(); L.removeLayer(lay().id); } return; }
            if (e.key === '\\') { e.preventDefault(); L.toggleCompare(); return; }
            if (e.key === '?') { e.preventDefault(); openCmd('shortcut'); return; }
            if (k === 'a' && !e.shiftKey) { e.preventDefault(); openGallery(); return; }
            if (e.key === 'Tab' && !e.target.closest('.side, .topbar, .toolbar')) { e.preventDefault(); $('maximize').click(); return; }
            if (TOOL_KEYS[k]) { const t = TOOLS.find(x => x.id === TOOL_KEYS[k]); if (!t.for || t.for.includes(lay()?.mode)) { e.preventDefault(); setTool(t.id); } }
        });
        document.addEventListener('keyup', e => { if (e.key === ' ') { spaceHeld = false; stage.classList.toggle('hand', tool === 'hand'); } });
        window.addEventListener('blur', () => { spaceHeld = false; stage.classList.toggle('hand', tool === 'hand'); });

        buildTools(); syncScope(); syncHistory(); applyView();
    });
})();
