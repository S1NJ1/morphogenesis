/* Temporal consistency for per-frame stylised video (de-boil), after
   Shekhar, Reimann, Hilscher, Semmo, Döllner, Trapp: "Interactive Control over Temporal Consistency while
   Stylizing Video Streams", Computer Graphics Forum (EGSR) 2023, arXiv 2301.00750.
   Each output frame O_t minimises  ∫ ||∇O − ∇P||² + w_c ||O − A||²  (screened Poisson), where P is the stylised frame,
   A blends the flow-warped previous output and the warped previous stylised frame, and the weights come from how well
   the ORIGINAL frames agree after warping (so new or disoccluded content follows P, steady content follows the past).
   Causal version (previous frame only, no look-ahead). Solved by momentum gradient descent on the GPU. */
window.TorusConsistency = (() => {
    'use strict';
    const VS = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
    const HEAD = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform vec2 uTexel;`;
    const FS = {
        // Reference A, data weight w_c (in alpha), and w_p.
        prep: HEAD + `
uniform sampler2D uP, uI, uPp, uIp, uOp, uFlow; uniform vec2 uFlowSize; uniform float uK1, uLambda, uAlpha, uHasPrev;
float d2(vec3 a, vec3 b){ vec3 d = a - b; return dot(d, d) / 3.0; }
void main(){
  vec3 P = texture(uP, uv).rgb, I = texture(uI, uv).rgb;
  if (uHasPrev < 0.5) { o = vec4(P, 0.0); return; }
  vec2 f = texture(uFlow, uv).rg / uFlowSize;         // to the previous frame
  vec2 q = uv + vec2(f.x, -f.y);
  bool inside = q.x >= 0.0 && q.y >= 0.0 && q.x <= 1.0 && q.y <= 1.0;
  vec3 Ip = texture(uIp, q).rgb, Pp = texture(uPp, q).rgb, G = texture(uOp, q).rgb;
  float wp = inside ? min(uK1, exp(-uAlpha * d2(I, Ip))) : 0.0;
  vec3 L = (1.0 - wp) * P + wp * Pp;
  vec3 A = wp * G + (1.0 - wp) * L;
  vec3 AI = (1.0 - wp) * I + wp * Ip;
  float wc = inside ? uLambda * exp(-uAlpha * d2(I, AI)) * step(0.001, wp) : 0.0;
  o = vec4(A, wc);
}`,
        // One descent step: O' = O − η·∇E + κ·(O − O_prev), ∇E = −2Δ(O − P) + 2·w_c·(O − A).
        step: HEAD + `
uniform sampler2D uO, uOprev, uP, uA; uniform float uEta, uKappa;
vec3 lap(sampler2D s){ vec3 c = texture(s, uv).rgb; return texture(s, uv + vec2(uTexel.x, 0.0)).rgb + texture(s, uv - vec2(uTexel.x, 0.0)).rgb + texture(s, uv + vec2(0.0, uTexel.y)).rgb + texture(s, uv - vec2(0.0, uTexel.y)).rgb - 4.0 * c; }
void main(){
  vec3 O = texture(uO, uv).rgb, Op = texture(uOprev, uv).rgb; vec4 A = texture(uA, uv);
  vec3 g = -2.0 * (lap(uO) - lap(uP)) + 2.0 * A.a * (O - A.rgb);
  o = vec4(clamp(O - uEta * g + uKappa * (O - Op), 0.0, 1.0), 1.0);
}`,
        copy: HEAD + `uniform sampler2D uS; void main(){ o = vec4(texture(uS, uv).rgb, 1.0); }`,
        // Final: keep the stylised alpha.
        out: HEAD + `uniform sampler2D uO, uP; void main(){ o = vec4(texture(uO, uv).rgb, texture(uP, uv).a); }`
    };
    function create(W, H) {
        const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
        const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
        if (!gl) throw Error('WebGL2 is not available.');
        gl.getExtension('EXT_color_buffer_float');
        const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s)); return s; };
        const progs = {};
        for (const [k, src] of Object.entries(FS)) {
            const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, src));
            gl.bindAttribLocation(pr, 0, 'p'); gl.linkProgram(pr);
            if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(pr));
            progs[k] = { pr, loc: {} };
        }
        const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        const tex = (fmt, type, w = W, h = H, filter = gl.LINEAR) => {
            const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
            const internal = fmt === 'rgba16f' ? gl.RGBA16F : fmt === 'rg32f' ? gl.RG32F : gl.RGBA8;
            const f = fmt === 'rg32f' ? gl.RG : gl.RGBA, ty = fmt === 'rgba16f' ? gl.HALF_FLOAT : fmt === 'rg32f' ? gl.FLOAT : gl.UNSIGNED_BYTE;
            gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, f, ty, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            return t;
        };
        const target = t => { const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, fb }; };
        const P = tex('rgba8'), I = tex('rgba8'), Pp = target(tex('rgba16f')), Ip = target(tex('rgba16f')), Op = target(tex('rgba16f'));
        const A = target(tex('rgba16f', null, W, H, gl.NEAREST));
        const O = [target(tex('rgba16f', null, W, H, gl.NEAREST)), target(tex('rgba16f', null, W, H, gl.NEAREST)), target(tex('rgba16f', null, W, H, gl.NEAREST))];
        let flowTex = null, flowW = 0, flowH = 0, hasPrev = false;
        const use = (name, u) => {
            const p = progs[name]; gl.useProgram(p.pr); let unit = 0;
            for (const [k, v] of Object.entries(u)) {
                let loc = p.loc[k]; if (loc === undefined) loc = p.loc[k] = gl.getUniformLocation(p.pr, k);
                if (loc === null) continue;
                if (v && v.tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, v.tex); gl.uniform1i(loc, unit++); }
                else if (Array.isArray(v)) gl.uniform2fv(loc, v); else gl.uniform1f(loc, v);
            }
        };
        const draw = t => { gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null); gl.viewport(0, 0, W, H); gl.drawArrays(gl.TRIANGLES, 0, 3); };
        const upload = (t, img) => { gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); };
        /* stylised: ImageData/canvas (P_t); original: canvas (I_t); flow: { u, v, fw, fh } towards the previous frame, or null.
           strength 0..1 sets k1 and λ; iterations trades speed for convergence. Returns the canvas (O_t). */
        function frame(stylised, original, flow, { strength = 0.5, alpha = 6500, iterations = 60 } = {}) {
            upload(P, stylised); upload(I, original);
            let has = hasPrev && !!flow;
            if (flow) {
                if (!flowTex || flowW !== flow.fw || flowH !== flow.fh) { if (flowTex) gl.deleteTexture(flowTex); flowTex = tex('rg32f', null, flow.fw, flow.fh); flowW = flow.fw; flowH = flow.fh; }
                // Flip rows to GL's bottom-up order; v flips sign in the shader.
                const rg = new Float32Array(2 * flow.fw * flow.fh);
                for (let y = 0; y < flow.fh; y++) { const sy = flow.fh - 1 - y; for (let x = 0; x < flow.fw; x++) { const s = sy * flow.fw + x, d = 2 * (y * flow.fw + x); rg[d] = flow.u[s]; rg[d + 1] = flow.v[s]; } }
                gl.bindTexture(gl.TEXTURE_2D, flowTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, flow.fw, flow.fh, gl.RG, gl.FLOAT, rg);
            }
            const k1 = 0.08 + 0.42 * strength, lambda = 0.25 + 3.25 * strength;
            use('prep', { uP: { tex: P }, uI: { tex: I }, uPp: { tex: Pp.t }, uIp: { tex: Ip.t }, uOp: { tex: Op.t }, uFlow: { tex: flowTex || P }, uFlowSize: [flowW || 1, flowH || 1], uK1: k1, uLambda: lambda, uAlpha: alpha, uHasPrev: has ? 1 : 0, uTexel: [1 / W, 1 / H] });
            draw(A);
            // Start from the stylised frame; descend.
            use('copy', { uS: { tex: P }, uTexel: [1 / W, 1 / H] }); draw(O[0]); draw(O[1]);
            let a = 0, b = 1, c = 2;   // a = current, b = previous, c = next
            if (has) for (let k = 0; k < iterations; k++) {
                use('step', { uO: { tex: O[a].t }, uOprev: { tex: O[b].t }, uP: { tex: P }, uA: { tex: A.t }, uEta: 0.09, uKappa: 0.2, uTexel: [1 / W, 1 / H] });
                draw(O[c]);
                [b, a, c] = [a, c, b];
            }
            // Keep this frame for the next one.
            use('copy', { uS: { tex: O[a].t }, uTexel: [1 / W, 1 / H] }); draw(Op);
            use('copy', { uS: { tex: P }, uTexel: [1 / W, 1 / H] }); draw(Pp);
            use('copy', { uS: { tex: I }, uTexel: [1 / W, 1 / H] }); draw(Ip);
            use('out', { uO: { tex: O[a].t }, uP: { tex: P }, uTexel: [1 / W, 1 / H] }); draw(null);
            hasPrev = true;
            return canvas;
        }
        function reset() { hasPrev = false; }
        function destroy() { gl.getExtension('WEBGL_lose_context')?.loseContext(); }
        return { frame, reset, destroy, canvas, W, H };
    }
    return { create };
})();
