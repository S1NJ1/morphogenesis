/* Torus Texture Lab · Variations, A/B Compare (Wipe & Side-by-Side) & Labelled Contact Sheets.
   Zero-dependency studio module wired through window.TorusLab.
   Preserves .torus study bit-identity, locked fibre geometry, transparency and undo history. */
(() => {
    'use strict';
    const $ = (id) => document.getElementById(id);

    const state = {
        items: [],         // { id, name, createdAt, starred, stack, summary, thumb, key }
        serial: 0,
        open: false,
        filterStarred: false,
        cmpMode: 'wipe',   // 'wipe' | 'duo'
        leftId: 'original',
        rightId: 'current',
        sheetOpts: {
            includeOriginal: true,
            includeCurrent: false,
            starredOnly: false,
            showRecipes: true,
            cols: 'auto',
            width: 2400,
        },
        sheetBusy: false,
        renderCache: new Map(), // key -> dataURL / offscreen canvas for compare
    };

    function readyLab() { return window.TorusLab; }

    function summarizeStack(stack) {
        const L = readyLab();
        const vis = (stack?.layers || []).filter((l) => l.visible && (l.settings?.intensity ?? 100) > 0);
        if (!vis.length) return 'Original · no active layers';
        const names = vis.map((l) => l.name || L?.presets?.[l.mode]?.name || l.mode);
        const head = names.slice(0, 3).join(' · ');
        const more = names.length > 3 ? ` +${names.length - 3}` : '';
        return `${vis.length} layer${vis.length > 1 ? 's' : ''} · ${head}${more}`;
    }

    function autoName(stack, index) {
        const L = readyLab();
        const vis = (stack?.layers || []).filter((l) => l.visible && (l.settings?.intensity ?? 100) > 0);
        const tag = String(index).padStart(2, '0');
        if (!vis.length) return `${tag} · Original`;
        const top = vis[vis.length - 1];
        const base = top.name || L?.presets?.[top.mode]?.name || top.mode;
        if (vis.length === 1) return `${tag} · ${base}`;
        return `${tag} · ${base} +${vis.length - 1}`;
    }

    function snapThumb(canvas) {
        if (!canvas || !canvas.width || !canvas.height) return '';
        const maxSide = 360;
        const s = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
        const w = Math.max(2, Math.round(canvas.width * s));
        const h = Math.max(2, Math.round(canvas.height * s));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const g = c.getContext('2d');
        g.fillStyle = '#0d0d10';
        g.fillRect(0, 0, w, h);
        g.drawImage(canvas, 0, 0, w, h);
        return c.toDataURL('image/jpeg', 0.88);
    }

    async function renderThumbForStack(stack) {
        const L = readyLab();
        if (!L?.state?.image) return '';
        const img = L.state.image;
        const maxSide = 360;
        const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(2, Math.round(img.naturalWidth * s));
        const h = Math.max(2, Math.round(img.naturalHeight * s));
        const c = await L.renderStack(stack, w, h);
        if (!c) return '';
        const url = snapThumb(c);
        c.width = c.height = 1;
        return url;
    }

    function labelOf(id) {
        if (id === 'original') return 'Original';
        if (id === 'current') return 'Current';
        return state.items.find((v) => v.id === id)?.name || 'Variation';
    }

    function stackOf(id) {
        const L = readyLab();
        if (id === 'original') return { selectedId: null, layers: [] };
        if (id === 'current') return L.captureState();
        return state.items.find((v) => v.id === id)?.stack || null;
    }

    // ---------- Core Variation CRUD ----------
    function capture(customName) {
        const L = readyLab();
        if (!L?.state?.image) { L?.report('Open an image before saving a variation.'); return null; }
        const stack = L.captureState();
        const key = L.stateKey(stack);
        const num = ++state.serial;
        const item = {
            id: 'var-' + num,
            name: (customName && String(customName).trim()) || autoName(stack, num),
            createdAt: Date.now(),
            starred: false,
            stack,
            summary: summarizeStack(stack),
            thumb: snapThumb($('art')),
            key,
        };
        state.items.push(item);
        if (!state.open) setOpen(true);
        else drawTray();
        syncBadge();
        syncCompareBar();
        L.status(`Saved variation “${item.name}”`);
        return item;
    }

    function apply(id) {
        const L = readyLab();
        const v = state.items.find((x) => x.id === id);
        if (!v || !L) return false;
        L.restoreState(v.stack, `Loaded variation “${v.name}”`);
        drawTray();
        syncCompareBar();
        if (L.state.compare) refreshCompareCanvases();
        return true;
    }

    function rename(id, nextName) {
        const v = state.items.find((x) => x.id === id);
        if (!v) return;
        const clean = String(nextName || '').trim().slice(0, 64);
        if (!clean) return;
        v.name = clean;
        drawTray();
        syncCompareBar();
    }

    function toggleStar(id) {
        const v = state.items.find((x) => x.id === id);
        if (!v) return;
        v.starred = !v.starred;
        if (!state.items.some((x) => x.starred)) state.filterStarred = false;
        drawTray();
    }

    function remove(id) {
        const idx = state.items.findIndex((x) => x.id === id);
        if (idx < 0) return;
        const [removed] = state.items.splice(idx, 1);
        if (state.leftId === id) state.leftId = 'original';
        if (state.rightId === id) state.rightId = 'current';
        if (!state.items.some((x) => x.starred)) state.filterStarred = false;
        drawTray();
        syncBadge();
        syncCompareBar();
        if (readyLab()?.state?.compare) refreshCompareCanvases();
        readyLab()?.status(`Removed variation “${removed.name}”`);
    }

    function setOpen(on) {
        state.open = !!on;
        const tray = $('vars-tray');
        if (tray) tray.hidden = !state.open;
        document.body.classList.toggle('vars-open', state.open);
        const btn = $('vars-toggle');
        if (btn) btn.setAttribute('aria-pressed', String(state.open));
        if (state.open) drawTray();
        setTimeout(() => readyLab()?.resizePlate(), 30);
    }

    function toggle() { setOpen(!state.open); }

    function syncBadge() {
        const badge = $('vars-count');
        if (!badge) return;
        badge.textContent = String(state.items.length);
        badge.hidden = state.items.length === 0;
    }

    // ---------- Variations Filmstrip UI ----------
    function drawTray() {
        const strip = $('vars-strip'), empty = $('vars-empty'), filterBtn = $('vars-filter-star');
        const sheetBtn = $('vars-sheet-btn'), cmpBtn = $('vars-compare-btn');
        if (!strip) return;
        const L = readyLab();
        const curKey = L?.state?.image ? L.stateKey() : '';
        const starCount = state.items.filter((v) => v.starred).length;

        if (filterBtn) {
            filterBtn.hidden = starCount === 0;
            filterBtn.setAttribute('aria-pressed', String(state.filterStarred));
            filterBtn.textContent = `★ ${starCount}`;
        }
        if (sheetBtn) sheetBtn.disabled = !L?.state?.image || state.items.length === 0;
        if (cmpBtn) cmpBtn.disabled = !L?.state?.image;

        const visible = state.filterStarred ? state.items.filter((v) => v.starred) : state.items;
        if (empty) empty.hidden = visible.length > 0;
        strip.replaceChildren();

        visible.forEach((v) => {
            const isActive = curKey && v.key === curKey;
            const isLeft = L?.state?.compare && state.leftId === v.id;
            const isRight = L?.state?.compare && state.rightId === v.id;
            const card = document.createElement('div');
            card.className = 'vcard';
            card.dataset.varId = v.id;
            if (isActive) card.classList.add('active');
            if (v.starred) card.classList.add('starred');
            if (isLeft || isRight) card.classList.add('in-compare');

            const thumbWrap = document.createElement('button');
            thumbWrap.type = 'button';
            thumbWrap.className = 'vthumb';
            thumbWrap.title = `Load “${v.name}” into stack (undoable)`;
            thumbWrap.onclick = () => apply(v.id);

            const img = document.createElement('img');
            img.alt = v.name;
            img.draggable = false;
            if (v.thumb) img.src = v.thumb;
            thumbWrap.append(img);

            if (isLeft || isRight) {
                const tag = document.createElement('span');
                tag.className = 'vbadge-cmp';
                tag.textContent = isLeft && isRight ? 'A·B' : isLeft ? 'A' : 'B';
                thumbWrap.append(tag);
            } else if (isActive) {
                const tag = document.createElement('span');
                tag.className = 'vbadge-live';
                tag.textContent = 'Live';
                thumbWrap.append(tag);
            }

            const starBtn = document.createElement('button');
            starBtn.type = 'button';
            starBtn.className = 'vstar';
            starBtn.setAttribute('aria-pressed', String(v.starred));
            starBtn.title = v.starred ? 'Unstar variation' : 'Star as keeper';
            starBtn.innerHTML = '<svg><use href="#i-star"/></svg>';
            starBtn.onclick = (e) => { e.stopPropagation(); toggleStar(v.id); };

            const actions = document.createElement('div');
            actions.className = 'vactions';
            const abBtn = document.createElement('button');
            abBtn.type = 'button';
            abBtn.textContent = 'A/B';
            abBtn.title = 'Compare side-by-side against Current';
            abBtn.onclick = (e) => { e.stopPropagation(); startCompare('duo', v.id, 'current'); };

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'danger';
            delBtn.title = 'Delete variation';
            delBtn.setAttribute('aria-label', 'Delete ' + v.name);
            delBtn.innerHTML = '<svg><use href="#i-close"/></svg>';
            delBtn.onclick = (e) => { e.stopPropagation(); remove(v.id); };
            actions.append(abBtn, delBtn);

            const meta = document.createElement('div');
            meta.className = 'vmeta';
            const title = document.createElement('span');
            title.className = 'vname';
            title.textContent = v.name;
            title.title = 'Double-click to rename';
            title.ondblclick = (e) => {
                e.stopPropagation();
                const inp = document.createElement('input');
                inp.value = v.name;
                inp.setAttribute('aria-label', 'Variation name');
                title.replaceWith(inp);
                inp.focus(); inp.select();
                let doneOnce = false;
                const finish = (ok) => {
                    if (doneOnce) return;
                    doneOnce = true;
                    if (ok && inp.value.trim()) rename(v.id, inp.value.trim());
                    else drawTray();
                };
                inp.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); };
                inp.onblur = () => finish(true);
            };
            const sub = document.createElement('span');
            sub.className = 'vsub';
            sub.textContent = v.summary;
            meta.append(title, sub);

            card.append(thumbWrap, starBtn, actions, meta);
            strip.append(card);
        });
    }

    // ---------- Upgraded Compare: Split Wipe & Side-by-Side (2-Up) ----------
    let cmpSeq = 0;

    function startCompare(mode = state.cmpMode, leftId = state.leftId, rightId = state.rightId) {
        const L = readyLab();
        if (!L?.state?.image) return;
        state.cmpMode = mode === 'duo' ? 'duo' : 'wipe';
        state.leftId = leftId || 'original';
        state.rightId = rightId || 'current';
        if (!L.state.compare) L.toggleCompare();
        else {
            syncCompareBar();
            refreshCompareCanvases();
        }
    }

    function setCompareMode(mode) {
        state.cmpMode = mode === 'duo' ? 'duo' : 'wipe';
        syncCompareBar();
        refreshCompareCanvases();
    }

    function fillCompareSelect(sel, selected) {
        if (!sel) return;
        sel.replaceChildren();
        const opts = [
            ['original', 'Original'],
            ['current', 'Current stack'],
            ...state.items.map((v) => [v.id, (v.starred ? '★ ' : '') + v.name]),
        ];
        for (const [val, text] of opts) {
            const o = document.createElement('option');
            o.value = val; o.textContent = text;
            sel.append(o);
        }
        sel.value = opts.some(([v]) => v === selected) ? selected : opts[0][0];
    }

    function syncCompareBar() {
        const L = readyLab();
        const bar = $('compare-bar'), duo = $('compare-duo'), plate = $('plate'), cmpB = $('compare-b');
        if (!bar) return;
        const on = !!(L?.state?.compare && L?.state?.image);
        bar.hidden = !on;
        document.body.classList.toggle('compare-active', on);
        document.body.classList.toggle('compare-duo-active', on && state.cmpMode === 'duo');
        if (duo) duo.hidden = !(on && state.cmpMode === 'duo');
        if (plate) plate.hidden = on && state.cmpMode === 'duo';
        if (cmpB && (!on || state.cmpMode === 'duo' || state.rightId === 'current')) cmpB.hidden = true;

        if (!on) {
            // Restore original preview into #before so classic compare is always clean
            const src = L?.source?.();
            const bef = $('before');
            if (src && bef && bef.width && bef.height) {
                const g = bef.getContext('2d');
                g.clearRect(0, 0, bef.width, bef.height);
                g.drawImage(src, 0, 0, bef.width, bef.height);
            }
            const tOrig = document.querySelector('.tag-original'), tTex = document.querySelector('.tag-texture');
            if (tOrig) tOrig.textContent = 'Original';
            if (tTex) tTex.textContent = 'Now';
            drawTray();
            return;
        }

        for (const b of bar.querySelectorAll('[data-cmp-mode]')) {
            b.setAttribute('aria-pressed', String(b.dataset.cmpMode === state.cmpMode));
        }
        fillCompareSelect($('cmp-left'), state.leftId);
        fillCompareSelect($('cmp-right'), state.rightId);
        state.leftId = $('cmp-left').value;
        state.rightId = $('cmp-right').value;

        const useA = $('cmp-use-a'), useB = $('cmp-use-b');
        const canUseA = state.leftId !== 'current' && (state.leftId === 'original' || state.items.some((v) => v.id === state.leftId));
        const canUseB = state.rightId !== 'current' && (state.rightId === 'original' || state.items.some((v) => v.id === state.rightId));
        if (useA) { useA.hidden = !canUseA || state.cmpMode === 'duo'; useA.title = `Load ${labelOf(state.leftId)} into live stack`; }
        if (useB) { useB.hidden = !canUseB || state.cmpMode === 'duo'; useB.title = `Load ${labelOf(state.rightId)} into live stack`; }
        if (L) L.status(`Comparing ${labelOf(state.leftId)} and ${labelOf(state.rightId)}`);

        const tOrig = document.querySelector('.tag-original'), tTex = document.querySelector('.tag-texture');
        if (tOrig) tOrig.textContent = labelOf(state.leftId);
        if (tTex) tTex.textContent = labelOf(state.rightId);
        const duoLabelA = $('duo-label-a'), duoLabelB = $('duo-label-b');
        if (duoLabelA) duoLabelA.textContent = 'A · ' + labelOf(state.leftId);
        if (duoLabelB) duoLabelB.textContent = 'B · ' + labelOf(state.rightId);
        const duoKeepA = $('duo-keep-a'), duoKeepB = $('duo-keep-b');
        if (duoKeepA) duoKeepA.hidden = !canUseA;
        if (duoKeepB) duoKeepB.hidden = !canUseB;
        drawTray();
    }

    async function renderTargetCanvas(id, w, h) {
        const L = readyLab();
        if (id === 'original') {
            const src = L.source();
            const c = document.createElement('canvas'); c.width = w; c.height = h;
            c.getContext('2d').drawImage(src, 0, 0, w, h);
            return c;
        }
        if (id === 'current') {
            const art = $('art');
            const c = document.createElement('canvas'); c.width = w; c.height = h;
            c.getContext('2d').drawImage(art, 0, 0, w, h);
            return c;
        }
        const stack = stackOf(id);
        if (!stack) return null;
        return await L.renderStack(stack, w, h);
    }

    async function refreshCompareCanvases() {
        const L = readyLab();
        if (!L?.state?.compare || !L?.state?.image) return;
        const seq = ++cmpSeq;
        const art = $('art');
        const w = art.width, h = art.height;
        if (!w || !h) return;

        if (state.cmpMode === 'wipe') {
            const bef = $('before'), cmpB = $('compare-b');
            const cA = await renderTargetCanvas(state.leftId, w, h);
            if (seq !== cmpSeq) { if (cA) cA.width = cA.height = 1; return; }
            if (cA && bef) {
                if (bef.width !== w) bef.width = w;
                if (bef.height !== h) bef.height = h;
                const g = bef.getContext('2d');
                g.clearRect(0, 0, w, h);
                g.drawImage(cA, 0, 0, w, h);
                cA.width = cA.height = 1;
            }
            if (state.rightId === 'current') {
                if (cmpB) cmpB.hidden = true;
            } else {
                const cB = await renderTargetCanvas(state.rightId, w, h);
                if (seq !== cmpSeq) { if (cB) cB.width = cB.height = 1; return; }
                if (cB && cmpB) {
                    cmpB.width = w; cmpB.height = h;
                    const g = cmpB.getContext('2d');
                    g.clearRect(0, 0, w, h);
                    g.drawImage(cB, 0, 0, w, h);
                    cmpB.hidden = false;
                    cB.width = cB.height = 1;
                }
            }
        } else {
            const duoA = $('duo-canvas-a'), duoB = $('duo-canvas-b');
            const [cA, cB] = await Promise.all([
                renderTargetCanvas(state.leftId, w, h),
                renderTargetCanvas(state.rightId, w, h),
            ]);
            if (seq !== cmpSeq) {
                if (cA) cA.width = cA.height = 1;
                if (cB) cB.width = cB.height = 1;
                return;
            }
            if (cA && duoA) {
                duoA.width = w; duoA.height = h;
                duoA.getContext('2d').drawImage(cA, 0, 0, w, h);
                cA.width = cA.height = 1;
            }
            if (cB && duoB) {
                duoB.width = w; duoB.height = h;
                duoB.getContext('2d').drawImage(cB, 0, 0, w, h);
                cB.width = cB.height = 1;
            }
            window.dispatchEvent(new CustomEvent('torus:view'));
        }
    }

    function promoteCompareSide(id) {
        const L = readyLab();
        if (!L) return;
        if (id === 'original') {
            L.restoreState({ selectedId: null, layers: [] }, 'Cleared stack to Original');
        } else {
            apply(id);
        }
        state.rightId = 'current';
        syncCompareBar();
        refreshCompareCanvases();
    }

    // ---------- Contact Sheet Renderer & Modal ----------
    function sheetEntries(opts = state.sheetOpts) {
        const L = readyLab();
        const list = [];
        if (opts.includeOriginal) {
            list.push({
                id: 'original',
                index: '00',
                name: 'Original',
                summary: 'Untreated plate',
                starred: false,
                stack: { selectedId: null, layers: [] },
            });
        }
        const pool = opts.starredOnly && state.items.some((v) => v.starred)
            ? state.items.filter((v) => v.starred)
            : state.items;
        pool.forEach((v, idx) => {
            list.push({
                id: v.id,
                index: String(idx + 1).padStart(2, '0'),
                name: v.name,
                summary: v.summary,
                starred: v.starred,
                stack: v.stack,
            });
        });
        if (opts.includeCurrent && L?.state?.image) {
            const cur = L.captureState();
            const curKey = L.stateKey(cur);
            if (!state.items.some((v) => v.key === curKey)) {
                list.push({
                    id: 'current',
                    index: 'NOW',
                    name: 'Current stack',
                    summary: summarizeStack(cur),
                    starred: false,
                    stack: cur,
                });
            }
        }
        return list;
    }

    function computeGrid(count, prefCols, aspect) {
        if (prefCols !== 'auto') {
            const c = Math.max(1, Math.min(count, Number(prefCols) || 2));
            return { cols: c, rows: Math.ceil(count / c) };
        }
        if (count <= 1) return { cols: 1, rows: 1 };
        if (count === 2) return { cols: 2, rows: 1 };
        if (count <= 4) return { cols: 2, rows: 2 };
        if (count <= 6) return { cols: aspect < 0.85 ? 3 : 3, rows: 2 };
        if (count <= 9) return { cols: 3, rows: 3 };
        return { cols: 4, rows: Math.ceil(count / 4) };
    }

    function truncateText(ctx, text, maxWidth) {
        if (ctx.measureText(text).width <= maxWidth) return text;
        let lo = 0, hi = text.length;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (ctx.measureText(text.slice(0, mid) + '…').width <= maxWidth) lo = mid;
            else hi = mid - 1;
        }
        return text.slice(0, Math.max(1, lo)) + '…';
    }

    async function renderContactSheet(customOpts = {}) {
        const L = readyLab();
        if (!L?.state?.image) throw Error('No artwork open.');
        const opts = { ...state.sheetOpts, ...customOpts };
        const entries = sheetEntries(opts);
        if (!entries.length) throw Error('Save at least one variation first.');

        const img = L.state.image;
        const aspect = img.naturalWidth / img.naturalHeight;
        const { cols, rows } = computeGrid(entries.length, opts.cols, aspect);

        const sheetW = Math.max(960, Math.min(6144, Number(opts.width) || 2400));
        const sc = sheetW / 2400;
        const pad = Math.round(52 * sc);
        const gap = Math.round(32 * sc);
        const headerH = Math.round(88 * sc);
        const labelH = Math.round((opts.showRecipes ? 58 : 36) * sc);
        const tileW = Math.max(120, Math.floor((sheetW - pad * 2 - gap * (cols - 1)) / cols));
        const tileH = Math.max(80, Math.round(tileW / aspect));
        const cellH = tileH + labelH;
        const sheetH = pad + headerH + rows * cellH + (rows - 1) * gap + pad;

        const canvas = document.createElement('canvas');
        canvas.width = sheetW;
        canvas.height = sheetH;
        const ctx = canvas.getContext('2d');

        // Deep neutral studio ink ground
        ctx.fillStyle = '#0d0d10';
        ctx.fillRect(0, 0, sheetW, sheetH);

        // Top studio header
        const docName = (L.state.name || 'Untitled').replace(/\.[^.]+$/, '');
        const dateStr = new Date().toISOString().slice(0, 10);
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = '#efe6cf';
        ctx.font = `600 ${Math.round(28 * sc)}px "Fira Sans", system-ui, sans-serif`;
        ctx.fillText(truncateText(ctx, docName, sheetW * 0.56), pad, pad + Math.round(32 * sc));

        ctx.fillStyle = '#8b8b96';
        ctx.font = `400 ${Math.round(16 * sc)}px "Fira Sans", system-ui, sans-serif`;
        const metaLeft = `TORUS TEXTURE LAB  ·  CONTACT SHEET  ·  ${entries.length} FRAMES  ·  ${img.naturalWidth} × ${img.naturalHeight}`;
        ctx.fillText(metaLeft, pad, pad + Math.round(60 * sc));

        ctx.textAlign = 'right';
        ctx.fillStyle = '#70707c';
        ctx.fillText(dateStr, sheetW - pad, pad + Math.round(60 * sc));
        ctx.textAlign = 'left';

        // Subtle header rule
        ctx.strokeStyle = 'rgba(255,255,255,0.09)';
        ctx.lineWidth = Math.max(1, Math.round(1.5 * sc));
        ctx.beginPath();
        ctx.moveTo(pad, pad + headerH - Math.round(14 * sc));
        ctx.lineTo(sheetW - pad, pad + headerH - Math.round(14 * sc));
        ctx.stroke();

        // Render each tile cleanly at exact tile dimensions
        for (let i = 0; i < entries.length; i++) {
            const e = entries[i];
            const col = i % cols;
            const row = Math.floor(i / cols);
            const x = pad + col * (tileW + gap);
            const y = pad + headerH + row * (cellH + gap);

            // Tile backing (supports transparent PNGs cleanly without washing out blacks)
            ctx.fillStyle = '#141418';
            ctx.fillRect(x, y, tileW, tileH);

            const rendered = await L.renderStack(e.stack, tileW, tileH);
            if (rendered) {
                ctx.drawImage(rendered, x, y, tileW, tileH);
                rendered.width = rendered.height = 1;
            }

            // Crisp frame hairline (Torus vellum highlight on starred winners)
            ctx.strokeStyle = e.starred ? 'rgba(239, 230, 207, 0.72)' : 'rgba(255, 255, 255, 0.11)';
            ctx.lineWidth = Math.max(1, Math.round((e.starred ? 2.5 : 1) * sc));
            ctx.strokeRect(x + 0.5, y + 0.5, tileW - 1, tileH - 1);

            // Corner star pill for starred keepers
            if (e.starred) {
                const bw = Math.round(34 * sc), bh = Math.round(28 * sc);
                const bx = x + tileW - bw - Math.round(10 * sc), by = y + Math.round(10 * sc);
                ctx.fillStyle = 'rgba(239, 230, 207, 0.94)';
                ctx.beginPath();
                ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, Math.round(6 * sc)) : ctx.rect(bx, by, bw, bh);
                ctx.fill();
                ctx.fillStyle = '#1c1810';
                ctx.font = `600 ${Math.round(16 * sc)}px "Fira Sans", system-ui, sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText('★', bx + bw / 2, by + bh / 2 + Math.round(1 * sc));
                ctx.textAlign = 'left';
                ctx.textBaseline = 'alphabetic';
            }

            // Label strip below tile
            const ly = y + tileH + Math.round(24 * sc);
            ctx.fillStyle = e.starred ? '#efe6cf' : '#ededf1';
            ctx.font = `600 ${Math.round(17 * sc)}px "Fira Sans", system-ui, sans-serif`;
            const titleText = (e.starred ? '★ ' : '') + e.name;
            ctx.fillText(truncateText(ctx, titleText, tileW - Math.round(48 * sc)), x, ly);

            ctx.textAlign = 'right';
            ctx.fillStyle = '#70707c';
            ctx.font = `500 ${Math.round(13 * sc)}px "Fira Sans", system-ui, sans-serif`;
            ctx.fillText(e.index, x + tileW, ly);
            ctx.textAlign = 'left';

            if (opts.showRecipes) {
                ctx.fillStyle = '#8b8b96';
                ctx.font = `400 ${Math.round(13.5 * sc)}px "Fira Sans", system-ui, sans-serif`;
                ctx.fillText(truncateText(ctx, e.summary, tileW), x, ly + Math.round(21 * sc));
            }
        }

        const blob = await new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(Error('PNG encoding failed'))), 'image/png'));
        return { canvas, blob, width: sheetW, height: sheetH, tiles: entries.length };
    }

    let previewSeq = 0;
    async function refreshSheetPreview() {
        const L = readyLab();
        const modal = $('sheet-modal'), cv = $('sheet-preview'), info = $('sheet-info'), exportBtn = $('sheet-export');
        if (!modal || modal.hidden || !cv) return;
        const entries = sheetEntries(state.sheetOpts);
        if (!entries.length) {
            if (info) info.textContent = 'Save at least one variation to generate a contact sheet.';
            if (exportBtn) exportBtn.disabled = true;
            return;
        }
        const seq = ++previewSeq;
        if (info) info.textContent = `Rendering preview (${entries.length} frames)…`;
        if (exportBtn) exportBtn.disabled = true;
        try {
            const res = await renderContactSheet({ ...state.sheetOpts, width: 1200 });
            if (seq !== previewSeq) { res.canvas.width = res.canvas.height = 1; return; }
            cv.width = res.canvas.width;
            cv.height = res.canvas.height;
            cv.getContext('2d').drawImage(res.canvas, 0, 0);
            res.canvas.width = res.canvas.height = 1;
            const scale = state.sheetOpts.width / 1200;
            const outW = state.sheetOpts.width;
            const outH = Math.round(cv.height * scale);
            if (info) info.textContent = `${entries.length} frames · Export size ${outW.toLocaleString()} × ${outH.toLocaleString()} px`;
            if (exportBtn) exportBtn.disabled = false;
        } catch (e) {
            if (info) info.textContent = 'Preview error: ' + (e.message || e);
        }
    }

    function openContactSheet() {
        const L = readyLab();
        if (!L?.state?.image) return;
        if (!state.items.length) {
            // Auto-capture current stack so 1-click contact sheet always works smoothly!
            capture();
        }
        const modal = $('sheet-modal');
        if (!modal) return;
        const curKey = L.stateKey();
        state.sheetOpts.includeCurrent = !state.items.some((v) => v.key === curKey);
        const hasStarred = state.items.some((v) => v.starred);
        if (!hasStarred) state.sheetOpts.starredOnly = false;

        $('sheet-inc-orig').checked = state.sheetOpts.includeOriginal;
        $('sheet-inc-cur').checked = state.sheetOpts.includeCurrent;
        $('sheet-starred').checked = state.sheetOpts.starredOnly;
        $('sheet-starred').disabled = !hasStarred;
        $('sheet-recipes').checked = state.sheetOpts.showRecipes;
        $('sheet-cols').value = String(state.sheetOpts.cols);
        $('sheet-width').value = String(state.sheetOpts.width);

        modal.hidden = false;
        refreshSheetPreview();
    }

    function closeContactSheet() {
        const modal = $('sheet-modal');
        if (modal) modal.hidden = true;
    }

    async function exportContactSheetNow() {
        if (state.sheetBusy) return;
        const L = readyLab(), btn = $('sheet-export'), info = $('sheet-info');
        if (!L?.state?.image) return;
        state.sheetBusy = true;
        if (btn) { btn.disabled = true; btn.textContent = 'Rendering sheet…'; }
        if (info) info.textContent = `Rendering full ${state.sheetOpts.width}px contact sheet…`;
        try {
            const res = await renderContactSheet(state.sheetOpts);
            const base = (L.state.name || 'artwork').replace(/\.[^.]+$/, '');
            L.downloadBlob(res.blob, `${base}-contact-sheet.png`);
            res.canvas.width = res.canvas.height = 1;
            L.status(`Exported contact sheet (${res.tiles} frames, ${res.width}×${res.height} px)`);
            closeContactSheet();
        } catch (e) {
            L.report('Contact sheet export failed: ' + (e.message || e));
        } finally {
            state.sheetBusy = false;
            if (btn) { btn.disabled = false; btn.textContent = 'Export Contact Sheet PNG'; }
        }
    }

    // ---------- Persistence for .torus studies (optional, non-breaking) ----------
    function exportData() {
        if (!state.items.length) return [];
        return state.items.map((v) => ({
            id: v.id,
            name: v.name,
            createdAt: v.createdAt,
            starred: !!v.starred,
            stack: v.stack,
            summary: v.summary,
        }));
    }

    function usedAssetIds() {
        const out = [];
        for (const v of state.items) {
            for (const l of v.stack?.layers || []) {
                if (l.asset) out.push(l.asset);
                if (l.region?.mask) out.push(l.region.mask);
            }
        }
        return out;
    }

    async function importData(list) {
        const L = readyLab();
        state.items = [];
        state.serial = 0;
        state.filterStarred = false;
        state.leftId = 'original';
        state.rightId = 'current';
        if (Array.isArray(list) && list.length) {
            for (const raw of list) {
                if (!raw || !raw.stack || !Array.isArray(raw.stack.layers)) continue;
                const num = ++state.serial;
                const item = {
                    id: typeof raw.id === 'string' ? raw.id : 'var-' + num,
                    name: typeof raw.name === 'string' ? raw.name : autoName(raw.stack, num),
                    createdAt: raw.createdAt || Date.now(),
                    starred: !!raw.starred,
                    stack: raw.stack,
                    summary: raw.summary || summarizeStack(raw.stack),
                    thumb: '',
                    key: L ? L.stateKey(raw.stack) : '',
                };
                state.items.push(item);
            }
            // Generate thumbnails asynchronously in the background
            for (const item of state.items) {
                try {
                    item.thumb = await renderThumbForStack(item.stack);
                    if (state.open) drawTray();
                } catch {}
            }
        }
        syncBadge();
        drawTray();
        syncCompareBar();
    }

    // ---------- DOM Wiring ----------
    document.addEventListener('DOMContentLoaded', () => {
        const L = readyLab();
        if (!L) return;

        $('vars-toggle')?.addEventListener('click', toggle);
        $('vars-close')?.addEventListener('click', () => setOpen(false));
        $('snap-btn')?.addEventListener('click', () => capture());
        $('vars-snap-btn')?.addEventListener('click', () => capture());
        $('vars-sheet-btn')?.addEventListener('click', openContactSheet);
        $('vars-compare-btn')?.addEventListener('click', () => {
            if (state.items.length >= 2) {
                const a = state.items[state.items.length - 2].id;
                const b = state.items[state.items.length - 1].id;
                startCompare('duo', a, b);
            } else if (state.items.length === 1) {
                startCompare('duo', state.items[0].id, 'current');
            } else {
                startCompare('duo', 'original', 'current');
            }
        });
        $('vars-filter-star')?.addEventListener('click', () => {
            state.filterStarred = !state.filterStarred;
            drawTray();
        });

        // Compare bar controls
        for (const b of document.querySelectorAll('#compare-bar [data-cmp-mode]')) {
            b.addEventListener('click', () => setCompareMode(b.dataset.cmpMode));
        }
        $('cmp-left')?.addEventListener('change', (e) => { state.leftId = e.target.value; syncCompareBar(); refreshCompareCanvases(); });
        $('cmp-right')?.addEventListener('change', (e) => { state.rightId = e.target.value; syncCompareBar(); refreshCompareCanvases(); });
        $('cmp-swap')?.addEventListener('click', () => {
            [state.leftId, state.rightId] = [state.rightId, state.leftId];
            syncCompareBar();
            refreshCompareCanvases();
        });
        $('cmp-use-a')?.addEventListener('click', () => promoteCompareSide(state.leftId));
        $('cmp-use-b')?.addEventListener('click', () => promoteCompareSide(state.rightId));
        $('duo-keep-a')?.addEventListener('click', () => promoteCompareSide(state.leftId));
        $('duo-keep-b')?.addEventListener('click', () => promoteCompareSide(state.rightId));
        $('cmp-close')?.addEventListener('click', () => { if (L.state.compare) L.toggleCompare(); });

        // Contact Sheet modal controls
        $('sheet-close')?.addEventListener('click', closeContactSheet);
        $('sheet-modal')?.addEventListener('click', (e) => { if (e.target === $('sheet-modal')) closeContactSheet(); });
        $('sheet-modal')?.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeContactSheet(); } });
        $('sheet-inc-orig')?.addEventListener('change', (e) => { state.sheetOpts.includeOriginal = e.target.checked; refreshSheetPreview(); });
        $('sheet-inc-cur')?.addEventListener('change', (e) => { state.sheetOpts.includeCurrent = e.target.checked; refreshSheetPreview(); });
        $('sheet-starred')?.addEventListener('change', (e) => { state.sheetOpts.starredOnly = e.target.checked; refreshSheetPreview(); });
        $('sheet-recipes')?.addEventListener('change', (e) => { state.sheetOpts.showRecipes = e.target.checked; refreshSheetPreview(); });
        $('sheet-cols')?.addEventListener('change', (e) => { state.sheetOpts.cols = e.target.value; refreshSheetPreview(); });
        $('sheet-width')?.addEventListener('change', (e) => { state.sheetOpts.width = Number(e.target.value) || 2400; refreshSheetPreview(); });
        $('sheet-export')?.addEventListener('click', exportContactSheetNow);

        // Observe Compare state toggles from studio.js
        const cmpBtn = $('compare');
        if (cmpBtn) {
            new MutationObserver(() => {
                syncCompareBar();
                if (L.state.compare) refreshCompareCanvases();
            }).observe(cmpBtn, { attributes: true, attributeFilter: ['aria-pressed'] });
        }

        window.addEventListener('torus:rendered', () => {
            if (state.open) drawTray();
            if (L.state.compare && (state.leftId === 'current' || state.rightId === 'current')) {
                refreshCompareCanvases();
            }
        });
        window.addEventListener('torus:layers', () => {
            if (state.open) drawTray();
        });
        window.addEventListener('torus:loaded', (e) => {
            importData(e?.detail?.variations || null);
        });

        syncBadge();
    });

    window.TorusVariations = {
        capture,
        apply,
        rename,
        toggleStar,
        remove,
        list: () => state.items.map((v) => ({ id: v.id, name: v.name, starred: v.starred, summary: v.summary })),
        compareStatus: () => `Comparing ${labelOf(state.leftId)} and ${labelOf(state.rightId)}`,
        open: () => setOpen(true),
        close: () => setOpen(false),
        toggle,
        isOpen: () => state.open,
        compare: startCompare,
        setCompareMode,
        openContactSheet,
        closeContactSheet,
        renderContactSheet,
        exportData,
        usedAssetIds,
    };
})();
