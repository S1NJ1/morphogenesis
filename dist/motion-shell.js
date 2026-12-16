/* Morphogenesis shell: the modern-Premiere layer over motion.js. Top bar (undo, Check, search, import, save, export),
   the "what the effects go on" strip (clip and adjustment layers), Subject / World / Everywhere, the Keyframes view,
   the Add gallery (every look and effect previewed on the current frame), the command bar (Ctrl/Cmd+K) and panel resizing.
   Everything acts through window.TorusMotionLab, so motion.js keeps all its own logic. */
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    const mod = e => mac ? e.metaKey : e.ctrlKey;
    const keyName = k => k.replace('Mod', mac ? '⌘' : 'Ctrl').replace('Shift', mac ? '⇧' : 'Shift').replace(/\+/g, mac ? '' : '+');
    const typing = e => { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && !(t.tagName === 'INPUT' && t.type === 'range'); };

    document.addEventListener('DOMContentLoaded', () => {
        const M = window.TorusMotionLab, FX = window.TorusFX, GL = window.TorusMotionGL;
        if (!M || !FX) return;
        const S = M.state;
        $('mx-cmd-kbd').textContent = mac ? '⌘K' : 'Ctrl K';

        // ---------- top bar ----------
        $('mx-undo').onclick = () => M.stepUndo(-1);
        $('mx-redo').onclick = () => M.stepUndo(1);
        const syncHistory = () => { $('mx-undo').disabled = !S.clip || !M.canUndo(); $('mx-redo').disabled = !S.clip || !M.canRedo(); };
        setInterval(syncHistory, 600);
        const vm = $('view-mode');
        function setCheck(on) { vm.value = on ? 'check' : 'result'; vm.dispatchEvent(new Event('change')); syncCheck(); }
        const syncCheck = () => $('mx-check').setAttribute('aria-pressed', String(vm.value === 'check'));
        $('mx-check').onclick = () => setCheck(vm.value !== 'check');
        vm.addEventListener('change', syncCheck);

        // ---------- panel sizes: drag the gaps (side panel width, timeline height); double-click resets ----------
        const main = document.querySelector('.pp-main'), root = document.body;
        try { const v = JSON.parse(localStorage.getItem('morph.v2.layout') || 'null'); if (v?.side) main.style.setProperty('--side', v.side + 'px'); if (v?.keys) main.style.setProperty('--side-keys', v.keys + 'px'); if (v?.tlh) main.style.setProperty('--tlh', v.tlh + 'px'); } catch {}
        const gap = ev => {
            const ec = $('panel-ec').getBoundingClientRect(), tl = $('panel-timeline').getBoundingClientRect();
            if (Math.abs(ev.clientX - (ec.left - 5)) < 7 && ev.clientY < ec.bottom) return 'side';
            if (Math.abs(ev.clientY - (tl.top - 5)) < 7 && ev.clientX < tl.right) return 'tl';
            return null;
        };
        main.addEventListener('pointermove', ev => { if (ev.target === main && !main.dataset.drag) main.style.cursor = { side: 'col-resize', tl: 'row-resize' }[gap(ev)] || ''; });
        main.addEventListener('pointerdown', ev => {
            if (ev.target !== main) return;
            const which = gap(ev); if (!which) return;
            ev.preventDefault(); ev.stopImmediatePropagation(); main.setPointerCapture(ev.pointerId); main.dataset.drag = which;
            const box = main.getBoundingClientRect();
            const move = e => {
                if (which === 'side') { const w = Math.max(320, Math.min(box.width - 480, box.right - e.clientX - 15)); main.style.setProperty(root.classList.contains('keys') ? '--side-keys' : '--side', w + 'px'); }
                else { const h = Math.max(140, Math.min(box.height - 260, box.bottom - e.clientY - 33)); main.style.setProperty('--tlh', h + 'px'); }
                M.fitView();
            };
            const up = () => {
                main.removeEventListener('pointermove', move); main.removeEventListener('pointerup', up); delete main.dataset.drag;
                const num = k => parseFloat(main.style.getPropertyValue(k)) || undefined;
                try { localStorage.setItem('morph.v2.layout', JSON.stringify({ side: num('--side'), keys: num('--side-keys'), tlh: num('--tlh') })); } catch {}
                M.fitView();
            };
            main.addEventListener('pointermove', move); main.addEventListener('pointerup', up);
        }, true);
        main.addEventListener('dblclick', ev => { if (ev.target === main && gap(ev)) { for (const k of ['--side', '--side-keys', '--tlh']) main.style.removeProperty(k); try { localStorage.removeItem('morph.v2.layout'); } catch {} M.fitView(); } }, true);

        // ---------- Keyframes view ----------
        function setKeys(on) { root.classList.toggle('keys', on); $('mx-keys').setAttribute('aria-pressed', String(on)); requestAnimationFrame(() => { M.fitView(); M.buildEffects(); }); try { localStorage.setItem('morph.v2.keys', on ? '1' : ''); } catch {} }
        $('mx-keys').onclick = () => setKeys(!root.classList.contains('keys'));
        try { if (localStorage.getItem('morph.v2.keys')) setKeys(true); } catch {}

        // ---------- what the effects go on: the clip and each adjustment layer ----------
        function drawStrip() {
            const box = $('mx-layers');
            box.replaceChildren();
            if (!S.clip) { const s = document.createElement('span'); s.className = 'hint'; s.style.margin = '0'; s.textContent = 'Import a clip to start.'; box.append(s); return; }
            const mk = (id, name, sub, adj) => {
                const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-pressed', String((S.target || null) === id));
                const i = document.createElement('i'); if (adj) i.className = 'adj';
                const t = document.createElement('span'); t.textContent = name;
                b.append(i, t);
                if (sub) { const sm = document.createElement('small'); sm.textContent = sub; b.append(sm); }
                b.title = id ? 'Effects you add go on ' + name : 'Effects you add go on the clip';
                b.onclick = () => M.setTarget(id);
                return b;
            };
            box.append(mk(null, 'Clip', countFx(S.fx)));
            for (const L of [...S.layers].reverse()) box.append(mk(L.id, L.name, countFx(L.fx), true));
            const add = document.createElement('button'); add.type = 'button'; add.textContent = '+ Layer'; add.title = 'New adjustment layer (from In to Out, or the whole clip)';
            add.onclick = () => $('add-layer').click(); box.append(add);
        }
        const countFx = fx => { const n = FX.EFFECTS.filter(e => !e.always && fx?.[e.id]?.applied).length; return n ? n + ' fx' : ''; };

        // ---------- Subject · World · Everywhere ----------
        let pendingScope = null;
        function scopeNow() {
            const L = M.curLayer();
            if (L) { const t = L.mask?.type || 'none'; return t === 'none' ? 'all' : t === 'inA' ? 'subject' : t === 'outA' ? 'world' : 'custom'; }
            const ws = FX.EFFECTS.filter(e => !e.always && S.fx[e.id]?.applied).map(e => S.fx[e.id].where || 'all');
            if (!ws.length || ws.every(w => w === 'all')) return 'all';
            if (ws.every(w => w === 'inA')) return 'subject';
            if (ws.every(w => w === 'outA')) return 'world';
            return 'custom';
        }
        function syncScope() {
            const s = scopeNow(), has = M.hasGroupA();
            for (const b of $('mx-scope').querySelectorAll('button')) { b.setAttribute('aria-checked', String(b.dataset.scope === s)); if (b.dataset.scope === 'custom') b.hidden = s !== 'custom'; }
            $('mx-scope').querySelector('[data-scope=subject]').title = has ? 'Only on ' + M.groupAName(true).toLowerCase() : 'Track the subject first (box or click on the monitor), then apply only to it';
            $('mx-scope').querySelector('[data-scope=world]').title = has ? 'Everything except the subject' : 'Track the subject first, then apply to everything around it';
        }
        function setScope(scope) {
            if (!S.clip) return;
            if (scope !== 'all' && !M.hasGroupA()) {
                pendingScope = scope;
                M.showTab('passes');
                const pick = $('pick-subject'); if (!pick.disabled) pick.click();
                M.status('Drag a box around the subject on the monitor (or click it), then Track through the clip. The effects then go on the ' + (scope === 'world' ? 'world around it.' : 'subject.'));
                return;
            }
            const L = M.curLayer(), where = scope === 'subject' ? 'inA' : scope === 'world' ? 'outA' : 'all';
            if (L) { L.mask ||= {}; L.mask.type = scope === 'all' ? 'none' : where; }
            else for (const e of FX.EFFECTS) if (!e.always && S.fx[e.id]) S.fx[e.id].where = where;
            M.buildEffects(); M.changed(); syncScope();
            M.status(scope === 'all' ? 'Everywhere' : scope === 'subject' ? 'Only on the subject' : 'Everything except the subject');
        }
        for (const b of $('mx-scope').querySelectorAll('button')) b.onclick = () => { if (b.dataset.scope !== 'custom') setScope(b.dataset.scope); };
        setInterval(() => { if (pendingScope && M.hasGroupA()) { const s = pendingScope; pendingScope = null; M.showTab('ec'); setScope(s); } }, 700);

        window.addEventListener('morph:effects', () => { drawStrip(); syncScope(); });
        window.addEventListener('morph:layers', () => { drawStrip(); syncScope(); });

        // ---------- the Add gallery: each look and effect previewed on the current frame ----------
        const TW = 320, TH = 180;
        let eng = null, base = null, cache = new Map(), queue = [], running = false;
        function snapshot() {
            const v = $('view'); if (!v || v.width < 2) return null;
            const c = document.createElement('canvas'); c.width = TW; c.height = TH;
            const g = c.getContext('2d'), s = Math.max(TW / v.width, TH / v.height), w = v.width * s, h = v.height * s;
            g.fillStyle = '#000'; g.fillRect(0, 0, TW, TH); g.drawImage(v, (TW - w) / 2, (TH - h) / 2, w, h);
            return c;
        }
        function renderThumb(fx) {
            eng ||= GL.create(TW, TH, { historyBudget: 1 });
            eng.reset?.();
            const ef = FX.engineFx(fx, 0, { luts: S.luts, depth: null });
            for (const k of ['time', 'echo', 'emanate', 'meltdown']) delete ef[k];
            if (ef.dither) ef.dither.stick = false;
            eng.frame(base, null, ef, { t: 0, frameIndex: 0 });
            const c = document.createElement('canvas'); c.width = TW; c.height = TH; c.getContext('2d').drawImage(eng.canvas, 0, 0);
            return c.toDataURL('image/jpeg', 0.85);
        }
        async function pump() {
            if (running) return; running = true;
            while (queue.length) {
                const j = queue.shift();
                if (cache.has(j.key)) { j.done(cache.get(j.key)); continue; }
                await new Promise(r => setTimeout(r, 0));
                try { const u = renderThumb(j.fx); cache.set(j.key, u); j.done(u); } catch (e) { console.warn(e); }
            }
            running = false;
        }
        const fxWith = (vals) => { const f = FX.defaults(); for (const [id, v] of Object.entries(vals || {})) if (f[id]) Object.assign(f[id], v, { on: v.on !== false, applied: true }); return f; };
        const MOVES = new Set(['time', 'echo', 'emanate', 'meltdown', 'field']);
        const TAB_OF = { Lens: 'light', Matter: 'light', Film: 'film', Time: 'time', Torus: 'time', Holographic: 'signal', Digital: 'signal', Analog: 'signal', Cybernetic: 'signal' };
        const TABS = [['all', 'All'], ['looks', 'Looks'], ['light', 'Light & lens'], ['film', 'Film & colour'], ['signal', 'Holo, digital & analog'], ['time', 'Time & Torus']];
        function catalogue() {
            const items = [];
            for (const [name, fx] of Object.entries(FX.STARTS)) if (name !== 'Clean') items.push({ tab: 'looks', group: 'Looks: replace the effects on ' + targetLabel(), kind: 'start', name, detail: Object.keys(fx).map(id => FX.EFFECTS.find(e => e.id === id)?.name).filter(Boolean).join(' · '), fx: fxWith(fx), moves: Object.keys(fx).some(id => MOVES.has(id)) });
            for (const [name, P] of Object.entries(FX.LAYERED)) {
                const all = { ...(P.clip || {}) }; for (const ly of P.layers || []) Object.assign(all, ly.fx);
                items.push({ tab: 'looks', group: 'Layered looks: subject and world on their own layers', kind: 'layered', name, detail: P.detail, fx: fxWith(all), badge: 'Subject · World', moves: Object.keys(all).some(id => MOVES.has(id)) });
            }
            for (const e of FX.EFFECTS) {
                if (e.always) continue;
                items.push({ tab: TAB_OF[e.stage] || 'film', group: e.stage, kind: 'fx', id: e.id, name: e.name, detail: e.detail.split('. ')[0] + '.', fx: fxWith({ [e.id]: {} }), moves: MOVES.has(e.id), on: !!M.targetFx()[e.id]?.applied });
            }
            return items;
        }
        const targetLabel = () => M.curLayer()?.name || 'the clip';
        let tab = 'all';
        function openGallery(t) {
            if (!S.clip) { M.report('Import a clip first.'); return; }
            closeAll(); tab = t || tab;
            const b = snapshot(); if (!b) return;
            base = b; cache = new Map(); queue = [];
            $('gallery-target').textContent = targetLabel();
            $('gallery').hidden = false; $('gallery-q').value = ''; draw();
            setTimeout(() => $('gallery-q').focus(), 30);
        }
        function closeGallery() { $('gallery').hidden = true; queue = []; }
        function draw() {
            const q = $('gallery-q').value.trim().toLowerCase(), body = $('gallery-body');
            $('gallery-tabs').replaceChildren(...TABS.map(([k, n]) => { const b = document.createElement('button'); b.type = 'button'; b.role = 'tab'; b.textContent = n; b.setAttribute('aria-selected', String(k === tab)); b.onclick = () => { tab = k; draw(); }; return b; }));
            const items = catalogue().filter(it => (tab === 'all' || it.tab === tab) && (!q || (it.name + ' ' + it.detail + ' ' + it.group).toLowerCase().includes(q)));
            body.replaceChildren();
            let group = null, grid = null;
            for (const it of items) {
                if (it.group !== group) { group = it.group; const h = document.createElement('div'); h.className = 'gal-group'; h.textContent = group; grid = document.createElement('div'); grid.className = 'gal-grid'; body.append(h, grid); }
                const b = document.createElement('button'); b.type = 'button'; b.className = 'gcard' + (it.on ? ' on' : ''); b.title = it.detail;
                const th = document.createElement('div'); th.className = 'gthumb loading';
                const img = document.createElement('img'); img.alt = ''; th.append(img);
                const badge = it.badge || (it.moves ? 'Moves in time' : '');
                if (badge) { const bd = document.createElement('span'); bd.className = 'gbadge'; bd.textContent = badge; th.append(bd); }
                const tx = document.createElement('div'); tx.className = 'gtext'; tx.innerHTML = '<b></b><span></span>'; tx.firstChild.textContent = it.name; tx.lastChild.textContent = it.detail;
                b.append(th, tx);
                const key = it.kind + ':' + it.name;
                queue.push({ key, fx: it.fx, done: u => { img.src = u; th.classList.remove('loading'); } }); pump();
                b.onclick = () => {
                    closeGallery();
                    if (it.kind === 'fx') { M.applyEffect(it.id); M.status(it.name + ' added to ' + targetLabel() + '.'); }
                    else if (it.kind === 'start') M.applyStart(it.name);
                    else M.applyLayered(it.name);
                    M.showTab('ec');
                };
                grid.append(b);
            }
            if (!items.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'Nothing matches “' + q + '”.'; body.append(p); }
        }
        $('mx-add').onclick = () => openGallery();
        $('gallery-close').onclick = closeGallery;
        $('gallery').onclick = e => { if (e.target === $('gallery')) closeGallery(); };
        $('gallery-q').oninput = draw;

        // ---------- command bar (Ctrl/Cmd+K) ----------
        function commands() {
            const c = [], add = (group, label, fn, key = '', when = () => true) => c.push({ group, label, fn, key, when });
            const has = () => !!S.clip;
            add('Actions', 'Add a look or effect…', () => openGallery(), 'A', has);
            add('Actions', 'Import a video clip…', () => $('open-clip').click(), 'Mod+I');
            add('Actions', 'Import an image…', () => $('open-image').click());
            add('Actions', 'Import a frames folder…', () => $('open-frames').click());
            add('Actions', 'Render In to Out', () => $('render-preview').click(), 'Enter', () => !$('render-preview').disabled);
            add('Actions', 'Export…', () => $('export-open').click(), 'Mod+M', () => !$('export-open').disabled);
            add('Actions', 'Save setup', () => $('save-setup').click(), 'Mod+S', has);
            add('Actions', 'Open a setup…', () => $('open-setup').click());
            add('Actions', 'Undo', () => M.stepUndo(-1), 'Mod+Z', has);
            add('Actions', 'Redo', () => M.stepUndo(1), 'Mod+Shift+Z', has);
            add('Actions', 'Check: where the eye goes', () => setCheck(vm.value !== 'check'), '', has);
            add('Actions', 'Compare with the original', () => $('compare-btn').click(), '\\', has);
            add('Actions', 'Show or hide keyframe lanes', () => setKeys(!root.classList.contains('keys')));
            add('Layers', 'New adjustment layer', () => $('add-layer').click(), '', has);
            add('Layers', 'Apply to the subject only', () => setScope('subject'), '', has);
            add('Layers', 'Apply to the world (all but the subject)', () => setScope('world'), '', has);
            add('Layers', 'Apply everywhere', () => setScope('all'), '', has);
            add('Subject & sound', 'Pick and track the subject', () => { M.showTab('passes'); $('pick-subject').click(); }, '', has);
            add('Subject & sound', 'Use the clip’s sound', () => $('use-clip-sound').click(), '', () => !$('use-clip-sound').disabled);
            add('Subject & sound', 'Load a soundtrack…', () => $('load-sound').click(), '', () => !$('load-sound').disabled);
            add('Subject & sound', 'Estimate depth (AI)', () => $('est-depth').click(), '', () => !$('est-depth').disabled);
            for (const it of catalogue()) add(it.kind === 'fx' ? 'Add effect' : 'Looks', (it.kind === 'fx' ? 'Add ' : 'Look: ') + it.name, () => { if (it.kind === 'fx') M.applyEffect(it.id); else if (it.kind === 'start') M.applyStart(it.name); else M.applyLayered(it.name); M.showTab('ec'); }, '', has);
            return c;
        }
        let sel = 0, items = [];
        const score = (label, q) => { const s = label.toLowerCase(); if (!q) return 1; if (s.startsWith(q)) return 3; if (s.split(/[\s:·]+/).some(w => w.startsWith(q))) return 2; if (s.includes(q)) return 1; let i = 0; for (const ch of s) if (ch === q[i]) i++; return i === q.length ? 0.5 : 0; };
        function openCmd() { closeAll(); $('cmdk').hidden = false; $('cmdk-q').value = ''; sel = 0; drawCmd(); setTimeout(() => $('cmdk-q').focus(), 20); }
        function closeCmd() { $('cmdk').hidden = true; }
        function drawCmd() {
            const q = $('cmdk-q').value.trim().toLowerCase(), list = $('cmdk-list');
            items = commands().filter(c => c.when()).map(c => ({ ...c, s: score(c.label, q) })).filter(c => c.s > 0);
            if (q) items.sort((a, b) => b.s - a.s);
            items = items.slice(0, 60); sel = Math.min(sel, Math.max(0, items.length - 1));
            list.replaceChildren(); let grp = null;
            items.forEach((c, i) => {
                if (!q && c.group !== grp) { grp = c.group; const h = document.createElement('div'); h.className = 'grp'; h.textContent = grp; list.append(h); }
                const b = document.createElement('button'); b.type = 'button'; b.role = 'option'; b.setAttribute('aria-selected', String(i === sel)); b.textContent = c.label;
                if (c.key) { const k = document.createElement('kbd'); k.textContent = keyName(c.key); b.append(k); }
                b.onmouseenter = () => { sel = i; for (const x of list.querySelectorAll('button')) x.setAttribute('aria-selected', String(x === b)); };
                b.onclick = () => { closeCmd(); c.fn(); };
                list.append(b);
            });
        }
        $('mx-cmd').onclick = openCmd;
        $('cmdk-q').oninput = () => { sel = 0; drawCmd(); };
        $('cmdk').onclick = e => { if (e.target === $('cmdk')) closeCmd(); };
        $('cmdk-q').onkeydown = e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); drawCmd(); $('cmdk-list').querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); drawCmd(); $('cmdk-list').querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }
            else if (e.key === 'Enter') { e.preventDefault(); const c = items[sel]; if (c) { closeCmd(); c.fn(); } }
            else if (e.key === 'Escape') { e.preventDefault(); closeCmd(); }
        };
        function closeAll() { closeCmd(); closeGallery(); }

        // ---------- keys (capture, so motion.js's shortcuts don't fire while a dialog is open) ----------
        document.addEventListener('keydown', e => {
            const open = !$('gallery').hidden || !$('cmdk').hidden;
            if (open) { if (e.key === 'Escape') { e.preventDefault(); closeAll(); } if (!typing(e)) e.stopImmediatePropagation(); return; }
            if (mod(e) && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopImmediatePropagation(); openCmd(); return; }
            if (typing(e) || mod(e) || e.altKey) return;
            if (e.key.toLowerCase() === 'a' && !e.shiftKey && S.clip) { e.preventDefault(); e.stopImmediatePropagation(); openGallery(); }
        }, true);

        drawStrip(); syncScope(); syncHistory(); syncCheck();
    });
})();
