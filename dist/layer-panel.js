// Layers as cards, topmost first. Each card shows the layer's thumbnail, name, where it applies and its opacity;
// the selected card opens to hold the inspector (blend, opacity, scope, settings, region, about), which is one
// persistent element moved between cards so every control keeps its listeners.
function createLayerPanel({ presets, layers, selectedId, add, select, move, remove, toggle, solo, intensity, undoRemove, rename, blend, duplicate }) {
    const $ = (id) => document.getElementById(id), list = $('layers');
    const ns = 'http://www.w3.org/2000/svg';
    const EYE = 'M2 12s3.8-6 10-6 10 6 10 6-3.8 6-10 6S2 12 2 12z M14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
        EYE_OFF = 'M3 3l18 18 M8 6.8A12 12 0 0 1 12 6c6 0 10 6 10 6a19 19 0 0 1-3.4 3.8 M16 17.2A10 10 0 0 1 12 18C6 18 2 12 2 12s1.1-1.7 3-3.2';
    const G = window.TorusGfx, isFx = (mode) => !!G?.isFx(mode);
    const FX_TILES = { glow: ['#f6d27a', '#5a3b12', '✺'], glare: ['#fff2c4', '#2d2a4a', '✷'], halation: ['#ff8a5c', '#3b1410', '◉'], refract: ['#9fe8ff', '#3a2a6a', '◈'],
        dof: ['#9bb3d8', '#18202e', '◎'], holo: ['#ff9ad5', '#58c8ff', '◇'], grade: ['#e9dfc4', '#18233d', '◐'], lut: ['#d9b48a', '#3d2a1b', '▤'], finish: ['#ececec', '#222', '☼'],
        grain: ['#bdbdbd', '#3a3a3a', '⁘'], dither: ['#a8e39b', '#0f1628', '▦'], vhs: ['#ff5e9a', '#2b6cff', '≋'], crt: ['#7cff9a', '#08140c', '▥'], cybernetics: ['#5ce6d6', '#0b1e28', '⌬'], numogram: ['#d8aa52', '#0f1628', '9'] };
    const tileCache = new Map();
    function fxTile(mode) {
        if (tileCache.has(mode)) return tileCache.get(mode);
        const [a, b, t] = FX_TILES[G.idOf(mode)] || ['#888', '#333', 'fx'];
        const c = document.createElement('canvas'); c.width = c.height = 80;
        const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 80, 80);
        gr.addColorStop(0, a); gr.addColorStop(1, b); g.fillStyle = gr; g.fillRect(0, 0, 80, 80);
        g.fillStyle = 'rgba(255,255,255,.92)'; g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 6;
        g.font = '600 34px "Fira Sans", "Segoe UI Symbol", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 40, 42);
        const url = c.toDataURL(); tileCache.set(mode, url); return url;
    }
    // Thumbnails can be replaced by live renders (shell.js sets window.TorusThumbs[mode]).
    const swatch = (mode) => (isFx(mode) ? fxTile(mode) : (mode === 'organic' ? 'physarum' : mode) + '-swatch.png');
    function svgIcon(d) {
        const svg = document.createElementNS(ns, 'svg'), shape = document.createElementNS(ns, 'path');
        svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
        shape.setAttribute('d', d); svg.append(shape); return svg;
    }
    const scopeOf = (l) => {
        const r = l.region;
        if (!r || r.source === 'all') return 'Everywhere';
        if (r.source === 'mask' && /^Subject selection/.test(window.TorusLab?.state.assets.get(r.mask)?.name || '')) return r.invert ? 'World' : 'Subject';
        return { subject: 'Prominence band', depth: 'Depth band', light: 'Light band', mask: 'Masked', paint: 'Painted area' }[r.source] || 'Region';
    };

    $('restore-layer').onclick = undoRemove;
    const current = () => layers().find((l) => l.id === selectedId());
    $('layer-up').onclick = () => { const s = layers(), i = s.findIndex((l) => l.id === selectedId()); if (i >= 0) move(s[i].id, i + 1); };
    $('layer-down').onclick = () => { const s = layers(), i = s.findIndex((l) => l.id === selectedId()); if (i >= 0) move(s[i].id, i - 1); };
    $('layer-delete').onclick = () => { const l = current(); if (l) remove(l.id); };
    $('layer-dup').onclick = () => { const l = current(); if (l) duplicate?.(l.id); };
    const blendSel = $('layer-blend');
    if (window.TorusFX) for (const [k, n] of window.TorusFX.BLEND_NAMES) { const o = document.createElement('option'); o.value = k; o.textContent = n; blendSel.append(o); }
    blendSel.onchange = () => { const l = current(); if (l) blend(l.id, blendSel.value); };
    const opac = $('layer-opacity');
    function setOpacity(v, id) {
        const l = layers().find((x) => x.id === (id || selectedId())); if (!l) return;
        v = Math.max(0, Math.min(100, Math.round(v)));
        if (l.id === selectedId() && !opac.classList.contains('editing')) opac.textContent = v + '%';
        intensity(l.id, v);
        const cardEl = list.querySelector('[data-layer-id="' + l.id + '"]');
        const pct = cardEl?.querySelector('.pct'); if (pct) pct.textContent = v + '%';
        const bar = cardEl?.querySelector('.lbar'); if (bar) bar.style.setProperty('--op', v + '%');
    }
    // shell.js loads after this panel is built, so the scrubbers are wired once it exists.
    const scrubOpacity = (el, id) => window.TorusShell?.scrubbable(el, {
        get: () => layers().find((l) => l.id === (id || selectedId()))?.settings.intensity ?? 100,
        set: (v) => setOpacity(v, id), step: 1, min: 0, max: 100 });
    if (window.TorusShell) scrubOpacity(opac); else document.addEventListener('DOMContentLoaded', () => { scrubOpacity(opac); draw(); });

    let dragged = null;
    function draw() {
        const stack = layers(), active = selectedId(), sel = current(), insp = $('inspector');
        $('inspector-home').append(insp); // park it while the list is rebuilt
        list.replaceChildren();
        for (let i = stack.length - 1; i >= 0; i--) {
            const l = stack[i], card = document.createElement('div');
            card.className = 'lcard'; card.dataset.layerId = l.id; card.dataset.mode = l.mode;
            card.classList.toggle('selected', l.id === active); card.classList.toggle('muted', !l.visible);
            const head = document.createElement('div'); head.className = 'lhead';
            const pick = document.createElement('button');
            pick.type = 'button'; pick.dataset.action = 'select'; pick.className = 'layer-pick';
            pick.setAttribute('aria-expanded', String(l.id === active)); pick.setAttribute('aria-label', 'Edit ' + l.name);
            const img = document.createElement('img'); img.src = swatch(l.mode); img.alt = ''; img.draggable = false; img.className = 'lthumb';
            const text = document.createElement('span'); text.className = 'ltext';
            const name = document.createElement('span'); name.className = 'name'; name.textContent = l.name;
            const sub = document.createElement('span'); sub.className = 'lsub'; sub.textContent = scopeOf(l) + (isFx(l.mode) && l.settings.blend && l.settings.blend !== 'normal' ? ' · ' + (window.TorusFX.BLEND_NAMES.find((b) => b[0] === l.settings.blend)?.[1] || '') : '');
            text.append(name, sub);
            pick.append(img, text);
            pick.onclick = () => select(l.id);
            pick.ondblclick = (e) => {
                e.preventDefault();
                const input = document.createElement('input'); input.value = l.name; input.setAttribute('aria-label', 'Layer name');
                name.replaceWith(input); input.focus(); input.select();
                let closed = false;
                const done = (ok) => { if (closed) return; closed = true; if (ok && input.value.trim() && input.value.trim() !== l.name) rename(l.id, input.value.trim()); else draw(); };
                input.onkeydown = (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') done(true); if (ev.key === 'Escape') done(false); };
                input.onblur = () => done(true);
                input.onclick = (ev) => ev.stopPropagation();
            };
            const pct = document.createElement('span'); pct.className = 'pct'; pct.textContent = l.settings.intensity + '%'; pct.title = 'Opacity: drag left or right, or click to type';
            pct.tabIndex = 0; pct.setAttribute('role', 'spinbutton'); pct.setAttribute('aria-label', l.name + ' opacity');
            scrubOpacity(pct, l.id);
            const soloId = window.TorusLab?.soloId;
            const eye = document.createElement('button');
            eye.type = 'button'; eye.className = 'eye'; eye.dataset.action = 'visibility';
            if (soloId === l.id) { eye.classList.add('soloed'); card.classList.add('soloed'); }
            eye.title = (l.visible ? 'Hide ' : 'Show ') + l.name + ' · Alt-click to solo'; eye.setAttribute('aria-label', eye.title); eye.setAttribute('aria-pressed', String(l.visible));
            eye.append(svgIcon(l.visible ? EYE : EYE_OFF));
            eye.onclick = (e) => { if (e.altKey && solo) solo(l.id); else toggle(l.id); };
            head.append(pick, pct, eye);
            const bar = document.createElement('div'); bar.className = 'lbar'; bar.style.setProperty('--op', (l.visible ? l.settings.intensity : 0) + '%');
            card.append(head, bar);
            if (l.id === active) { const body = document.createElement('div'); body.className = 'lbody'; body.append(insp); card.append(body); }
            pick.draggable = true; pick.title = 'Click to edit · double-click to rename · drag to reorder';
            pick.ondragstart = (e) => { dragged = l.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', l.id); };
            pick.ondragend = () => { dragged = null; list.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target')); };
            card.ondragover = (e) => { if (dragged && dragged !== l.id) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; card.classList.add('drop-target'); } };
            card.ondragleave = () => card.classList.remove('drop-target');
            card.ondrop = (e) => { if (!dragged) return; e.preventDefault(); const id = dragged; dragged = null; move(id, i); };
            list.append(card);
        }
        $('empty-layers').hidden = !!stack.length;
        const cnt = $('layer-count'); if (cnt) { cnt.textContent = String(stack.length); cnt.hidden = !stack.length; }
        const idx = sel ? stack.indexOf(sel) : -1;
        $('layer-up').disabled = idx < 0 || idx === stack.length - 1;
        $('layer-down').disabled = idx <= 0;
        const canBlend = !!sel && isFx(sel.mode);
        blendSel.closest('label').hidden = !canBlend;
        blendSel.value = canBlend ? sel.settings.blend || 'normal' : 'normal';
        opac.textContent = (sel ? sel.settings.intensity : 100) + '%';
        window.dispatchEvent(new CustomEvent('torus:layers'));
    }
    return { draw };
}
