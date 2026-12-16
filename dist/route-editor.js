function createFibreEditor({ analysis, available, begin, changed, report }) {
    const $ = (id) => document.getElementById(id);
    const layer = $('route-layer'),
        ctx = layer.getContext('2d'),
        capture = createAnatomyEngine(Physarum).capture;
    const blank = () => ({ routes: [], edits: [], active: null });
    let model = blank(),
        library = [],
        mat = null,
        tool = '',
        index = 0,
        point = 0,
        cursor = [0.5, 0.5],
        undo = [],
        serial = 0,
        busy = false;
    const current = () => model.routes.find((r) => r.id === model.active);
    const usingLibrary = () => library.length && $('route-source').value === 'svg';
    const pool = () => (usingLibrary() ? library : mat?.candidates || []);
    const toView = (point) => {
        const a = analysis();
        return [(point[0] * (a.w - 1) + 0.5) / a.w, (point[1] * (a.h - 1) + 0.5) / a.h];
    };
    const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
    const id = (prefix) => prefix + '-' + (++serial).toString(36) + '-' + Date.now().toString(36);
    const skins = [
        ['organic', 'Organic'],
        ['dither', 'Cyber-dither'],
        ['sacred', 'Cyber-sacred'],
    ];
    for (let i = 0; i < 3; i++) for (const [key, label] of skins) $('skin-' + i).add(new Option(label, key));
    function commit(next, remember = true) {
        if (remember) {
            undo.push(model);
            if (undo.length > 28) undo.shift();
        }
        model = next;
        sync();
        changed();
    }
    function editRoute(patch, remember = true) {
        commit(
            { ...model, routes: model.routes.map((r) => (r.id === model.active ? { ...r, ...patch } : r)) },
            remember
        );
    }
    function close() {
        tool = '';
        layer.hidden = true;
        $('route-bar').hidden = true;
        for (const id of ['lock-fibre', 'pick-junction', 'grow-side']) $(id).setAttribute('aria-pressed', 'false');
    }
    function sync() {
        const r = current(),
            active = available();
        $('route-panel').hidden = !active;
        if (!active) close();
        $('lock-fibre').disabled = !active || busy || !pool().length || !mat;
        $('import-curves').disabled = !active || busy || !analysis();
        $('route-source-label').hidden = !library.length;
        $('route-detail').hidden = !r;
        $('route-undo').hidden = !undo.length;
        const count = model.routes.length;
        $('route-status').textContent =
            (library.length ? library.length + ' imported curves. ' : '') +
            (count
                ? count +
                  ' locked ' +
                  (count === 1 ? 'fibre' : 'fibres') +
                  ' · ' +
                  model.edits.length +
                  ' local ' +
                  (model.edits.length === 1 ? 'growth' : 'growths')
                : 'Choose a fibre on the artwork to hold its shape and junction.');
        if (!r) return;
        $('route-list').replaceChildren(
            ...model.routes.map((q, i) => new Option(q.name || 'Fibre ' + (i + 1), q.id, false, q.id === r.id))
        );
        $('route-role').value = r.role;
        $('route-traffic').value = Math.round(100 * r.traffic);
        $('traffic-out').value = $('route-traffic').value + '%';
        for (let i = 0; i < 3; i++) $('skin-' + i).value = r.materials[i];
        $('reroll-side').hidden = !model.edits.some((e) => e.routeId === r.id);
        for (const k of ['grow-side', 'reroll-side', 'pick-junction', 'mix-route', 'release-route'])
            $(k).disabled = busy || !mat;
    }
    function line(r, w, h, colour, width) {
        ctx.beginPath();
        r.points.forEach((p, i) => {
            const [x, y] = toView(p);
            i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h);
        });
        ctx.strokeStyle = colour;
        ctx.lineWidth = width;
        ctx.stroke();
    }
    function dot(x, y, r, fill) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = '#142019';
        ctx.lineWidth = 1.4;
        ctx.stroke();
    }
    function draw() {
        if (!tool) return;
        const rect = layer.getBoundingClientRect(),
            w = Math.max(1, Math.round(rect.width)),
            h = Math.max(1, Math.round(rect.height));
        const d = Math.min(2, window.devicePixelRatio || 1);
        layer.width = w * d;
        layer.height = h * d;
        ctx.setTransform(d, 0, 0, d, 0, 0);
        ctx.lineJoin = ctx.lineCap = 'round';
        const paths = pool(),
            r = tool === 'lock' ? paths[index] : current();
        if (!r) return;
        if (tool === 'lock') for (const p of paths) line(p, w, h, 'rgba(200,249,196,.14)', 1);
        line(r, w, h, '#15251bc4', 4);
        line(r, w, h, '#d0f9af', 1.7);
        const anchor = r.points[point] || r.points[0],
            [x, y] = toView(anchor);
        if (tool === 'junction')
            for (const j of junctions(r)) {
                const p = toView(r.points[j]);
                dot(p[0] * w, p[1] * h, 2.8, '#c4dcaf');
            }
        dot(x * w, y * h, 5, '#ffe0a5');
        if (tool === 'grow') {
            const endpoint = toView(cursor),
                a = analysis(),
                dx = (cursor[0] - anchor[0]) * (a.w - 1),
                dy = (cursor[1] - anchor[1]) * (a.h - 1),
                len = Math.hypot(dx, dy) || 1;
            const spread = Math.max(4, Math.min(0.19 * Math.min(a.w, a.h), 0.39 * len));
            const px = ((-dy / len) * spread * w) / Math.max(1, a.w - 1),
                py = ((dx / len) * spread * h) / Math.max(1, a.h - 1);
            ctx.beginPath();
            ctx.moveTo(x * w, y * h);
            ctx.quadraticCurveTo(
                endpoint[0] * w + px,
                endpoint[1] * h + py,
                endpoint[0] * w + ((dx / len) * spread * w) / a.w,
                endpoint[1] * h + ((dy / len) * spread * h) / a.h
            );
            ctx.quadraticCurveTo(endpoint[0] * w - px, endpoint[1] * h - py, x * w, y * h);
            ctx.fillStyle = 'rgba(210,235,147,.17)';
            ctx.fill();
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = '#d3edb3';
            ctx.stroke();
            ctx.setLineDash([]);
            dot(endpoint[0] * w, endpoint[1] * h, 3.5, '#f6f5d2');
        }
    }
    const junctions = (r) => (r.junctions?.length ? r.junctions : [0]);
    function nearest(r, p, indices = null) {
        const a = analysis();
        let dist = Infinity,
            best = 0;
        for (const i of indices || r.points.keys()) {
            const q = r.points[i],
                d = ((p[0] - q[0]) * (a.w - 1)) ** 2 + ((p[1] - q[1]) * (a.h - 1)) ** 2;
            if (d < dist) {
                dist = d;
                best = i;
            }
        }
        return { dist, best };
    }
    function defaultPin(r) {
        return junctions(r)[Math.floor(junctions(r).length / 2)];
    }
    function open(k) {
        if (tool === k) {
            close();
            return;
        }
        if (!analysis() || !mat || busy) return;
        if (k === 'lock' && !pool().length) {
            report('No selectable fibre yet. Increase growth reach or import a curve.');
            return;
        }
        begin();
        tool = k;
        index = 0;
        const r = k === 'lock' ? pool()[0] : current();
        if (!r) {
            close();
            return;
        }
        point = k === 'lock' ? defaultPin(r) : r.junction;
        cursor = [clamp(r.points[point][0] + 0.12), clamp(r.points[point][1] + 0.04)];
        $('route-instruction').textContent = {
            lock: 'Click the fibre to lock. The gold dot marks its junction.',
            junction: 'Choose the junction to grow from.',
            grow: 'Click on the side you want to regrow.',
        }[k];
        $('route-bar').hidden = false;
        layer.hidden = false;
        layer.focus({ preventScroll: true });
        layer.scrollIntoView({ block: 'nearest' });
        $(k === 'lock' ? 'lock-fibre' : k === 'grow' ? 'grow-side' : 'pick-junction').setAttribute(
            'aria-pressed',
            'true'
        );
        draw();
    }
    function update(p) {
        cursor = p;
        if (tool === 'lock') {
            let best = Infinity;
            pool().forEach((r, i) => {
                const hit = nearest(r, p);
                if (hit.dist < best) {
                    index = i;
                    best = hit.dist;
                }
            });
            point = nearest(pool()[index], p, junctions(pool()[index])).best;
        } else if (tool === 'junction') point = nearest(current(), p, junctions(current())).best;
        draw();
    }
    function grow(r, target, existing) {
        const a = analysis(),
            anchor = existing?.anchor || r.points[r.junction].slice(0, 2);
        if (Math.hypot((target[0] - anchor[0]) * (a.w - 1), (target[1] - anchor[1]) * (a.h - 1)) < 4) {
            report('Pick a point farther from the junction to give the new branch room.');
            return;
        }
        const seed = (crypto.getRandomValues(new Uint32Array(1))[0] % 1000000) + 1;
        const e = {
            id: existing?.id || id('growth'),
            routeId: r.id,
            anchor,
            target,
            seed,
            held: model.routes.map((q) => q.id),
        };
        close();
        commit({
            ...model,
            edits: existing ? model.edits.map((q) => (q.id === e.id ? e : q)) : [...model.edits, e],
        });
    }
    function confirm() {
        if (!tool || busy) return;
        if (tool === 'grow') {
            grow(current(), cursor);
            return;
        }
        if (tool === 'junction') {
            close();
            editRoute({ junction: point });
            return;
        }
        const picked = pool()[index];
        const dupe = model.routes.find(
            (r) => r.points === picked.points || JSON.stringify(r.points) === JSON.stringify(picked.points)
        );
        if (dupe) {
            close();
            commit({ ...model, active: dupe.id }, false);
            return;
        }
        const n = model.routes.reduce((m, r) => Math.max(m, r.number || 0), 0) + 1;
        const r = {
            id: id('fibre'),
            number: n,
            name: (usingLibrary() ? 'Curve ' : 'Fibre ') + n,
            points: picked.points,
            junctions: junctions(picked),
            junction: point,
            role: 'outgoing',
            traffic: 0.62,
            materials: ['organic', 'organic', 'organic'],
            styled: false,
        };
        r.imprint = capture(mat, analysis(), r);
        if (model.edits.length) {
            r.priorIds = model.edits.map((e) => e.id);
            r.priorEdits = JSON.stringify(model.edits);
        }
        close();
        commit({ ...model, routes: [...model.routes, r], active: r.id });
    }
    const pos = (e) => {
        const b = layer.getBoundingClientRect(),
            a = analysis();
        return [
            clamp((((e.clientX - b.left) * a.w) / b.width - 0.5) / Math.max(1, a.w - 1)),
            clamp((((e.clientY - b.top) * a.h) / b.height - 0.5) / Math.max(1, a.h - 1)),
        ];
    };
    layer.onpointermove = (e) => {
        if (tool) update(pos(e));
    };
    layer.onclick = (e) => {
        if (!tool) return;
        const p = pos(e);
        update(p);
        if (
            tool === 'lock' &&
            (Math.sqrt(nearest(pool()[index], p).dist) * layer.clientWidth) / analysis().w > 14
        ) {
            report('Click closer to a highlighted fibre.');
            return;
        }
        confirm();
    };
    layer.onkeydown = (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            close();
            $('lock-fibre').focus();
            return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            confirm();
            return;
        }
        if (!e.key.startsWith('Arrow') || !tool) return;
        e.preventDefault();
        const dir = ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1;
        if (tool === 'lock') {
            index = (index + dir + pool().length) % pool().length;
            point = defaultPin(pool()[index]);
        }
        if (tool === 'junction') {
            const js = junctions(current());
            point = js[(js.indexOf(point) + dir + js.length) % js.length];
        }
        if (tool === 'grow') {
            const axis = ['ArrowLeft', 'ArrowRight'].includes(e.key) ? 0 : 1;
            cursor[axis] = clamp(cursor[axis] + dir * (e.shiftKey ? 0.05 : 0.01));
        }
        draw();
    };
    $('lock-fibre').onclick = () => open('lock');
    $('pick-junction').onclick = () => open('junction');
    $('grow-side').onclick = () => open('grow');
    $('close-route').onclick = close;
    $('reroll-side').onclick = () => {
        const e = model.edits.findLast((e) => e.routeId === model.active);
        if (e) grow(current(), e.target, e);
    };
    $('route-list').onchange = (e) => {
        close();
        model = { ...model, active: e.target.value };
        sync();
    };
    $('route-role').onchange = (e) => editRoute({ role: e.target.value, styled: true });
    $('mix-route').onclick = () => editRoute({ materials: ['organic', 'dither', 'sacred'], styled: true });
    $('route-traffic').oninput = (e) => {
        $('traffic-out').value = e.target.value + '%';
    };
    $('route-traffic').onchange = (e) => editRoute({ traffic: Number(e.target.value) / 100, styled: true });
    for (let i = 0; i < 3; i++)
        $('skin-' + i).onchange = (e) => {
            const materials = current().materials.slice();
            materials[i] = e.target.value;
            editRoute({ materials, styled: true });
        };
    $('release-route').onclick = () => {
        const routes = model.routes.filter((q) => q.id !== model.active);
        close();
        commit({ ...model, routes, active: routes.at(-1)?.id || null });
    };
    $('route-undo').onclick = () => {
        if (undo.length) {
            close();
            commit(undo.pop(), false);
        }
    };
    $('route-source').onchange = () => {
        close();
        sync();
    };
    $('import-curves').onclick = () => $('curve-input').click();
    $('curve-input').onchange = async (e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const a = analysis();
        try {
            const paths = readFibreSvg(await file.text(), a);
            if (a !== analysis()) return;
            library = paths;
            $('route-source').value = 'svg';
            close();
            sync();
            open('lock');
        } catch (err) {
            report(err.message);
        }
    };
    function restore(data, savedUndo, savedModel) {
        close();
        library = data?.library || [];
        $('route-source').value = data?.pickFrom || (library.length ? 'svg' : 'generated');
        undo = savedUndo || [];
        mat = null;
        busy = false;
        model = savedModel || {
            routes: data?.routes || [],
            edits: data?.edits || [],
            active: data?.active || data?.routes?.[0]?.id || null,
        };
        sync();
    }
    new ResizeObserver(draw).observe(layer);
    return {
        close,
        sync,
        restore,
        renderModel: () => model,
        history: () => undo,
        save: () => ({ ...model, library, pickFrom: $('route-source').value }),
        pending: () => {
            busy = true;
            sync();
        },
        rendered: (value) => {
            mat = value;
            busy = false;
            sync();
            if (tool) draw();
        },
    };
}

