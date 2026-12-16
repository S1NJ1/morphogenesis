// Layers are stored in painting order, starting at the artwork. Each pass reads
// the accumulated colour. Geometry and image analysis stay registered to the source.
function createStackRenderer(materialFor, envFor) {
    const special = (l) => Treatments.isOwn(l.mode) || Treatments.hasRegion(l);
    const cache = new Map(),
        identities = new WeakMap();
    let serial = 0;
    function identity(obj) {
        if (!obj) return 0;
        if (!identities.has(obj)) identities.set(obj, ++serial);
        return identities.get(obj);
    }
    function remember(key, image) {
        cache.delete(key);
        cache.set(key, new ImageData(image.data.slice(), image.width, image.height));
        if (cache.size > 4) cache.delete(cache.keys().next().value);
    }
    const yieldFrame = () => new Promise((resolve) => setTimeout(resolve, 0));
    // A native plate can be much larger than its preview. Fuse colour filters
    // into a stripe; retain only the untouched rows that the next optical sample
    // can reach above that stripe.
    async function nativePasses(ctx, source, w, h, stages, progress, captureBefore) {
        ctx.drawImage(source, 0, 0, w, h);
        const stride = 4 * w,
            band = Math.max(1, Math.floor(260000 / w));
        for (let first = 0; first < stages.length;) {
            const layer = stages[first],
                organic = layer.mode === 'organic';
            if (captureBefore) captureBefore(layer, ctx.canvas);
            if (special(layer)) {
                // Regions and v9 treatments read the whole accumulated frame.
                progress(first, stages.length, 0);
                await yieldFrame();
                const frame = ctx.getImageData(0, 0, w, h), env = envFor(layer);
                if (Treatments.isOwn(layer.mode)) await Treatments.run(layer, frame, { ...env, exporting: true });
                else {
                    const field = Treatments.regionField(layer, env), before = frame.data.slice();
                    if (organic) {
                        const mat = await materialFor(layer, w, h, true);
                        if (mat && !mat.empty) Physarum.composite(frame, w, h, 0, mat, layer.settings.intensity, { data: frame.data.slice(), top: 0, height: h });
                    } else Texture.renderRows(frame, w, h, 0, layer.analysis, layer.mode, layer.settings);
                    Treatments.finishRegion(layer, before, frame.data, w, h, field);
                }
                ctx.putImageData(frame, 0, 0);
                progress(first, stages.length, 1);
                await yieldFrame();
                first++;
                continue;
            }
            const mat = organic ? await materialFor(layer, w, h, true) : null;
            const halo =
                mat && !mat.empty
                    ? Math.ceil(((Math.max(w / mat.w, h / mat.h) * mat.scale * 2.4 * 128) / 124) * 1.16) + 2
                    : 0;
            let end = first + 1;
            while (end < stages.length && stages[end].mode !== 'organic' && !special(stages[end])) end++;
            let previous = new Uint8ClampedArray(0);
            for (let y = 0; y < h; y += band) {
                const rows = Math.min(band, h - y),
                    count = Math.min(h - y, rows + halo);
                const input = ctx.getImageData(0, y, w, count);
                let tile = input;
                if (halo) {
                    const pixels = new Uint8ClampedArray(previous.length + input.data.length);
                    pixels.set(previous);
                    pixels.set(input.data, previous.length);
                    const top = y - previous.length / stride,
                        used = previous.length + rows * stride;
                    previous = pixels.slice(Math.max(0, used - halo * stride), used);
                    tile = new ImageData(input.data.subarray(0, rows * stride), w, rows);
                    Physarum.composite(tile, w, h, y, mat, layer.settings.intensity, {
                        data: pixels,
                        top,
                        height: pixels.length / stride,
                    });
                }
                for (let i = first + (organic ? 1 : 0); i < end; i++) {
                    const entry = stages[i];
                    Texture.renderRows(tile, w, h, y, entry.analysis, entry.mode, entry.settings);
                }
                ctx.putImageData(tile, 0, y);
                progress(first, stages.length, ((end - first) * (y + rows)) / h);
                await yieldFrame();
            }
            first = end;
        }
    }
    async function render({
        source,
        w,
        h,
        layers,
        preview = false,
        current = () => true,
        progress = () => {},
        captureBefore,
    }) {
        const target = Texture.canvas(w, h),
            ctx = Texture.context(target);
        let completed = false;
        try {
            const stages = layers.filter((l) => l.visible && l.settings.intensity > 0);
            if (!preview) {
                await nativePasses(ctx, source, w, h, stages, progress, captureBefore);
                completed = true;
                return target;
            }
            let key = [identity(source), w, h].join('/');
            const keys = stages.map((layer) => {
                key += JSON.stringify([
                    layer.id,
                    layer.mode,
                    layer.settings,
                    identity(layer.analysis.depth),
                    identity(layer.analysis.guide),
                    identity(layer.model),
                    layer.region,
                    layer.asset || null,
                    identity(layer.asset ? envFor(layer).assets?.get(layer.asset)?.image : null),
                    identity(layer.analysis.subject),
                    Treatments.colonyVersion(layer),
                ]);
                return key;
            });
            let start = 0,
                image;
            for (let i = keys.length - 1; i >= 0; i--) {
                const cached = cache.get(keys[i]);
                if (!cached) continue;
                start = i + 1;
                image = start === stages.length ? cached : new ImageData(cached.data.slice(), w, h);
                break;
            }
            if (!image) {
                ctx.drawImage(source, 0, 0, w, h);
                if (stages.length) image = ctx.getImageData(0, 0, w, h);
            }
            // Give the browser time to take new slider input without ever
            // showing a half-composited preview or mutating an in-flight export.
            let lastYield = performance.now();
            for (let index = start; index < stages.length; index++) {
                const layer = stages[index];
                if (!current()) return null;
                if (Treatments.isOwn(layer.mode)) {
                    await Treatments.run(layer, image, envFor(layer));
                    remember(keys[index], image);
                    progress(index, stages.length, 1);
                    await yieldFrame();
                    if (!current()) return null;
                    lastYield = performance.now();
                    continue;
                }
                const field = Treatments.regionField(layer, envFor(layer)), before = field ? image.data.slice() : null;
                const organic = layer.mode === 'organic';
                if (organic && index > 0) {
                    // The exported underlay uses canvas straight-alpha readback.
                    // Sample the same optical plate in preview and at native size.
                    ctx.putImageData(image, 0, 0);
                    image = ctx.getImageData(0, 0, w, h);
                }
                const mat = organic ? await materialFor(layer, w, h, false) : null;
                if (!current() || (organic && !mat)) return null;
                const plate = organic && !mat.empty ? { data: image.data.slice(), top: 0, height: h } : null;
                const stripe = Math.max(1, Math.floor(120000 / w));
                for (let y = 0; y < h; y += stripe) {
                    const size = Math.min(stripe, h - y);
                    const tile = { data: image.data.subarray(4 * w * y, 4 * w * (y + size)), height: size };
                    if (organic) Physarum.composite(tile, w, h, y, mat, layer.settings.intensity, plate);
                    else Texture.renderRows(tile, w, h, y, layer.analysis, layer.mode, layer.settings);
                    if (performance.now() - lastYield > 22) {
                        progress(index, stages.length, (y + size) / h);
                        await yieldFrame();
                        if (!current()) return null;
                        lastYield = performance.now();
                    }
                }
                if (field) Treatments.finishRegion(layer, before, image.data, w, h, field);
                remember(keys[index], image);
            }
            if (image) ctx.putImageData(image, 0, 0);
            completed = true;
            return target;
        } finally {
            if (!completed) target.width = target.height = 1;
        }
    }
    return { render, clear: () => cache.clear() };
}
