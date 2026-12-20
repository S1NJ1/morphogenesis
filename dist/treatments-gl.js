/* Torus Texture Lab — WebGL2 GPU Treatments (treatments-gl.js)
   Accelerates Marble, Print Finish, Darkfield, Invented Colour & Engraving on GPU
   for sub-second 4K previews while preserving bit-identical legacy CPU exports. */
window.TorusTreatmentsGL = (() => {
    'use strict';

    let gl = null, canvas = null, quadBuf = null, tex = null, programs = {};

    const VS = `#version 300 es
    in vec2 aPos; out vec2 uv;
    void main() { uv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

    const COMMON = `#version 300 es
    precision highp float;
    in vec2 uv; out vec4 o;
    uniform sampler2D uSrc;
    uniform vec2 uSize;
    uniform float uI, uScale, uDepth, uFocus, uAngle, uWaves, uGrain, uGreen, uSalt;
    uniform int uStyle;
    float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
    float hash(vec2 p, float s){
      vec3 p3 = fract(vec3(p.xyx) * 0.1031 + s * 0.0013);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }`;

    const FS = {
        // Exact Lamb-Oseen vortices + wave + comb Marbled flow on GPU!
        marble: COMMON + `
        uniform vec4 uVort0, uVort1; // xy = pos px, z = strength g, w = rc
        void main(){
          vec2 px = uv * uSize;
          vec4 orig = texture(uSrc, uv);
          if (orig.a <= 0.001) { o = orig; return; }
          float unit = max(uSize.x, uSize.y) / 1150.0;
          float ang = uAngle * 3.14159265 / 180.0;
          vec2 udir = vec2(cos(ang), sin(ang)), ndir = vec2(-udir.y, udir.x);
          float pitch = unit * (18.0 + uScale * 1.6);
          float z = unit * (3.0 + uDepth * 0.9), lam = pitch * 0.12;
          float waveA = unit * uWaves * 0.55, waveP = pitch * 3.1;
          vec2 p = px;
          // Reverse Lamb-Oseen vortices
          for (int k = 0; k < 2; k++) {
            vec4 v = (k == 0) ? uVort1 : uVort0;
            if (abs(v.z) > 1e-4) {
              vec2 d = p - v.xy;
              float r = max(length(d), 1e-3);
              float th = -v.z * (1.0 - exp(-(r * r) / max(v.w * v.w, 1.0))) / (r / max(v.w, 1.0));
              float c = cos(th), s = sin(th);
              p = v.xy + vec2(d.x * c - d.y * s, d.x * s + d.y * c);
            }
          }
          // Reverse wave & comb
          float along = dot(p, udir), across = dot(p, ndir);
          p -= ndir * (waveA * sin(along * 6.2831853 / max(waveP, 1.0)));
          float dComb = abs(fract(across / max(pitch, 1.0) + 0.5) - 0.5) * pitch;
          p -= udir * (z * exp(-dComb / max(lam, 1.0)));
          vec4 warped = texture(uSrc, clamp(p / uSize, vec2(0.0), vec2(1.0)));
          o = vec4(mix(orig.rgb, warped.rgb, uI), orig.a);
        }`,

        // Torus Print Finish (navy/pearl/ink 3-stop, living green kept, 45-deg halftone, scanlines, grain)
        print: COMMON + `
        void main(){
          vec4 orig = texture(uSrc, uv);
          if (orig.a <= 0.001) { o = orig; return; }
          float unit = max(uSize.x, uSize.y) / 1150.0;
          float pitch = unit * (2.2 + uScale * 0.09);
          float scanP = max(2.0, unit * 3.0);
          vec3 s0 = (uStyle == 1) ? vec3(244,238,226)/255.0 : (uStyle == 2) ? vec3(22,16,12)/255.0 : vec3(14,22,46)/255.0;
          vec3 s1 = (uStyle == 1) ? vec3(178,184,200)/255.0 : (uStyle == 2) ? vec3(150,112,58)/255.0 : vec3(70,92,122)/255.0;
          vec3 s2 = (uStyle == 1) ? vec3(24,30,56)/255.0    : (uStyle == 2) ? vec3(246,230,190)/255.0 : vec3(241,232,210)/255.0;
          float l = lum(orig.rgb);
          l = (l < 0.78) ? l : (0.78 + 0.22 * (1.0 - exp(-(l - 0.78) / 0.22)));
          vec2 px = uv * uSize;
          float c45 = 0.70710678;
          vec2 rp = vec2(px.x * c45 - px.y * c45, px.x * c45 + px.y * c45) / max(pitch, 1.0);
          vec2 f = fract(rp) - 0.5;
          float dotD = length(f) * 1.41421, rad = sqrt(clamp(1.0 - l, 0.0, 1.0)) * 1.05;
          float inked = 1.0 - smoothstep(rad - 0.14, rad + 0.14, dotD);
          float mid = 4.0 * l * (1.0 - l);
          float tone = clamp(l - (uDepth / 100.0) * mid * (inked - (1.0 - l)) * 0.9, 0.0, 1.0);
          tone *= 1.0 - (uFocus / 100.0) * 0.18 * (0.5 + 0.5 * sin(px.y * 6.2831853 / scanP));
          tone = clamp(tone + (hash(floor(px), uSalt) - 0.5) * (uGrain / 100.0) * 0.18, 0.0, 1.0);
          vec3 mapped = (tone < 0.5) ? mix(s0, s1, tone * 2.0) : mix(s1, s2, (tone - 0.5) * 2.0);
          float gKeep = smoothstep(0.03, 0.14, orig.g - max(orig.r, orig.b)) * (uGreen / 100.0) * (1.0 - smoothstep(0.65, 1.0, l));
          vec3 fin = mix(mapped, orig.rgb, gKeep);
          o = vec4(mix(orig.rgb, fin, uI), orig.a);
        }`,

        // Darkfield Micrograph (stained dark ground + luminous edge scattering)
        darkfield: COMMON + `
        void main(){
          vec4 orig = texture(uSrc, uv);
          if (orig.a <= 0.001) { o = orig; return; }
          vec2 tx = (1.0 + uScale * 0.04) / uSize;
          float lL = lum(texture(uSrc, uv - vec2(tx.x, 0.0)).rgb);
          float lR = lum(texture(uSrc, uv + vec2(tx.x, 0.0)).rgb);
          float lU = lum(texture(uSrc, uv - vec2(0.0, tx.y)).rgb);
          float lD = lum(texture(uSrc, uv + vec2(0.0, tx.y)).rgb);
          float e = clamp(length(vec2(lR - lL, lD - lU)) * (3.5 + uDepth * 0.08), 0.0, 1.0);
          vec3 ground = vec3(0.035, 0.055, 0.115) * (0.5 + 0.5 * lum(orig.rgb));
          vec3 scatter = mix(vec3(0.62, 0.94, 0.98), orig.rgb * 1.4 + 0.18, 0.45) * pow(e, 0.78) * (1.1 + uFocus * 0.015);
          o = vec4(mix(orig.rgb, clamp(ground + scatter, 0.0, 1.0), uI), orig.a);
        }`,

        // Invented Colour (5 signature Torus palettes)
        invented: COMMON + `
        void main(){
          vec4 orig = texture(uSrc, uv);
          if (orig.a <= 0.001) { o = orig; return; }
          float l = lum(orig.rgb);
          vec3 a = vec3(0.06, 0.08, 0.16), b = vec3(0.45, 0.52, 0.42), c = vec3(0.95, 0.86, 0.62);
          if (uStyle == 1) { a = vec3(0.03,0.06,0.12); b = vec3(0.10,0.48,0.54); c = vec3(0.84,0.96,0.92); }
          else if (uStyle == 2) { a = vec3(0.09,0.04,0.11); b = vec3(0.76,0.28,0.48); c = vec3(0.98,0.88,0.84); }
          else if (uStyle == 3) { a = vec3(0.03,0.03,0.05); b = vec3(0.42,0.45,0.52); c = vec3(0.96,0.95,0.92); }
          else if (uStyle == 4) { a = vec3(0.04,0.08,0.06); b = vec3(0.24,0.68,0.34); c = vec3(0.96,0.92,0.62); }
          vec3 mapped = (l < 0.5) ? mix(a, b, l * 2.0) : mix(b, c, (l - 0.5) * 2.0);
          vec3 fin = mix(mapped, orig.rgb, (1.0 - uDepth / 100.0) * 0.35);
          o = vec4(mix(orig.rgb, fin, uI), orig.a);
        }`,

        // Copperplate Engraving (XDoG-style contour + tonal directional hatching)
        engrave: COMMON + `
        void main(){
          vec4 orig = texture(uSrc, uv);
          if (orig.a <= 0.001) { o = orig; return; }
          vec2 px = uv * uSize;
          float unit = max(uSize.x, uSize.y) / 1150.0;
          float pitch = max(1.8, unit * (2.6 + uScale * 0.08));
          vec2 tx = (1.2 * unit) / uSize;
          float gx = lum(texture(uSrc, uv + vec2(tx.x, 0.0)).rgb) - lum(texture(uSrc, uv - vec2(tx.x, 0.0)).rgb);
          float gy = lum(texture(uSrc, uv + vec2(0.0, tx.y)).rgb) - lum(texture(uSrc, uv - vec2(0.0, tx.y)).rgb);
          float edge = smoothstep(0.04, 0.24, length(vec2(gx, gy)) * (1.2 + uFocus * 0.02));
          float l = lum(orig.rgb);
          float h1 = 0.5 + 0.5 * sin((px.x * 0.707 - px.y * 0.707) * 6.2831853 / pitch);
          float h2 = 0.5 + 0.5 * sin((px.x * 0.707 + px.y * 0.707) * 6.2831853 / (pitch * 1.15));
          float hatch = step(l * 1.15, h1) * 0.65 + step(l * 1.65, h2) * 0.45;
          float ink = clamp(max(edge, hatch * (uDepth / 100.0)), 0.0, 1.0);
          vec3 paper = vec3(0.935, 0.905, 0.835), inkCol = vec3(0.06, 0.08, 0.15);
          vec3 fin = mix(paper, inkCol, ink);
          o = vec4(mix(orig.rgb, fin, uI), orig.a);
        }`
    };

    function init() {
        if (gl && !gl.isContextLost()) return true;
        gl = null; programs = {};
        try {
            canvas = document.createElement('canvas');
            gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
            if (!gl) return false;
            quadBuf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            const mk = (type, src) => {
                const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
                if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh));
                return sh;
            };
            const vs = mk(gl.VERTEX_SHADER, VS);
            for (const [name, fsSrc] of Object.entries(FS)) {
                const pr = gl.createProgram();
                gl.attachShader(pr, vs); gl.attachShader(pr, mk(gl.FRAGMENT_SHADER, fsSrc)); gl.linkProgram(pr);
                if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(pr));
                programs[name] = pr;
            }
            return true;
        } catch (err) {
            console.warn('TorusTreatmentsGL init failed, falling back to CPU:', err);
            gl = null; programs = {};
            return false;
        }
    }

    const SUPPORTED = new Set(['marble', 'print', 'darkfield', 'engrave']);

    function runGPU(mode, srcCanvas, s, salt, vort = []) {
        if (!SUPPORTED.has(mode) || !init()) return null;
        try {
        const w = srcCanvas.width, h = srcCanvas.height;
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        gl.viewport(0, 0, w, h);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);

        const pr = programs[mode];
        gl.useProgram(pr);
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        const loc = gl.getAttribLocation(pr, 'aPos');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

        const u1f = (n, v) => { const l = gl.getUniformLocation(pr, n); if (l) gl.uniform1f(l, v); };
        const u1i = (n, v) => { const l = gl.getUniformLocation(pr, n); if (l) gl.uniform1i(l, v); };
        const u2f = (n, a, b) => { const l = gl.getUniformLocation(pr, n); if (l) gl.uniform2f(l, a, b); };
        const u4f = (n, a, b, c, d) => { const l = gl.getUniformLocation(pr, n); if (l) gl.uniform4f(l, a, b, c, d); };

        u1i('uSrc', 0);
        u2f('uSize', w, h);
        u1f('uI', (s.intensity ?? 100) / 100);
        u1f('uScale', s.scale ?? 50);
        u1f('uDepth', s.depth ?? 50);
        u1f('uFocus', s.focus ?? 50);
        u1f('uAngle', s.angle ?? 0);
        u1f('uWaves', s.waves ?? 0);
        u1f('uGrain', s.grain ?? 20);
        u1f('uGreen', s.green ?? 80);
        u1f('uSalt', salt || 7);

        let styleIdx = 0;
        if (mode === 'print') styleIdx = s.style === 'pearl' ? 1 : s.style === 'ink' ? 2 : 0;
        else if (mode === 'invented') styleIdx = ['gold', 'teal', 'rose', 'pearl', 'chlorophyll'].indexOf(s.style);
        u1i('uStyle', Math.max(0, styleIdx));

        if (mode === 'marble') {
            const v0 = vort[0] || { x: 0, y: 0, g: 0, rc: 1 };
            const v1 = vort[1] || { x: 0, y: 0, g: 0, rc: 1 };
            u4f('uVort0', v0.x, h - v0.y, v0.g, v0.rc);
            u4f('uVort1', v1.x, h - v1.y, v1.g, v1.rc);
        }

        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return canvas;
        } catch (err) {
            console.warn('TorusTreatmentsGL runGPU failed, falling back to CPU:', err);
            gl = null;
            return null;
        }
    }

    return { supported: (m) => SUPPORTED.has(m), runGPU, enabled: true };
})();