// Import only inert curve geometry. SVG markup, styles and references never enter the document.
function readFibreSvg(text, a) {
    const xml = new DOMParser().parseFromString(text, 'image/svg+xml'),
        root = xml.documentElement;
    if (root.localName !== 'svg' || xml.querySelector('parsererror')) throw Error('Choose a valid SVG drawing.');
    const nums = (s) => (s || '').match(/[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi)?.map(Number) || [];
    const [vx, vy, vw, vh] = root.hasAttribute('viewBox')
        ? nums(root.getAttribute('viewBox'))
        : [0, 0, parseFloat(root.getAttribute('width')), parseFloat(root.getAttribute('height'))];
    if (!(vw > 0 && vh > 0) || Math.abs(vw / vh / (a.w / a.h) - 1) > 0.035)
        throw Error('Use an SVG with the same aspect ratio as the artwork.');
    const ns = 'http://www.w3.org/2000/svg',
        svg = document.createElementNS(ns, 'svg'),
        paths = [];
    const parser = document.createElementNS(ns, 'g'),
        density = Math.min(a.w, a.h);
    for (const element of root.querySelectorAll('polyline,path,line')) {
        if (element.closest('defs,clipPath,mask,symbol,pattern')) continue;
        let matrix = new DOMMatrix(),
            parents = [];
        for (let el = element; el && el !== root; el = el.parentElement)
            if (el.hasAttribute('transform')) parents.push(el.getAttribute('transform'));
        for (const transform of parents.reverse()) {
            parser.setAttribute('transform', transform);
            const list = parser.transform.baseVal.consolidate();
            if (list) matrix = matrix.multiply(list.matrix);
        }
        let raw = [];
        if (element.localName === 'polyline') {
            const v = nums(element.getAttribute('points'));
            for (let i = 1; i < v.length; i += 2) raw.push([v[i - 1], v[i]]);
        } else if (element.localName === 'line') {
            raw = [
                [+element.getAttribute('x1'), +element.getAttribute('y1')],
                [+element.getAttribute('x2'), +element.getAttribute('y2')],
            ];
        } else {
            const path = document.createElementNS(ns, 'path');
            path.setAttribute('d', element.getAttribute('d') || '');
            svg.append(path);
            const length = path.getTotalLength(),
                count = Math.max(1, Math.min(4095, Math.ceil((length * 2 * density) / vh)));
            for (let i = 0; i <= count; i++) {
                const p = path.getPointAtLength((length * i) / count);
                raw.push([p.x, p.y]);
            }
            path.remove();
        }
        const width = Math.max(
            0.3,
            Math.min(10, (((parseFloat(element.getAttribute('stroke-width')) || 1) * a.w) / vw) * 0.5)
        );
        const uv = raw.map(([x, y]) => {
            const p = new DOMPoint(x, y).matrixTransform(matrix);
            return [(p.x - vx) / vw, (p.y - vy) / vh];
        });
        if (uv.length < 2 || uv.some(([x, y]) => !Number.isFinite(x + y) || x < 0 || y < 0 || x > 1 || y > 1))
            continue;
        const centre = (u, n) => Math.max(0, Math.min(1, (u * n - 0.5) / Math.max(1, n - 1)));
        const points = uv.map(([u, v]) => [centre(u, a.w), centre(v, a.h), width]);
        paths.push({ points, junctions: [0, points.length - 1] });
    }
    if (!paths.length) throw Error('No registered lines, paths or polylines found inside the SVG frame.');
    // Snap branch endpoints to the nearest point of incident curves in a plate-space grid.
    const cells = new Map(),
        grid = 2,
        key = (x, y) => x + ',' + y;
    for (const path of paths)
        for (const i of [0, path.points.length - 1]) {
            const p = path.points[i],
                k = key(Math.floor((p[0] * a.w) / grid), Math.floor((p[1] * a.h) / grid));
            if (!cells.has(k)) cells.set(k, []);
            cells.get(k).push({ path, p });
        }
    for (const path of paths) {
        const js = [0];
        for (let i = 1; i < path.points.length - 1; i++) {
            const p = path.points[i],
                x = p[0] * a.w,
                y = p[1] * a.h,
                cx = Math.floor(x / grid),
                cy = Math.floor(y / grid);
            let found = false;
            for (let dy = -1; dy <= 1 && !found; dy++)
                for (let dx = -1; dx <= 1 && !found; dx++)
                    found = cells
                        .get(key(cx + dx, cy + dy))
                        ?.some((e) => e.path !== path && Math.hypot(x - e.p[0] * a.w, y - e.p[1] * a.h) < 0.48);
            if (found && i - js.at(-1) > 2) js.push(i);
        }
        js.push(path.points.length - 1);
        path.junctions = js;
    }
    return paths;
}
