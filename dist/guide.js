// Brush geometry lives in the same image coordinates as the transport solver.
function createGuidePainter(getAnalysis, changed) {
    const $ = (id) => document.getElementById(id);
    const layer = $('guide-layer'),
        ctx = layer.getContext('2d');
    const buttons = [...document.querySelectorAll('[data-brush]')];
    const history = [];
    let tool = null,
        stroke = null,
        working = null,
        pointer = null,
        cursor = null;
    const brushRadius = (a) => Math.max(1, (Math.min(a.w, a.h) * Number($('brush-size').value)) / 200);
    function blank(a) {
        return { feed: new Float32Array(a.w * a.h), protect: new Float32Array(a.w * a.h) };
    }
    function stamp(fields, mark, from, to) {
        const a = getAnalysis(),
            r = mark.radius;
        const dx = to.x - from.x,
            dy = to.y - from.y,
            length2 = dx * dx + dy * dy;
        const selected = fields[mark.tool],
            opposite = fields[mark.tool === 'feed' ? 'protect' : 'feed'];
        const x0 = Math.max(0, Math.floor(Math.min(from.x, to.x) - r)),
            x1 = Math.min(a.w - 1, Math.ceil(Math.max(from.x, to.x) + r));
        const y0 = Math.max(0, Math.floor(Math.min(from.y, to.y) - r)),
            y1 = Math.min(a.h - 1, Math.ceil(Math.max(from.y, to.y) + r));
        for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) {
                const t = length2
                    ? Math.max(0, Math.min(1, ((x - from.x) * dx + (y - from.y) * dy) / length2))
                    : 0;
                const d = Math.hypot(x - from.x - t * dx, y - from.y - t * dy) / r;
                if (d >= 1) continue;
                const u = Math.min(1, (1 - d) / 0.42),
                    ink = u * u * (3 - 2 * u),
                    p = y * a.w + x;
                selected[p] = Math.max(selected[p], ink);
                opposite[p] = Math.min(opposite[p], 1 - ink);
            }
    }
    function draw() {
        if (!tool || !getAnalysis()) return;
        const a = getAnalysis(),
            fields = working || a.guide;
        if (layer.width !== a.w || layer.height !== a.h) {
            layer.width = a.w;
            layer.height = a.h;
        }
        ctx.clearRect(0, 0, a.w, a.h);
        if (fields) {
            const im = ctx.createImageData(a.w, a.h);
            for (let p = 0; p < a.w * a.h; p++) {
                const feed = fields.feed[p],
                    protect = fields.protect[p],
                    k = 4 * p;
                const isFeed = feed >= protect;
                im.data[k] = isFeed ? 142 : 238;
                im.data[k + 1] = isFeed ? 244 : 115;
                im.data[k + 2] = isFeed ? 168 : 213;
                im.data[k + 3] = 115 * Math.max(feed, protect);
            }
            ctx.putImageData(im, 0, 0);
        }
        if (cursor) {
            ctx.beginPath();
            ctx.arc(cursor.x + 0.5, cursor.y + 0.5, brushRadius(a), 0, 2 * Math.PI);
            ctx.lineWidth = 1.15;
            ctx.strokeStyle = '#162119';
            ctx.stroke();
            ctx.lineWidth = 0.52;
            ctx.strokeStyle = tool === 'feed' ? '#bdffd1' : '#ffd6f5';
            ctx.stroke();
        }
    }
    function sync() {
        layer.hidden = !tool;
        $('brush-tools').hidden = !tool;
        $('painting-bar').hidden = !tool;
        $('painting-mode').textContent = tool === 'feed' ? 'Feeding route' : 'Protecting area';
        $('guide-hint').hidden = !tool;
        $('guide-hint').textContent =
            tool === 'feed'
                ? 'Paint a path to draw veins towards it.'
                : 'Paint over areas to keep the original image.';
        $('guide-undo').parentElement.hidden = !history.length;
        for (const button of buttons)
            button.setAttribute('aria-pressed', String(button.dataset.brush === tool));
        draw();
    }
    function discard() {
        if (pointer !== null && layer.hasPointerCapture(pointer)) layer.releasePointerCapture(pointer);
        pointer = null;
        working = null;
        stroke = null;
    }
    function close() {
        discard();
        tool = null;
        cursor = null;
        sync();
    }
    function reset() {
        close();
        history.length = 0;
        if (getAnalysis()) getAnalysis().guide = null;
        sync();
    }
    function activate(kind) {
        const a = getAnalysis();
        if (!a) return;
        if (tool === kind) {
            close();
            return;
        }
        discard();
        tool = kind;
        cursor ||= { x: (a.w - 1) / 2, y: (a.h - 1) / 2 };
        sync();
        layer.focus({ preventScroll: true });
        layer.scrollIntoView({ block: 'nearest' });
    }
    function point(e) {
        const a = getAnalysis(),
            box = layer.getBoundingClientRect();
        return {
            x: Math.max(0, Math.min(a.w - 1, ((e.clientX - box.left) / box.width) * a.w - 0.5)),
            y: Math.max(0, Math.min(a.h - 1, ((e.clientY - box.top) / box.height) * a.h - 0.5)),
        };
    }
    function start(p) {
        const a = getAnalysis();
        working = a.guide ? { feed: a.guide.feed.slice(), protect: a.guide.protect.slice() } : blank(a);
        stroke = { tool, radius: brushRadius(a), points: [p] };
        stamp(working, stroke, p, p);
        draw();
    }
    function extend(p) {
        const previous = stroke.points.at(-1);
        if (Math.hypot(p.x - previous.x, p.y - previous.y) < 0.24) return;
        stroke.points.push(p);
        stamp(working, stroke, previous, p);
    }
    function commit() {
        history.push(stroke);
        getAnalysis().guide = working;
        discard();
        sync();
        changed();
    }
    layer.onpointerdown = (e) => {
        if (e.button !== 0 || pointer !== null) return;
        e.preventDefault();
        pointer = e.pointerId;
        layer.setPointerCapture(pointer);
        cursor = point(e);
        start(cursor);
    };
    layer.onpointermove = (e) => {
        if (pointer !== null && e.pointerId !== pointer) return;
        cursor = point(e);
        if (stroke) extend(cursor);
        draw();
    };
    layer.onpointerup = (e) => {
        if (e.pointerId === pointer && stroke) {
            extend(point(e));
            commit();
        }
    };
    layer.onlostpointercapture = layer.onpointercancel = (e) => {
        if (pointer === e.pointerId) {
            discard();
            draw();
        }
    };
    layer.onpointerleave = () => {
        if (!stroke) {
            cursor = null;
            draw();
        }
    };
    layer.onkeydown = (e) => {
        if (!tool || stroke) return;
        const a = getAnalysis();
        cursor ||= { x: (a.w - 1) / 2, y: (a.h - 1) / 2 };
        if (e.key === 'Escape') {
            e.preventDefault();
            const b = buttons.find((b) => b.dataset.brush === tool);
            close();
            b.focus();
            return;
        }
        if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            start(cursor);
            commit();
            return;
        }
        const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!delta) return;
        e.preventDefault();
        const step = Math.max(1, brushRadius(a) * (e.shiftKey ? 1 : 0.35));
        cursor = {
            x: Math.max(0, Math.min(a.w - 1, cursor.x + step * delta[0])),
            y: Math.max(0, Math.min(a.h - 1, cursor.y + step * delta[1])),
        };
        draw();
    };
    $('brush-size').oninput = draw;
    $('brush-done').onclick = () => {
        const b = buttons.find((b) => b.dataset.brush === tool);
        close();
        b?.focus();
    };
    $('finish-paint').onclick = $('brush-done').onclick;
    function rasterize(strokes) {
        if(!strokes.length) return null;
        const fields = blank(getAnalysis());
        for (const s of strokes)
            s.points.forEach((p, i) => stamp(fields, s, s.points[Math.max(0, i - 1)], p));
        return fields;
    }
    function replay() {
        getAnalysis().guide = rasterize(history);
        sync();
    }
    $('guide-undo').onclick = () => {
        discard();
        history.pop();
        replay();
        changed();
    };
    $('guide-clear').onclick = () => {
        reset();
        changed();
    };
    return {
        activate,
        close,
        reset,
        strokes: () => history.slice(),
        rasterize,
        restore(strokes, fields) {
            history.length = 0;
            for (const s of strokes) history.push(s);
            getAnalysis().guide = fields === undefined ? rasterize(strokes) : fields;
            sync();
        },
    };
}
