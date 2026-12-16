/* Registered, straight-alpha compositing plates. All rendering and encoding run locally. */
window.TorusPasses = (() => {
    const encoder = new TextEncoder();
    const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
        for (let bit = 0; bit < 8; bit++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
        return byte >>> 0;
    });
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    function makeCanvas(w, h) {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        return c;
    }
    async function png(canvas) {
        return new Promise((resolve, reject) =>
            canvas.toBlob((blob) => {
                if (blob) resolve(blob);
                else reject(new Error('Could not encode a full-size PNG.'));
            }, 'image/png')
        );
    }

    // PNGs and the material field already compress their contents. ZIP32 STORE keeps
    // complete entries as Blobs while the CRC runs on small, disposable chunks.
    async function zip(files) {
        const bodies = [],
            directory = [];
        let offset = 0,
            centralLength = 0;
        for (const [filename, blob] of files) {
            const name = encoder.encode(filename);
            let crc = 0xffffffff;
            const reader = blob.stream().getReader();
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                for (let i = 0; i < value.length; i++) crc = crcTable[(crc ^ value[i]) & 255] ^ (crc >>> 8);
            }
            crc = (crc ^ 0xffffffff) >>> 0;
            const local = new Uint8Array(30 + name.length),
                head = new DataView(local.buffer);
            head.setUint32(0, 0x04034b50, true);
            head.setUint16(4, 20, true);
            head.setUint16(6, 0x800, true);
            head.setUint16(12, 33, true); // 1980-01-01
            head.setUint32(14, crc, true);
            head.setUint32(18, blob.size, true);
            head.setUint32(22, blob.size, true);
            head.setUint16(26, name.length, true);
            local.set(name, 30);
            const central = new Uint8Array(46 + name.length),
                record = new DataView(central.buffer);
            record.setUint32(0, 0x02014b50, true);
            record.setUint16(4, 20, true);
            central.set(local.subarray(4, 28), 6);
            record.setUint32(42, offset, true);
            central.set(name, 46);
            directory.push(central);
            bodies.push(local, blob);
            offset += local.length + blob.size;
            centralLength += central.length;
            if (offset + centralLength >= 0xffffffff) throw Error('This pass pack exceeds the 4 GB ZIP limit.');
        }
        const end = new Uint8Array(22),
            footer = new DataView(end.buffer);
        footer.setUint32(0, 0x06054b50, true);
        footer.setUint16(8, files.length, true);
        footer.setUint16(10, files.length, true);
        footer.setUint32(12, centralLength, true);
        footer.setUint32(16, offset, true);
        return new Blob([...bodies, ...directory, end], { type: 'application/zip' });
    }

    // This same function is embedded in the offline replate companion.
    async function paint(source, destination, mat, intensity, retainPlate, composite) {
        const w = destination.width,
            h = destination.height;
        const ctx = destination.getContext('2d', { willReadFrequently: true });
        const stripe = Math.max(1, Math.min(h, Math.floor(360000 / w)));
        const halo = Math.ceil(((Math.max(w / mat.w, h / mat.h) * mat.scale * 2.4 * 128) / 124) * 1.16) + 2;
        const tile = document.createElement('canvas');
        tile.width = w;
        tile.height = Math.min(h, stripe + 2 * halo);
        const plate = tile.getContext('2d', { willReadFrequently: true });
        try {
            for (let y = 0; y < h; y += stripe) {
                const rows = Math.min(stripe, h - y);
                const top = Math.max(0, y - halo),
                    height = Math.min(h, y + rows + halo) - top;
                plate.clearRect(0, 0, w, height);
                plate.drawImage(source, 0, top, w, height, 0, 0, w, height);
                const src = plate.getImageData(0, 0, w, height);
                const data = retainPlate ? plate.getImageData(0, y - top, w, rows) : ctx.createImageData(w, rows);
                composite(data, w, h, y, mat, intensity, { data: src.data, top, height });
                ctx.putImageData(data, 0, y);
                if ((Math.floor(y / stripe) & 7) === 0) await new Promise((resolve) => setTimeout(resolve, 0));
            }
        } finally {
            tile.width = tile.height = 1;
        }
    }

    function coordinateTable(length, fieldLength) {
        const base = new Int32Array(length),
            next = new Int32Array(length),
            fraction = new Float32Array(length);
        for (let x = 0; x < length; x++) {
            const f = Math.min(fieldLength - 1, Math.max(0, ((x + 0.5) * fieldLength) / length - 0.5));
            base[x] = Math.floor(f);
            next[x] = Math.min(fieldLength - 1, base[x] + 1);
            fraction[x] = f - base[x];
        }
        return { base, next, fraction };
    }
    async function separation(type, surface, combined, mat, xs, ys) {
        const w = surface.width,
            h = surface.height;
        const dst = surface.getContext('2d', { willReadFrequently: true });
        const src = combined.getContext('2d', { willReadFrequently: true });
        const rows = Math.max(1, Math.min(h, Math.floor(360000 / w)));
        const colour = type < 3,
            sem = mat.semantic,
            glass = mat.optics;
        for (let top = 0; top < h; top += rows) {
            const count = Math.min(rows, h - top);
            const image = colour ? src.getImageData(0, top, w, count) : dst.createImageData(w, count);
            const data = image.data;
            for (let y = top, i = 0; y < top + count; y++) {
                const a = ys.base[y] * mat.w,
                    b = ys.next[y] * mat.w,
                    v = ys.fraction[y];
                const row = v >= 0.5 ? b : a;
                for (let x = 0; x < w; x++, i += 4) {
                    const u = xs.fraction[x],
                        left = xs.base[x],
                        right = xs.next[x];
                    if (type >= 4) {
                        const p = 4 * (row + (u >= 0.5 ? right : left));
                        const active = glass[p + 2] > 3 && mat.pigment[p + 3] > 0;
                        if (type === 4) {
                            data[i] = active ? glass[p] : 128;
                            data[i + 1] = active ? glass[p + 1] : 128;
                            data[i + 2] = 128;
                        } else {
                            data[i] = data[i + 1] = data[i + 2] = active ? glass[p + type - 3] : 0;
                        }
                        data[i + 3] = 255;
                        continue;
                    }
                    if (colour && !data[i + 3]) continue;
                    const p = 4 * (a + left),
                        q = 4 * (a + right),
                        r = 4 * (b + left),
                        s = 4 * (b + right);
                    const pW = (1 - u) * (1 - v),
                        qW = u * (1 - v),
                        rW = (1 - u) * v,
                        sW = u * v;
                    if (!colour) {
                        const protection = pW * sem[p + 3] + qW * sem[q + 3] + rW * sem[r + 3] + sW * sem[s + 3];
                        data[i] = data[i + 1] = data[i + 2] = protection;
                        data[i + 3] = 255;
                        continue;
                    }
                    const fibre = pW * sem[p] + qW * sem[q] + rW * sem[r] + sW * sem[s];
                    const film = pW * sem[p + 1] + qW * sem[q + 1] + rW * sem[r + 1] + sW * sem[s + 1];
                    const signal = pW * sem[p + 2] + qW * sem[q + 2] + rW * sem[r + 2] + sW * sem[s + 2];
                    const sum = fibre + film + signal,
                        alpha = data[i + 3] / 255;
                    const signalAlpha = sum > 0 ? (alpha * signal) / sum : 0;
                    const filmShare = sum > 0 ? (alpha * film) / sum : 0;
                    // Work back through normal source-over so overlapping semantic
                    // weights partition the original combined colour and opacity.
                    if (type === 2) data[i + 3] = 255 * signalAlpha;
                    else if (type === 1) data[i + 3] = (255 * filmShare) / Math.max(1e-9, 1 - signalAlpha);
                    else
                        data[i + 3] =
                            (255 * (alpha - signalAlpha - filmShare)) / Math.max(1e-9, 1 - signalAlpha - filmShare);
                }
            }
            dst.putImageData(image, 0, top);
            if ((Math.floor(top / rows) & 7) === 0) await tick();
        }
    }

    async function fieldFile(mat, width, height, intensity) {
        const header = new Uint8Array(40),
            view = new DataView(header.buffer);
        header.set(encoder.encode('TORUSFL1'));
        [width, height, mat.w, mat.h].forEach((n, i) => view.setUint32(8 + 4 * i, n, true));
        view.setFloat64(24, mat.scale, true);
        view.setFloat64(32, intensity, true);
        const blob = new Blob([header, mat.pigment, mat.optics]);
        if (typeof CompressionStream === 'undefined') return ['replate/material.tfield', blob];
        const stream = blob.stream().pipeThrough(new CompressionStream('gzip'));
        return ['replate/material.tfield.gz', await new Response(stream).blob()];
    }
    async function replate() {
        const field = document.getElementById('field').files[0],
            image = document.getElementById('plate').files[0];
        if (!field || !image) throw Error('Choose both the material field and the artwork.');
        let input = field;
        if (field.name.endsWith('.gz'))
            input = new Response(field.stream().pipeThrough(new DecompressionStream('gzip')));
        const raw = await input.arrayBuffer(),
            header = new DataView(raw);
        if (raw.byteLength < 40 || new TextDecoder().decode(new Uint8Array(raw, 0, 8)) !== 'TORUSFL1')
            throw Error('Unrecognised material field.');
        const width = header.getUint32(8, true),
            height = header.getUint32(12, true);
        const w = header.getUint32(16, true),
            h = header.getUint32(20, true),
            length = w * h * 4;
        if (!w || !h || raw.byteLength !== 40 + 2 * length) throw Error('Incomplete material field.');
        const mat = {
            w,
            h,
            scale: header.getFloat64(24, true),
            pigment: new Uint8ClampedArray(raw, 40, length),
            optics: new Uint8ClampedArray(raw, 40 + length, length),
        };
        const art = new Image(),
            url = URL.createObjectURL(image),
            canvas = document.createElement('canvas');
        try {
            art.src = url;
            await art.decode();
            if (art.naturalWidth !== width || art.naturalHeight !== height)
                throw Error('This field needs a ' + width + ' × ' + height + ' plate.');
            canvas.width = width;
            canvas.height = height;
            await paint(art, canvas, mat, header.getFloat64(32, true), true, composite);
            const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
            if (!blob) throw Error('PNG encoding failed.');
            const link = document.createElement('a'),
                result = URL.createObjectURL(blob);
            link.download = image.name.replace(/\.[^.]+$/, '') + '-replated.png';
            link.href = result;
            link.click();
            setTimeout(() => URL.revokeObjectURL(result), 60000);
        } finally {
            URL.revokeObjectURL(url);
            canvas.width = canvas.height = 1;
        }
    }
    function companion() {
        return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Torus · Replate</title><style>body{background:#161716;color:#edeee8;font:16px/1.5 system-ui;margin:8vh auto;max-width:34rem;padding:1.5rem}h1{font-size:2rem}label{display:block;margin:1.4rem 0}input{display:block;margin-top:.4rem}button{background:#d4f5c9;padding:.6rem 1rem;border:0;border-radius:.3rem;font:inherit;color:#172115}</style>
<h1>Replate a Torus colony</h1><p>Apply the saved material and its refraction to another artwork of the same pixel dimensions. Both files stay on this computer.</p>
<label>Material field<input id="field" type="file" accept=".tfield,.gz"></label><label>Artwork<input id="plate" type="file" accept="image/*"></label><button id="render">Render PNG</button><p id="status" role="status"></p>
<script>const clamp=(n,lo=0,hi=1)=>Math.max(lo,Math.min(hi,n)),mix=(a,b,t)=>a+(b-a)*t;
${window.Physarum.composite.toString()}
${paint.toString()}
${replate.toString()}
const button=document.getElementById('render'),statusLine=document.getElementById('status');button.onclick=async()=>{button.disabled=true;statusLine.textContent='Rendering…';try{await replate();statusLine.textContent='PNG ready.'}catch(e){statusLine.textContent=e.message}finally{button.disabled=false}};<\/script></html>`;
    }
    function routeSvg(anatomy, w, h, mat) {
        const format = (n) => Number(n.toFixed(3));
        const aw = mat.w / mat.scale,
            ah = mat.h / mat.scale;
        const xy = (p) => [format(((p[0] * (aw - 1) + 0.5) * w) / aw), format(((p[1] * (ah - 1) + 0.5) * h) / ah)];
        const shapes = [];
        for (const [i, route] of (anatomy.routes || []).entries()) {
            if (!Array.isArray(route.points) || route.points.length < 2) continue;
            const points = route.points.filter((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]));
            if (!points.length) continue;
            const d = points.map((p, j) => (j ? 'L' : 'M') + xy(p).join(' ')).join(' ');
            shapes.push(
                '<path id="route-' + (i + 1) + '" d="' + d + '" fill="none" stroke="white" stroke-width="1"/>'
            );
            const joint = route.points[route.junction];
            if (joint && Number.isFinite(joint[0]) && Number.isFinite(joint[1])) {
                const [x, y] = xy(joint);
                shapes.push(
                    '<circle id="junction-' + (i + 1) + '" cx="' + x + '" cy="' + y + '" r="2" fill="white"/>'
                );
            }
        }
        return (
            '<svg xmlns="http://www.w3.org/2000/svg" width="' +
            w +
            '" height="' +
            h +
            '" viewBox="0 0 ' +
            w +
            ' ' +
            h +
            '">' +
            shapes.join('\n') +
            '</svg>'
        );
    }
    async function exportPasses({
        source,
        mat,
        intensity,
        recipe = {},
        name = 'Torus artwork',
        progress = () => {},
        stack,
    }) {
        if (!source || !mat) throw Error('Choose an artwork and render its material first.');
        const w = source.naturalWidth || source.width,
            h = source.naturalHeight || source.height;
        if (!w || !h) throw Error('The artwork has no image dimensions.');
        const layers = recipe.layers || [];
        const selectedIndex = layers.findIndex((layer) => layer.id === (stack?.selectedId ?? recipe.selectedLayerId));
        const selected = layers[selectedIndex];
        if (stack && (selected?.mode !== 'organic' || !stack.composite?.size))
            throw Error('The pass pack needs the selected Physarum layer and full stack render.');
        if (mat.empty)
            mat = {
                w: 1,
                h: 1,
                scale: 0,
                pigment: new Uint8ClampedArray(4),
                optics: new Uint8ClampedArray([128, 128, 0, 0]),
                semantic: new Uint8ClampedArray(4),
            };
        if (!(mat.semantic?.length === mat.w * mat.h * 4))
            throw Error('The material is missing its separation channels.');
        const surface = makeCanvas(w, h),
            combined = makeCanvas(w, h),
            files = [];
        const ctx = surface.getContext('2d', { willReadFrequently: true });
        try {
            if (stack) {
                files.push(['full-stack.png', stack.composite]);
                if (stack.original) {
                    progress('Encoding original artwork…');
                    ctx.drawImage(stack.original, 0, 0, w, h);
                    files.push(['original-artwork.png', await png(surface)]);
                    ctx.clearRect(0, 0, w, h);
                }
            }
            progress('Encoding registered source…');
            ctx.drawImage(source, 0, 0, w, h);
            files.push(['source.png', await png(surface)]);
            progress('Rendering beauty…');
            await paint(source, surface, mat, intensity, true, window.Physarum.composite);
            files.push(['beauty.png', await png(surface)]);
            progress('Rendering transparent colony…');
            await paint(source, combined, mat, intensity, false, window.Physarum.composite);
            files.push(['colony.png', await png(combined)]);
            const names = [
                '01-fibres',
                '02-membranes',
                '03-signals',
                'protection',
                'displacement-rg',
                'transmission',
                'dispersion',
            ];
            const xs = coordinateTable(w, mat.w),
                ys = coordinateTable(h, mat.h);
            for (let i = 0; i < names.length; i++) {
                progress('Encoding ' + names[i].replace(/^\d+-/, '') + '…');
                await separation(i, surface, combined, mat, xs, ys);
                files.push([names[i] + '.png', await png(surface)]);
            }
            progress('Packing material field…');
            files.push(await fieldFile(mat, w, h, intensity));
            files.push(['replate/index.html', new Blob([companion()], { type: 'text/html' })]);
            const anatomy = selected ? selected.anatomy || {} : recipe.anatomy || {};
            files.push(['study.json', new Blob([JSON.stringify(recipe, null, 2)])]);
            if (anatomy.routes?.length && mat.scale)
                files.push(['routes.svg', new Blob([routeSvg(anatomy, w, h, mat)], { type: 'image/svg+xml' })]);
            const bend = Math.max(w / mat.w, h / mat.h) * mat.scale * 2.4;
            const stackNote = stack
                ? `LAYER STACK
The selected Physarum layer is layer ${selectedIndex + 1} of ${layers.length}, counted from the bottom.
${stack.original ? 'original-artwork.png is the imported plate before effects. ' : ''}source.png is the input to the selected layer, including visible effects beneath it. beauty.png shows the selected Physarum layer over that input at the exported intensity. full-stack.png is the final studio render with the saved order, intensities and visibility.

`
                : '';
            const instructions = `TORUS ESOVIZ · COMPOSITING PASSES
${name} · ${w} × ${h} px · intensity ${intensity}%

All PNGs share the original canvas, pixel origin and aspect ratio. Colour layers use straight alpha and sRGB. For closest registration, use original size, normal source-over blending and a display-referred sRGB composite.

${stackNote}FIBRE PASSES
Stack source.png, 01-fibres.png, 02-membranes.png and 03-signals.png, from bottom to top. These layers partition the rendered colony by its fibre, membrane and signal contributions. Shadow coverage outside those structures falls in the fibre layer. Their alpha channels can be used as selection mattes. To use the whole colony as one layer, place colony.png over source.png. beauty.png is the reference render. Eight-bit layer rounding may affect edge pixels. Highlights and refraction in these colour layers sample source.png.

ALTERNATE PLATE
Open replate/index.html in a current browser. Choose the included material.tfield file (which may have a .gz suffix), then a new ${w} × ${h} artwork. Render PNG samples that plate through the saved optical field while preserving its alpha. This keeps the existing growth geometry, pigmentation and light direction. To reanalyse lighting or regenerate growth, use the app.

COMPOSITOR MAPS
Treat the following maps as raw 8-bit data with no gamma conversion. protection.png is white where protection is strongest. Protection is already applied to the colour passes.
displacement-rg.png encodes the displacement direction in red and green. Neutral is 128, scale is 124. Sampling offset in source pixels = (channel - 128) / 124 × ${bend.toFixed(5)}. Positive red samples to the right and positive green samples down. Some displacement effects use the opposite sign.
transmission.png stores local transparency of the material to refracted light. During rendering, the sampled plate alpha modulates this value. dispersion.png carries spectral separation and specular tint. The red, green and blue sampling offsets use multipliers 1 - 0.16d, 1 and 1 + 0.16d, where d is dispersion / 255. The registered maps support artistic edits. The offline replate tool reproduces the app's exact material sampling.

ROUTES
study.json contains the settings and editable normalized route data when present. routes.svg, when included, contains registration paths and junctions. Stroke widths in this SVG are centreline guides.
`;
            files.push(['README.txt', new Blob([instructions])]);
            progress('Finalizing ZIP…');
            return await zip(files);
        } finally {
            surface.width = surface.height = combined.width = combined.height = 1;
        }
    }
    return { export: exportPasses, zip };
})();
