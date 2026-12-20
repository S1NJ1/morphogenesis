// A local study bundles untouched source files with a small UTF-8 recipe.
// Blob slices keep large originals out of the JavaScript heap.
const TorusStudy = (() => {
    // TORUSST1: prefix · header · source · depth. TORUSST2 (v9) appends cut-out and
    // mask images after the depth map; the header records every byte length.
    const magic = 'TORUSST1', magic2 = 'TORUSST2',
        prefixSize = 12;
    const MODES = ['dither', 'sacred', 'organic', 'engrave', 'darkfield', 'marble', 'invent', 'optics', 'print', 'attention', 'image', 'colony', 'cybermycelium'];
    function pack(recipe, source, depth, assets = []) {
        const list = assets.map((a) => ({ id: a.id, name: a.name, type: a.blob.type || a.type || 'image/png', bytes: a.blob.size }));
        const { assets: _drop, ...rest } = recipe;
        const header = new TextEncoder().encode(
            JSON.stringify({
                ...rest,
                sourceBytes: source.size,
                sourceType: source.type,
                depthType: depth?.type || '',
                depthBytes: depth?.size || 0,
                ...(list.length ? { assets: list } : {}),
            }),
        );
        if(header.length>64*1024*1024)throw Error('The editable layer data exceeds the study header limit.');
        const prefix = new Uint8Array(prefixSize);
        prefix.set(new TextEncoder().encode(list.length ? magic2 : magic));
        new DataView(prefix.buffer).setUint32(8, header.length);
        return new Blob([prefix, header, source, ...(depth ? [depth] : []), ...assets.map((a) => a.blob)], {
            type: 'application/octet-stream',
        });
    }
    function validateAnatomy(a) {
        if (a == null) return;
        const fraction = v => Number.isFinite(v) && v >= 0 && v <= 1;
        const coord = p => Array.isArray(p) && fraction(p[0]) && fraction(p[1]);
        const path = r => Array.isArray(r?.points) && r.points.length >= 2 &&
            r.points.every(p => coord(p) && Number.isFinite(p[2]) && p[2] >= 0 && p[2] <= 32) &&
            Array.isArray(r.junctions) && r.junctions.length > 0 &&
            r.junctions.every(j => Number.isInteger(j) && j >= 0 && j < r.points.length);
        const patch = p => {
            if (!p) return true;
            if (typeof p.key !== 'string' || !Number.isInteger(p.scale) || p.scale < 1 || p.scale > 6 ||
                typeof p.data !== 'string' || !Array.isArray(p.runs) || p.runs.length % 3) return false;
            let pixels=0;
            for(let i=0;i<p.runs.length;i+=3) {
                const y=p.runs[i],x=p.runs[i+1],n=p.runs[i+2];
                if(![x,y,n].every(Number.isInteger) || x<0 || y<0 || n<1 || x+n>1800 || y>=1800) return false;
                pixels+=n;
            }
            return p.data.length===pixels*16 && /^[A-Za-z0-9+/]*$/.test(p.data);
        };
        const route = r => path(r) && typeof r.id === 'string' && Number.isInteger(r.junction) &&
            r.junction >= 0 && r.junction < r.points.length && fraction(r.traffic) &&
            ['outgoing','return','retired'].includes(r.role) && Array.isArray(r.materials) && r.materials.length===3 &&
            r.materials.every(m=>['organic','dither','sacred'].includes(m)) && patch(r.imprint);
        const edit = e => typeof e?.id==='string' && typeof e.routeId==='string' && coord(e.anchor) &&
            coord(e.target) && Number.isSafeInteger(e.seed) && (!e.held || Array.isArray(e.held));
        if (!Array.isArray(a.routes) || !Array.isArray(a.edits) || !a.routes.every(route) || !a.edits.every(edit) ||
            (a.library && (!Array.isArray(a.library) || !a.library.every(path)))) throw Error('Invalid fibre studio data');
    }
    function validateRegion(r, assetIds) {
        if (r === undefined) return;
        if (!r || typeof r !== 'object' || !Treatments.sources.includes(r.source)) throw Error('Invalid region');
        for (const k of ['lo', 'hi', 'soft', 'edge', 'snap', 'seam']) if (r[k] !== undefined && !(Number.isFinite(r[k]) && r[k] >= 0 && r[k] <= 100)) throw Error('Invalid region');
        if (r.strokes !== undefined && (!Array.isArray(r.strokes) || r.strokes.length > 400 || !r.strokes.every(Treatments.validStroke))) throw Error('Invalid region strokes');
        if (r.mask != null && (typeof r.mask !== 'string' || !assetIds.has(r.mask))) throw Error('Missing region mask');
    }
    function validateStrokes(strokes) {
        if(!Array.isArray(strokes))throw Error('Invalid strokes');
        for (const s of strokes) {
            if (
                !['feed', 'protect'].includes(s.tool) ||
                !Number.isFinite(s.radius) ||
                s.radius <= 0 ||
                s.radius > 30 ||
                !Array.isArray(s.points) ||
                !s.points.length ||
                s.points.some(
                    (p) =>
                        !p ||
                        !Number.isFinite(p.x) ||
                        !Number.isFinite(p.y) ||
                        p.x < 0 ||
                        p.x > 300 ||
                        p.y < 0 ||
                        p.y > 300,
                )
            )
                throw Error('Invalid stroke');
        }
    }
    async function unpack(file) {
        const prefix = await file.slice(0, prefixSize).arrayBuffer();
        const kind = prefix.byteLength === prefixSize ? new TextDecoder().decode(prefix.slice(0, 8)) : '';
        if (kind !== magic && kind !== magic2)
            throw Error('Unknown study');
        const headerSize = new DataView(prefix).getUint32(8),
            start = prefixSize + headerSize;
        if (start >= file.size || headerSize > 64 * 1024 * 1024) throw Error('Invalid header');
        const recipe = JSON.parse(await file.slice(prefixSize, start).text()),
            end = start + recipe.sourceBytes;
        if (
            !Number.isSafeInteger(end) ||
            end <= start ||
            end > file.size ||
            typeof recipe.name !== 'string' ||
            (recipe.layers === undefined && (!['dither','sacred','organic'].includes(recipe.mode) || !Array.isArray(recipe.strokes)))
        )
            throw Error('Invalid study');
        // Byte ranges: depth length is explicit from v9; older files keep everything after the source as depth.
        let depthEnd = file.size;
        const assets = [];
        if (Number.isSafeInteger(recipe.depthBytes)) {
            depthEnd = end + recipe.depthBytes;
            if (recipe.depthBytes < 0 || depthEnd > file.size) throw Error('Invalid depth');
            let at = depthEnd;
            const ids = new Set();
            for (const a of recipe.assets || []) {
                if (!a || typeof a.id !== 'string' || !a.id || ids.has(a.id) || typeof a.name !== 'string' || !Number.isSafeInteger(a.bytes) || a.bytes <= 0 || at + a.bytes > file.size)
                    throw Error('Invalid asset');
                ids.add(a.id);
                assets.push({ id: a.id, name: a.name, type: typeof a.type === 'string' ? a.type : 'image/png', blob: file.slice(at, at + a.bytes, a.type) });
                at += a.bytes;
            }
        } else if (kind === magic2) throw Error('Invalid study');
        const assetIds = new Set(assets.map((a) => a.id));
        if (recipe.layers !== undefined) {
            const ids=new Set();
            if(!Array.isArray(recipe.layers))throw Error('Invalid layers');
            for(const layer of recipe.layers) {
                if(!layer || typeof layer.id!=='string' || !layer.id || ids.has(layer.id) ||
                    !(MODES.includes(layer.mode) || window.TorusGfx?.isFx(layer.mode)) || typeof layer.visible!=='boolean' ||
                    !layer.settings || typeof layer.settings!=='object') throw Error('Invalid texture layer');
                ids.add(layer.id);
                validateStrokes(layer.strokes || []);
                validateAnatomy(layer.anatomy);
                validateRegion(layer.region, assetIds);
                if (layer.asset !== undefined && (typeof layer.asset !== 'string' || !assetIds.has(layer.asset))) throw Error('Missing cut-out image');
            }
            if(recipe.layers.length && !ids.has(recipe.selectedLayerId))throw Error('Unknown selected layer');
        } else {
            validateStrokes(recipe.strokes);
            validateAnatomy(recipe.anatomy);
        }
        return {
            recipe,
            source: file.slice(start, end, recipe.sourceType),
            depth: end < depthEnd ? file.slice(end, depthEnd, recipe.depthType) : null,
            assets,
        };
    }
    function readSettings(saved, presets) {
        const result = {};
        for (const [mode, preset] of Object.entries(presets)) {
            const values = { ...preset.defaults },
                input = saved?.[mode] || {};
            for (const key of Object.keys(values)) {
                const value = input[key];
                if (key === 'variant' && Number.isSafeInteger(value)) values.variant = Math.max(0, value);
                else if (key === 'origin' && Number.isFinite(value?.x) && Number.isFinite(value?.y))
                    values.origin = {
                        x: Math.max(0, Math.min(1, value.x)),
                        y: Math.max(0, Math.min(1, value.y)),
                    };
                else if (key === 'finish' && ['amber', 'darkfield', 'nacre'].includes(value))
                    values.finish = value;
                else if (key === 'style' && preset.styles?.some(([id]) => id === value)) values.style = value;
                else if (preset.choices?.[key]) { if (preset.choices[key].some(([id]) => id === value)) values[key] = value; }
                else if (key !== 'variant' && typeof values[key] === 'number' && Number.isFinite(value)) {
                    const f = preset.fields?.find(([k]) => k === key), lo = f?.[2] ?? 0, hi = f?.[3] ?? 100;
                    values[key] = Math.max(lo, Math.min(hi, Math.round(value)));
                }
            }
            result[mode] = values;
        }
        return result;
    }
    // A study saved by the hosted Lab arrives as a ZIP (stored, not compressed) holding one .torus file.
    async function fromZip(file) {
        let at = 0;
        while (at + 30 <= file.size) {
            const head = new DataView(await file.slice(at, at + 30).arrayBuffer());
            if (head.getUint32(0, true) !== 0x04034b50) break;
            const method = head.getUint16(8, true), size = head.getUint32(18, true), nameLen = head.getUint16(26, true), extra = head.getUint16(28, true);
            const name = await file.slice(at + 30, at + 30 + nameLen).text(), start = at + 30 + nameLen + extra;
            if (/\.torus$/i.test(name)) {
                if (method !== 0) throw Error('Compressed study ZIP');
                return { name: name.split('/').pop(), blob: file.slice(start, start + size) };
            }
            at = start + head.getUint32(18, true);
        }
        throw Error('No study in ZIP');
    }
    return { pack, unpack, readSettings, fromZip };
})();
