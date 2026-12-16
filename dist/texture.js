/* Texture fields are calculated in specimen coordinates so preview and export
   share the same surface measurements, pattern phase, and growth topology. */
window.Texture = (() => {
    const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
    const mix = (a, b, t) => a + (b - a) * t;
    const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
    const context = c => c.getContext('2d', { willReadFrequently: true });
    const dimensions = (w, h, limit) => { const k = Math.min(1, limit / Math.max(w, h)); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))]; };
    function blur(field, w, h, radius) {
        const tmp = new Float32Array(field.length), out = new Float32Array(field.length);
        for (let y = 0; y < h; y++) {
            const offset = y * w;
            let total = 0;
            for (let x = -radius; x <= radius; x++)
                total += field[offset + clamp(x, 0, w - 1)];
            for (let x = 0; x < w; x++) {
                tmp[offset + x] = total / (radius * 2 + 1);
                total += field[offset + clamp(x + radius + 1, 0, w - 1)] - field[offset + clamp(x - radius, 0, w - 1)];
            }
        }
        for (let x = 0; x < w; x++) {
            let total = 0;
            for (let y = -radius; y <= radius; y++)
                total += tmp[clamp(y, 0, h - 1) * w + x];
            for (let y = 0; y < h; y++) {
                out[y * w + x] = total / (radius * 2 + 1);
                total += tmp[clamp(y + radius + 1, 0, h - 1) * w + x] - tmp[clamp(y - radius, 0, h - 1) * w + x];
            }
        }
        return out;
    }
    function analyze(image) {
        const [w, h] = dimensions(image.naturalWidth, image.naturalHeight, 300), c = canvas(w, h), ctx = context(c);
        ctx.drawImage(image, 0, 0, w, h);
        const rgba = ctx.getImageData(0, 0, w, h).data, n = w * h;
        const lum = new Float32Array(n), salience = new Float32Array(n), relief = new Float32Array(n), edges = new Float32Array(n);
        const bg = [0, 0, 0], histogram = new Uint32Array(256);
        let borderWeight = 0, visible = 0;
        for (let p = 0; p < n; p++) {
            const i = p * 4, alpha = rgba[i + 3] / 255, x = p % w, y = Math.floor(p / w);
            lum[p] = (.2126 * rgba[i] + .7152 * rgba[i + 1] + .0722 * rgba[i + 2]) * alpha / 255;
            histogram[Math.round(lum[p] * 255)] += alpha > .1 ? 1 : 0;
            if (alpha > .1)
                visible++;
            if (x < w * .045 || x > w * .955 || y < h * .045 || y > h * .955) {
                for (let k = 0; k < 3; k++)
                    bg[k] += rgba[i + k] * alpha;
                borderWeight += alpha;
            }
        }
        for (let k = 0; k < 3; k++)
            bg[k] /= Math.max(1, borderWeight);
        const percentile = f => { let tally = 0; for (let k = 0; k < 256; k++) {
            tally += histogram[k];
            if (tally >= f * visible)
                return k / 255;
        } return 1; };
        const lo = percentile(.035), hi = percentile(.97), span = Math.max(.10, hi - lo);
        const fine = blur(lum, w, h, 1), mid = blur(fine, w, h, 4), broad = blur(mid, w, h, Math.max(2, Math.round(Math.min(w, h) * .055)));
        for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
                const p = y * w + x, i = p * 4, alpha = rgba[i + 3] / 255;
                const dx = fine[y * w + Math.min(w - 1, x + 1)] - fine[y * w + Math.max(0, x - 1)], dy = fine[Math.min(h - 1, y + 1) * w + x] - fine[Math.max(0, y - 1) * w + x];
                edges[p] = clamp(Math.hypot(dx, dy) * 3.3 / span);
                const novelty = Math.hypot(rgba[i] - bg[0], rgba[i + 1] - bg[1], rgba[i + 2] - bg[2]) / 300;
                const detail = Math.abs(fine[p] - broad[p]) / span;
                salience[p] = clamp((.59 * novelty + .55 * detail + .34 * edges[p] + (visible < n * .92 ? .26 : 0)) * alpha);
            }
        const subject = blur(salience, w, h, Math.max(1, Math.round(Math.min(w, h) * .022)));
        const light = new Float32Array(n);
        for (let p = 0; p < n; p++) {
            light[p] = clamp((.52 * mid[p] + .48 * broad[p] - lo) / span);
            relief[p] = clamp(.59 * subject[p] + .30 * light[p] + .11 * edges[p]);
        }
        // Local orientation survives texture detail that changes sign across a fibre.
        const xx = new Float32Array(n), xy = new Float32Array(n), yy = new Float32Array(n);
        for (let p = 0; p < n; p++) {
            const x = p % w, y = Math.floor(p / w);
            const dx = fine[p + (x < w - 1 ? 1 : 0)] - fine[p - (x ? 1 : 0)];
            const dy = fine[p + (y < h - 1 ? w : 0)] - fine[p - (y ? w : 0)];
            xx[p] = dx * dx; xy[p] = dx * dy; yy[p] = dy * dy;
        }
        const tx = blur(xx, w, h, 3), txy = blur(xy, w, h, 3), ty = blur(yy, w, h, 3);
        const fibres = new Float32Array(n * 4), shelter = new Float32Array(n);
        const luminous = new Float32Array(n);
        for (let p = 0; p < n; p++) {
            const angle = .5 * Math.atan2(2 * txy[p], tx[p] - ty[p]);
            const vx=-Math.sin(angle), vy=Math.cos(angle);
            const coherence=clamp(Math.hypot(tx[p]-ty[p],2*txy[p]) / (.00012+tx[p]+ty[p]));
            const octant=Math.atan2(Math.min(Math.abs(vx),Math.abs(vy)),Math.max(Math.abs(vx),Math.abs(vy)));
            fibres[4*p]=vx; fibres[4*p+1]=vy; fibres[4*p+2]=coherence;
            fibres[4*p+3]=(Math.round(7*coherence)*9+Math.round(octant*32/Math.PI))*128;
            // Bright, prominent islands earn breathing room. Flat white backgrounds
            // and sparse transparent artwork should not repel the entire colony.
            luminous[p] = clamp((mid[p] - .42) / .38) * clamp((mid[p] - broad[p] + .08) / .22)
                * clamp(subject[p] * 3.4);
        }
        const lightPool = blur(luminous, w, h, Math.max(1, Math.round(Math.min(w, h)*.012)));
        for (let p = 0; p < n; p++) {
            const u = clamp((.55*luminous[p] + .45*lightPool[p] - .09) / .65);
            shelter[p] = u*u*(3-2*u);
        }
        return { w, h, rgba, subject, light, estimated: relief, depth: relief, edges, lum, fibres, shelter, custom: null, invert: false };
    }
    function setDepth(a, img, invert = false) {
        if (img) {
            const c = canvas(a.w, a.h), ctx = context(c);
            ctx.drawImage(img, 0, 0, a.w, a.h);
            const data = ctx.getImageData(0, 0, a.w, a.h).data;
            a.custom = Float32Array.from(a.lum, (_, p) => (.2126 * data[p * 4] + .7152 * data[p * 4 + 1] + .0722 * data[p * 4 + 2]) / 255);
        }
        else {
            a.custom = null;
        }
        a.invert = invert;
        a.depth = a.custom ? (invert ? Float32Array.from(a.custom, x => 1 - x) : a.custom) : a.estimated;
    }
    function mapImage(a, type) {
        const c = canvas(a.w, a.h), ctx = context(c), img = ctx.createImageData(a.w, a.h);
        const field = { depth: a.depth, light: a.light, subject: a.subject }[type];
        const tones = { depth: [[14, 21, 33], [75, 126, 164], [230, 244, 236]], light: [[24, 18, 12], [137, 110, 64], [255, 239, 194]], subject: [[12, 22, 18], [62, 119, 94], [217, 249, 189]] }[type];
        for (let p = 0; p < field.length; p++) {
            const v = clamp(field[p] * (type === 'subject' ? 1.38 : 1)) * 2, band = v >= 1 ? 1 : 0;
            for (let k = 0; k < 3; k++)
                img.data[p * 4 + k] = mix(tones[band][k], tones[band + 1][k], v - band);
            img.data[p * 4 + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        return c;
    }
    const bayer = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
    // Rank ellipse distances by area inside the square print cell. Marks can
    // stretch through midtones without inverting their centres or changing tone.
    const printRanks = new Float32Array(8*9*128);
    const rankBin = d => Math.min(127, Math.floor(d*110));
    for (let i=0;i<8;i++) for (let j=0;j<9;j++) {
        const stretch=1+.56*i/7, angle=j*Math.PI/32, vx=Math.cos(angle), vy=Math.sin(angle);
        const base=(i*9+j)*128;
        for (let y=0;y<32;y++) for (let x=0;x<32;x++) {
            const dx=(x+.5)/32-.5,dy=(y+.5)/32-.5;
            const bin=rankBin(Math.hypot((dx*vx+dy*vy)/stretch,(dy*vx-dx*vy)*stretch));
            printRanks[base+bin]+=1/1024;
        }
        let cumulative=0;
        for (let b=0;b<128;b++) {
            const area=printRanks[base+b];printRanks[base+b]=cumulative+.5*area;cumulative+=area;
        }
    }
    // Nine wavelength samples approximate an interference tint for a thin clear film.
    const filmColour = new Float32Array(2401 * 3);
    for (let path = 0; path <= 2400; path++) {
        for (const [k, wavelength] of [630, 540, 455].entries()) {
            for (const offset of [-23, 0, 23]) filmColour[path*3+k] += (1 - Math.cos(2*Math.PI*path/(wavelength+offset))) / 6;
        }
    }
    function renderRows(pixels, w, h, yStart, a, mode, settings) {
        const d = pixels.data, intensity = settings.intensity / 100;
        if (intensity === 0)
            return;
        const len = Math.max(w, h), unit = len / 1150, kx = a.w / w, ky = a.h / h;
        const sensitivity = settings.depth / 100, grain = (.52 + settings.scale * .037) * unit;
        const depth = a.depth, light = a.light, subject = a.subject, edges = a.edges;
        const rows = pixels.height;
        for (let yy = 0; yy < rows; yy++) {
            const y = yStart + yy, my = clamp((y + .5) * ky - .5, 0, a.h - 1), top = Math.floor(my), bottom = Math.min(a.h - 1, top + 1), fy = my - top;
            for (let x = 0; x < w; x++) {
                const i = (yy * w + x) * 4;
                if (!d[i + 3])
                    continue;
                const mx = clamp((x + .5) * kx - .5, 0, a.w - 1), left = Math.floor(mx), right = Math.min(a.w - 1, left + 1), fx = mx - left;
                const p = top * a.w + left, q = bottom * a.w + left, rx = right - left;
                const t0 = (1 - fx) * (1 - fy), t1 = fx * (1 - fy), t2 = (1 - fx) * fy, t3 = fx * fy;
                const z = depth[p] * t0 + depth[p + rx] * t1 + depth[q] * t2 + depth[q + rx] * t3;
                const l = light[p] * t0 + light[p + rx] * t1 + light[q] * t2 + light[q + rx] * t3;
                const s = subject[p] * t0 + subject[p + rx] * t1 + subject[q] * t2 + subject[q + rx] * t3;
                const edge = edges[p] * t0 + edges[p + rx] * t1 + edges[q] * t2 + edges[q + rx] * t3;
                const R = d[i], G = d[i + 1], B = d[i + 2], lum = (.2126 * R + .7152 * G + .0722 * B) / 255;
                const field = mix(1, clamp(.15 + z * .84 + s * .52), sensitivity);
                let r, g, b, blend = intensity;
                if (mode === 'dither' && settings.style === 'woven') {
                    const pitch = Math.max(.65, grain * 2.5);
                    const py = (y + .5) / pitch, row = Math.floor(py);
                    const px = (x + .5) / pitch - .5*(row & 1), col = Math.floor(px);
                    const cx = clamp(Math.floor((col+.5+.5*(row&1))*pitch*kx),0,a.w-1);
                    const cy = clamp(Math.floor((row+.5)*pitch*ky),0,a.h-1);
                    const o = 4 * (cy*a.w+cx), vx = a.fibres[o], vy = a.fibres[o+1];
                    const stretch = 1 + .56*a.fibres[o+2], dx = px-col-.5, dy = py-row-.5;
                    const distance = Math.hypot((dx*vx+dy*vy)/stretch, (dy*vx-dx*vy)*stretch);
                    const value = clamp((lum-.48)*(1+settings.focus*.009)+.48);
                    const levels = Math.round(3 + 4*(1-settings.focus/100));
                    const band = Math.floor(value*levels), frac = value*levels-band;
                    const bin = a.fibres[o+3];
                    const rank = printRanks[bin+rankBin(distance)];
                    const aa = Math.min(.14,.48/pitch);
                    const dot = frac === 0 ? 0 : clamp(.5+(frac-rank)/(2*aa));
                    const ink = (band + dot)/levels;
                    const lift = (ink - lum)*228;
                    r = R*.94 + lift + ink*14; g = G*.96 + lift + ink*13; b = B*.95 + lift + ink*10;
                    blend *= field;
                }
                else if (mode === 'dither') {
                    const ax = x / grain + z * sensitivity * 5.0, ay = y / grain + l * sensitivity * 2.8;
                    const rank = (bayer[((Math.floor(ay) & 7) << 3) + (Math.floor(ax) & 7)] + .5) / 64;
                    const levels = 3.0 + 4.0 * (1 - settings.focus / 100);
                    const value = clamp((lum - .48) * (1 + settings.focus * .012) + .48);
                    const quant = Math.floor(value * levels + rank) / levels;
                    const t = clamp(quant), glint = Math.pow(t, 2.4);
                    r = 12 + t * 124 + glint * 113 + (R - lum * 255) * .47;
                    g = 18 + t * 156 + glint * 74 + (G - lum * 255) * .47;
                    b = 13 + t * 100 + glint * 85 + (B - lum * 255) * .47;
                    blend *= field;
                }
                else if (settings.style === 'film') {
                    const dzx = mix(depth[p+rx]-depth[p], depth[q+rx]-depth[q], fy);
                    const dzy = mix(depth[q]-depth[p], depth[q+rx]-depth[p+rx], fx);
                    const inv = 1 / Math.hypot(1, 9*dzx, 9*dzy);
                    const slope = clamp((.82 + 4.2*dzx + 3.4*dzy)*inv);
                    const internal = Math.sqrt(1-(1-inv*inv)/(1.42*1.42));
                    const thickness = 165 + (270+settings.scale*6.4)*(.62*z+.28*l+.10*lum);
                    const lookup = 3*clamp(Math.round(2*1.42*thickness*internal),0,2400);
                    const sheen = (settings.focus/100) * (.22+.78*slope*slope) * (.16+.84*clamp(edge*1.3+s*.72+Math.abs(dzx+dzy)));
                    const highlight = Math.pow(slope,10) * 23;
                    const glaze = (k, src) => src + sheen*((filmColour[lookup+k]-.35)*94 + highlight) * (1-.68*lum**3);
                    r = glaze(0,R); g = glaze(1,G); b = glaze(2,B);
                    blend *= field;
                }
                else {
                    const frequency = 18 + (100 - settings.scale) * .38;
                    const phase = (.62 * z + .26 * l + .12 * lum) * frequency + 1.4 * Math.sin(mx * .017 + my * .009 + l * 3);
                    const ridge = Math.pow(.5 + .5 * Math.cos(phase * 6.28318), 9), thin = Math.pow(.5 + .5 * Math.cos((phase + .17) * 6.28318), 18);
                    const reflect = clamp(.18 + field * .57 + edge * .62);
                    const spectral = .5 + .5 * Math.sin(phase * .53 + l * 5.0);
                    const halo = settings.focus / 100;
                    const lift = (ridge * 63 + thin * 20 + edge * 42) * reflect * (.52 + halo * .95);
                    const shade = 1 - .18 * reflect + .08 * Math.sin(phase * 6.28318);
                    r = R * shade + lift * (.70 + .78 * spectral) + l * halo * 13;
                    g = G * shade + lift * (1.15 + .12 * spectral) + l * halo * 9;
                    b = B * shade + lift * (1.03 - .61 * spectral) + l * halo * 16;
                    blend *= field;
                }
                d[i] = mix(R, r, blend);
                d[i + 1] = mix(G, g, blend);
                d[i + 2] = mix(B, b, blend);
            }
        }
    }
    return { canvas, context, dimensions, analyze, setDepth, mapImage, renderRows };
})();
