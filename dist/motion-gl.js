/* Morphogenesis engine: a WebGL2 half-float pipeline in linear light.
   Order follows the physical path of an image: time, then the scene's own
   matter (echoes, refraction), then the lens (glow, diffraction), then film
   (halation, grain) and a soft shoulder instead of a hard clip.
   Drive maps (light, edges, motion, …) can modulate every effect. */
window.TorusMotionGL = (() => {
    'use strict';
    const VERT = `#version 300 es
in vec2 p; out vec2 uv;
void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
    const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray; precision highp sampler3D;
in vec2 uv; out vec4 o;
float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float sq(float x){ return x * x; }
vec3 toLin(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c){ c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
uniform sampler2D uDrive, uMask; uniform float uAspect, uDriveLod; uniform int uWhere, uRCset; uniform vec2 uRC; uniform vec4 uSound;
float driveVal(int m, vec2 q){
  vec4 d = textureLod(uDrive, q, uDriveLod);
  if (m == 1) return d.r; if (m == 2) return 1.0 - d.r; if (m == 3) return d.g;
  if (m == 4) return d.b; if (m == 5) return 1.0 - d.b; if (m == 6) return q.y;
  if (m == 7) { vec2 rc = uRCset == 1 ? uRC : vec2(0.5); return clamp(length((q - rc) * vec2(uAspect, 1.0)) * 1.55, 0.0, 1.0); }
  if (m == 8) return d.a; if (m == 9) return 1.0 - d.a;
  // Sound, the same everywhere in the frame: loudness, bass, treble, beats.
  if (m == 10) return uSound.x; if (m == 11) return uSound.y; if (m == 12) return uSound.z; if (m == 13) return uSound.w;
  return 1.0;
}
// Object groups from Cryptomatte: 1-4 inside group A-D, 5-8 outside it.
float whereOf(int w, vec2 q){
  if (w == 0) return 1.0;
  vec4 g = texture(uMask, q); int k = (w - 1) % 4;
  float v = k == 0 ? g.r : k == 1 ? g.g : k == 2 ? g.b : g.a;
  return w <= 4 ? v : 1.0 - v;
}
float where(vec2 q){ return whereOf(uWhere, q); }
// Torus grade on display-referred colour: navy pressed into the shadows, cream into the lights; midtones and living greens keep their colour.
vec3 torusGrade(vec3 d, float keepCol, float keepGreen, vec3 shadow, vec3 light){
  float L = dot(d, vec3(0.2126, 0.7152, 0.0722));
  vec3 navy = shadow / max(dot(shadow, vec3(0.2126, 0.7152, 0.0722)), 1e-3), cream = light / max(dot(light, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
  float sw = pow(1.0 - smoothstep(0.0, 0.5, L), 1.4), hw = smoothstep(0.55, 1.0, L);
  vec3 chroma = (d - vec3(L)) * keepCol;
  vec3 sh = L * navy + chroma, hi = L * cream + chroma;
  float green = smoothstep(0.02, 0.12, d.g - max(d.r, d.b)) * keepGreen;
  vec3 graded = mix(mix(d, sh, sw), hi, hw * 0.8);
  // A gentle S-curve deepens the navy without crushing it.
  graded = mix(graded, graded * graded * (3.0 - 2.0 * graded), 0.35);
  return mix(graded, d, green * (1.0 - hw));
}
float drive(int m, float a, vec2 q){ return (m == 0 ? 1.0 : mix(1.0, driveVal(m, q), a)) * where(q); }
uint hash(uint x){ x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float rnd(inout uint s){ s = hash(s); return float(s) / 4294967295.0; }
`;
    const SHADERS = {
        copy: `uniform sampler2D uSrc; void main(){ o = texture(uSrc, uv); }`,
        // r: light (display luma), g: edges, b: motion.
        drive: `uniform sampler2D uSrc, uFlow, uDepth; uniform vec2 uFlowSize, uTexel, uDepthRange; uniform int uHasFlow, uHasDepth;
void main(){
  float L = lum(textureLod(uSrc, uv, 1.0).rgb);
  float s = 4.0;
  vec2 dx = vec2(uTexel.x * s, 0.0), dy = vec2(0.0, uTexel.y * s);
  float gx = lum(textureLod(uSrc, uv + dx, 2.0).rgb) - lum(textureLod(uSrc, uv - dx, 2.0).rgb);
  float gy = lum(textureLod(uSrc, uv + dy, 2.0).rgb) - lum(textureLod(uSrc, uv - dy, 2.0).rgb);
  float e = smoothstep(0.02, 0.28, length(vec2(gx, gy)));
  float m = 0.0;
  if (uHasFlow == 1) { vec2 f = texture(uFlow, uv).rg; m = smoothstep(0.0, 1.0, length(f) / (uFlowSize.x * 0.012)); }
  float near = 0.0;
  if (uHasDepth == 1) { float z = texture(uDepth, uv).r; near = z > 1e8 ? 0.0 : clamp((uDepthRange.y - z) / max(uDepthRange.y - uDepthRange.x, 1e-6), 0.0, 1.0); }
  o = vec4(L, e, m, near);
}`,
        // Linear light, optionally pulled from the past (time displacement).
        time: `uniform sampler2D uSrc; uniform sampler2DArray uHist; uniform int uOn, uHead, uN, uDM, uPWhere; uniform float uMax, uAvail, uDA, uDS, uKnee, uPG, uPKeepCol, uPKeepGreen, uPExp; uniform vec3 uPShadow, uPLight;
// Inverse of the output shoulder: clipped highlights regain their energy.
vec3 expand(vec3 c){ float m = max(max(c.r, c.g), c.b); if (m <= uKnee) return c; float u = min((m - uKnee) / (1.0 - uKnee), 0.98); float e = uKnee + (1.0 - uKnee) * u / (1.0 - u); return c * (e / m); }
void main(){
  vec4 c;
  if (uOn == 1) {
    float d = min(uMax * drive(uDM, uDA, uv) * uDS, uAvail);
    float f = floor(d), t = d - f;
    int a = (uHead - int(f) + uN * 8) % uN, b = (uHead - int(f) - 1 + uN * 8) % uN;
    vec4 A = texture(uHist, vec3(uv, float(a)));
    vec4 B = f + 1.0 <= uAvail ? texture(uHist, vec3(uv, float(b))) : A;
    c = mix(A, B, t);
  } else c = texture(uSrc, uv);
  // Grading only some objects (e.g. the world around group A) happens here, on the plate, so light added later keeps its colour.
  float pw = uPG > 0.0 ? whereOf(uPWhere, uv) : 0.0;
  if (pw > 0.0) c.rgb = mix(c.rgb, torusGrade(clamp(c.rgb, 0.0, 1.0), uPKeepCol, uPKeepGreen, uPShadow, uPLight), uPG * pw);
  // Darkening happens before expansion, so near-white grain cannot expand unevenly into speckle.
  float pk = mix(1.0, uPExp, pw);
  o = vec4(pk < 1.0 ? expand(toLin(c.rgb) * pk) : expand(toLin(c.rgb)) * pk, c.a);
}`,
        echoUpdate: `uniform sampler2D uPrev, uCur, uFlow; uniform vec2 uFlowSize, uTexel; uniform vec3 uDecay; uniform float uCarry, uSwirl, uHue, uDiffuse, uThr, uEmit, uT, uDA; uniform int uDM, uHasFlow;
vec2 h2(vec2 p){ p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453) * 2.0 - 1.0; }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(dot(h2(i), f), dot(h2(i + vec2(1, 0)), f - vec2(1, 0)), u.x), mix(dot(h2(i + vec2(0, 1)), f - vec2(0, 1)), dot(h2(i + vec2(1, 1)), f - vec2(1, 1)), u.x), u.y); }
float field(vec2 p){ return noise(p + vec2(0.0, uT * 0.35)) + 0.5 * noise(2.1 * p - vec2(uT * 0.21, 0.0)); }
vec2 curl(vec2 p){ float e = 0.01; return vec2(field(p + vec2(0, e)) - field(p - vec2(0, e)), -(field(p + vec2(e, 0)) - field(p - vec2(e, 0)))) / (2.0 * e); }
vec3 hueRot(vec3 c, float a){ vec3 k = vec3(0.57735); float cs = cos(a); return c * cs + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cs); }
void main(){
  vec2 f = uHasFlow == 1 ? texture(uFlow, uv).rg / uFlowSize : vec2(0.0);
  vec2 q = uv + uCarry * f + uSwirl * curl(uv * vec2(uAspect, 1.0) * 3.0) * 0.0015;
  vec2 r = uTexel * uDiffuse;
  vec4 a = 0.4 * texture(uPrev, q) + 0.15 * (texture(uPrev, q + vec2(r.x, 0)) + texture(uPrev, q - vec2(r.x, 0)) + texture(uPrev, q + vec2(0, r.y)) + texture(uPrev, q - vec2(0, r.y)));
  a.rgb *= uDecay; a.a *= uDecay.g; a.rgb = max(hueRot(a.rgb, uHue), 0.0);
  vec4 c = texture(uCur, uv); float L = lum(c.rgb);
  float e = smoothstep(uThr, uThr + 0.25, L) * drive(uDM, uDA, uv) * uEmit;
  vec3 em = min(c.rgb, vec3(1.6)) * e;
  o = vec4(max(a.rgb, em), max(a.a, c.a * e));
}`,
        echoMix: `uniform sampler2D uCur, uAcc; uniform float uThr, uEmit, uMix, uDA; uniform int uDM;
void main(){
  vec4 c = texture(uCur, uv), a = texture(uAcc, uv);
  float e = smoothstep(uThr, uThr + 0.25, lum(c.rgb)) * drive(uDM, uDA, uv) * uEmit;
  vec3 trail = max(a.rgb - min(c.rgb, vec3(1.6)) * e, 0.0) * uMix;
  o = vec4(c.rgb + trail, max(c.a, clamp(lum(trail) * 2.0, 0.0, 1.0) * a.a));
}`,
        // Light passes through membranes: each wavelength bends by a different amount.
        refract: `uniform sampler2D uImg; uniform vec2 uTexel; uniform float uStrength, uDisp, uLod, uDA; uniform int uDM; uniform vec3 uW[8];
float h(vec2 q){ return pow(max(lum(textureLod(uImg, q, uLod).rgb), 0.0), 0.4545); }
void main(){
  float s = exp2(uLod);
  vec2 dx = vec2(uTexel.x * s, 0.0), dy = vec2(0.0, uTexel.y * s);
  vec2 g = vec2(h(uv + dx) - h(uv - dx), h(uv + dy) - h(uv - dy));
  vec2 off = g * uStrength * drive(uDM, uDA, uv);
  vec4 base = textureLod(uImg, uv, 0.0);
  vec3 col = vec3(0.0);
  for (int k = 0; k < 8; k++) {
    float lam = (float(k) + 0.5) / 8.0;
    col += textureLod(uImg, uv - off * (1.0 + uDisp * (lam - 0.5) * 2.0), 0.0).rgb * uW[k];
  }
  o = vec4(col, base.a);
}`,
        // Circle of confusion from the depth pass: r = |CoC| in pixels, g = depth.
        coc: `uniform sampler2D uDepth; uniform float uFocus, uScale, uMaxR;
void main(){
  float z = texture(uDepth, uv).r; z = z > 1e8 || z <= 0.0 ? 60000.0 : min(z, 60000.0);
  float c = min(uScale * abs(1.0 - uFocus / z), uMaxR);
  o = vec4(c, z, 0.0, 1.0);
}`,
        // Scatter-as-gather bokeh through the chosen aperture's shape.
        dof: `uniform sampler2D uImg, uCoc; uniform vec2 uTexel; uniform vec2 uP[128]; uniform int uN; uniform float uMaxR;
void main(){
  vec4 cc = texture(uCoc, uv); float c0 = cc.r, z0 = cc.g;
  float R = min(max(c0, textureLod(uCoc, uv, 4.0).r * 1.6), uMaxR);
  vec4 centre = texture(uImg, uv);
  if (R < 0.6) { o = centre; return; }
  uint s = hash(uint(gl_FragCoord.x) * 1973u ^ uint(gl_FragCoord.y) * 9277u);
  vec2 j = (vec2(rnd(s), rnd(s)) - 0.5) * (0.45 / sqrt(float(uN)));
  // Each tap reads a pre-blurred image as wide as the gap between taps, so shapes come out continuous.
  float lod = max(0.0, log2(1.8 * R / sqrt(float(uN))));
  vec4 acc = textureLod(uImg, uv, lod * smoothstep(0.5, 2.0, c0)); float wsum = 1.0;
  for (int k = 0; k < 128; k++) {
    if (k >= uN) break;
    vec2 p = (uP[k] + j) * R; float d = length(p);
    vec2 q = uv + p * uTexel;
    vec4 sc = textureLod(uCoc, q, 0.0);
    float w = smoothstep(d - 1.0, d + 0.5, sc.r) * (0.75 + 0.5 * dot(uP[k], uP[k]));
    // Background cannot spread over a sharper foreground.
    if (sc.g > z0 + 0.01 * z0) w *= smoothstep(d - 1.0, d + 0.5, c0);
    acc += textureLod(uImg, q, lod) * w; wsum += w;
  }
  o = acc / wsum;
}`,
        // The organism sheds shells of its own past: earlier frames, expanding from a centre, turning hue with age.
        emanate: `uniform sampler2D uCur; uniform sampler2DArray uHist; uniform int uHead, uN, uShells, uDM, uStyle; uniform float uSoft; uniform float uAvail, uStep, uGrow, uThr, uRadius, uInner, uHue, uMix, uDecay, uDA; uniform vec2 uCentre, uTexel;
vec3 hueRot(vec3 c, float a){ vec3 k = vec3(0.57735); float cs = cos(a); return c * cs + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cs); }
float L8(vec2 q, float layer){ return lum(texture(uHist, vec3(q, layer)).rgb); }
void main(){
  vec4 c = texture(uCur, uv); vec3 add = vec3(0.0);
  vec2 asp = vec2(uAspect, 1.0);
  float rr = length((uv - uCentre) * asp);
  // A halo outside the body: nothing inside the inner radius, fading out by the reach.
  float ring = smoothstep(uInner * 0.85, uInner * 1.1, rr) * (1.0 - smoothstep(uRadius * 0.7, uRadius, rr));
  if (ring <= 0.0) { o = c; return; }
  for (int k = 1; k <= 12; k++) {
    if (k > uShells) break;
    float d = min(float(k) * uStep, uAvail);
    if (d < 1.0) break;
    float layer = float((uHead - int(d) + uN * 8) % uN);
    vec2 q = uCentre + (uv - uCentre) / (1.0 + float(k) * uGrow);
    if (uStyle == 1) {
      vec2 e = uTexel * 1.5;
      float gx = L8(q + vec2(e.x, 0.0), layer) - L8(q - vec2(e.x, 0.0), layer), gy = L8(q + vec2(0.0, e.y), layer) - L8(q - vec2(0.0, e.y), layer);
      float edge = smoothstep(uThr, uThr + 0.12, length(vec2(gx, gy)));
      vec3 h = toLin(texture(uHist, vec3(q, layer)).rgb);
      vec3 tint = hueRot(mix(vec3(0.85, 0.95, 1.0), h / max(lum(h), 0.05) * 0.6, 0.5), float(k) * uHue);
      add += max(tint, 0.0) * edge * exp(-float(k) * uDecay);
    } else {
      // Aura: only the bright, living parts of the past, softened, expanding as pulses of light.
      vec3 acc = vec3(0.0); float r = uSoft * (1.0 + 0.4 * float(k));
      for (int t = 0; t < 9; t++) {
        float an = float(t) * 2.3999632, rad = sqrt((float(t) + 0.5) / 9.0) * r;
        vec3 h = toLin(texture(uHist, vec3(q + vec2(cos(an), sin(an)) * rad * vec2(1.0 / uAspect, 1.0), layer)).rgb);
        acc += h * smoothstep(uThr, uThr + 0.2, lum(h));
      }
      add += max(hueRot(acc / 9.0, float(k) * uHue), 0.0) * exp(-float(k) * uDecay);
    }
  }
  add *= uMix * ring * drive(uDM, uDA, uv);
  o = vec4(c.rgb + add, max(c.a, clamp(lum(add) * 2.0, 0.0, 1.0)));
}`,
        // A drawn overlay (the torus field) added as light, so lens and film passes act on it.
        overlay: `uniform sampler2D uCur, uOv; uniform float uI;
void main(){
  vec4 c = texture(uCur, uv), v = texture(uOv, uv);
  vec3 add = toLin(v.rgb) * v.a * uI;
  o = vec4(c.rgb + add, max(c.a, clamp(v.a * uI, 0.0, 1.0)));
}`,
        prefilter: `uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uThr, uKnee, uDA; uniform int uDM; uniform vec3 uTint;
void main(){
  vec3 c = 0.25 * (texture(uSrc, uv + uTexel * vec2(-0.5, -0.5)).rgb + texture(uSrc, uv + uTexel * vec2(0.5, -0.5)).rgb
                 + texture(uSrc, uv + uTexel * vec2(-0.5, 0.5)).rgb + texture(uSrc, uv + uTexel * vec2(0.5, 0.5)).rgb);
  float L = max(lum(c), 1e-5);
  float k = max(uKnee, 1e-4), x = L - uThr + k;
  float w = L > uThr + k ? L - uThr : x > 0.0 ? x * x / (4.0 * k) : 0.0;
  o = vec4(c * (w / L) * uTint * drive(uDM, uDA, uv), 1.0);
}`,
        down: `uniform sampler2D uSrc; uniform vec2 uTexel;
void main(){
  vec3 c = texture(uSrc, uv).rgb * 0.5;
  c += 0.125 * (texture(uSrc, uv + uTexel * vec2(-1, -1)).rgb + texture(uSrc, uv + uTexel * vec2(1, -1)).rgb
              + texture(uSrc, uv + uTexel * vec2(-1, 1)).rgb + texture(uSrc, uv + uTexel * vec2(1, 1)).rgb);
  o = vec4(c, 1.0);
}`,
        up: `uniform sampler2D uSmall, uLevel; uniform vec2 uTexel; uniform vec3 uW; uniform int uHasSmall;
void main(){
  vec3 c = texture(uLevel, uv).rgb * uW;
  if (uHasSmall == 1) {
    vec2 t = uTexel;
    vec3 s = 4.0 * texture(uSmall, uv).rgb;
    s += 2.0 * (texture(uSmall, uv + vec2(t.x, 0)).rgb + texture(uSmall, uv - vec2(t.x, 0)).rgb + texture(uSmall, uv + vec2(0, t.y)).rgb + texture(uSmall, uv - vec2(0, t.y)).rgb);
    s += texture(uSmall, uv + t).rgb + texture(uSmall, uv - t).rgb + texture(uSmall, uv + vec2(t.x, -t.y)).rgb + texture(uSmall, uv + vec2(-t.x, t.y)).rgb;
    c += s / 16.0;
  }
  o = vec4(c, 1.0);
}`,
        // ---------- Holographic (linear light) ----------
        // Thin film: Airy summation of the two reflections of a film of thickness d, per wavelength (24 samples, 380–740 nm),
        // projected with the CIE 1931 observer (Wyman, Sloan & Shirley 2013 fit) to linear sRGB and normalised to white.
        // Foil: a mosaic of gratings; wavelength λ = D·|s|/m reaches the eye for order m. Projection: scanned light.
        holo: `uniform sampler2D uImg, uDepth; uniform vec2 uTexel, uDepthRange; uniform int uKind, uHasDepth, uDM; uniform float uMix, uSheen, uThick, uVar, uRelief, uSweep, uScale, uT, uDA, uIor, uFrame;
float g3(float l, float m, float a, float b){ float s = l < m ? a : b; float x = (l - m) / s; return exp(-0.5 * x * x); }
vec3 cmf(float l){ return vec3(1.056 * g3(l, 599.8, 37.9, 31.0) + 0.362 * g3(l, 442.0, 16.0, 26.7) - 0.065 * g3(l, 501.1, 20.4, 26.2),
  0.821 * g3(l, 568.8, 46.9, 40.5) + 0.286 * g3(l, 530.9, 16.3, 31.1), 1.217 * g3(l, 437.0, 11.8, 36.0) + 0.681 * g3(l, 459.0, 26.0, 13.8)); }
vec3 xyz2rgb(vec3 c){ return vec3(3.2406 * c.x - 1.5372 * c.y - 0.4986 * c.z, -0.9689 * c.x + 1.8758 * c.y + 0.0415 * c.z, 0.0557 * c.x - 0.2040 * c.y + 1.0570 * c.z); }
vec2 h2(vec2 p){ p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i).x, h2(i + vec2(1, 0)).x, u.x), mix(h2(i + vec2(0, 1)).x, h2(i + vec2(1, 1)).x, u.x), u.y); }
float height(vec2 q, float lod){
  if (uHasDepth == 1) { float z = textureLod(uDepth, q, 0.0).r; return z > 1e8 ? 0.0 : clamp((uDepthRange.y - z) / max(uDepthRange.y - uDepthRange.x, 1e-6), 0.0, 1.0); }
  return pow(max(lum(textureLod(uImg, q, lod).rgb), 0.0), 0.4545);
}
// Reflectance of a film (n2) between air (1) and a base (n3) at incidence cos1, for wavelength l (nm), thickness d (nm).
float airy(float l, float d, float cos1, float n2, float n3){
  float s1 = sqrt(max(0.0, 1.0 - cos1 * cos1)), s2 = s1 / n2, cos2 = sqrt(max(0.0, 1.0 - s2 * s2)), s3 = s1 / n3, cos3 = sqrt(max(0.0, 1.0 - s3 * s3));
  float rs12 = (cos1 - n2 * cos2) / (cos1 + n2 * cos2), rp12 = (n2 * cos1 - cos2) / (n2 * cos1 + cos2);
  float rs23 = (n2 * cos2 - n3 * cos3) / (n2 * cos2 + n3 * cos3), rp23 = (n3 * cos2 - n2 * cos3) / (n3 * cos2 + n2 * cos3);
  float ph = 12.566370614 * n2 * d * cos2 / l, c = cos(ph);
  float Rs = (rs12 * rs12 + rs23 * rs23 + 2.0 * rs12 * rs23 * c) / (1.0 + rs12 * rs12 * rs23 * rs23 + 2.0 * rs12 * rs23 * c);
  float Rp = (rp12 * rp12 + rp23 * rp23 + 2.0 * rp12 * rp23 * c) / (1.0 + rp12 * rp12 * rp23 * rp23 + 2.0 * rp12 * rp23 * c);
  return 0.5 * (Rs + Rp);
}
vec3 spectral(float l){ return max(xyz2rgb(cmf(l)), 0.0); }
void main(){
  vec4 c = texture(uImg, uv);
  float wRaw = uMix * drive(uDM, uDA, uv);
  float w = clamp(wRaw, 0.0, 1.0);
  float wBoost = max(wRaw, 0.0);
  float lod = 1.0 + uScale * 4.0, e = exp2(lod);
  vec2 dx = vec2(uTexel.x * e, 0.0), dy = vec2(0.0, uTexel.y * e);
  vec2 g = vec2(height(uv + dx, lod) - height(uv - dx, lod), height(uv + dy, lod) - height(uv - dy, lod)) * uRelief * 6.0;
  vec3 n = normalize(vec3(-g, 1.0));
  // A light that circles slowly over the picture; the viewer looks straight on.
  float a = uT * (0.15 + 1.2 * uSweep);
  vec3 L = normalize(vec3(0.55 * cos(a), 0.55 * sin(a * 0.83 + 1.3), 1.0)), V = vec3(0.0, 0.0, 1.0), Hh = normalize(L + V);
  float cosI = clamp(dot(n, Hh), 0.05, 1.0);
  vec3 env = textureLod(uImg, uv, 4.0 + 2.0 * uScale).rgb;           // what the surface reflects: the blurred scene
  float envL = max(lum(env), 0.0);
  vec3 col = c.rgb;
  if (uKind == 0) {
    // Thickness: base, varied by a slow drifting field and by the relief (thicker in hollows, as films drain).
    vec2 q = uv * vec2(uAspect, 1.0) * (1.5 + 6.0 * (1.0 - uScale));
    float f = vnoise(q + vec2(uT * 0.05, -uT * 0.035)) * 0.65 + vnoise(q * 2.7 - vec2(uT * 0.08, 0.0)) * 0.35;
    float d = uThick * (1.0 + uVar * 1.4 * (f - 0.5)) * (1.0 + 0.35 * uVar * (0.5 - height(uv, lod)));
    vec3 acc = vec3(0.0), ref = vec3(0.0);
    for (int k = 0; k < 24; k++) {
      float l = 380.0 + 360.0 * (float(k) + 0.5) / 24.0; vec3 cm = xyz2rgb(cmf(l));
      acc += cm * airy(l, max(d, 1.0), cosI, uIor, 1.0); ref += cm;
    }
    vec3 R = max(acc / ref, 0.0);                                    // white-normalised interference colour, 0..~0.2
    vec3 tint = min(R / max(lum(R), 1e-4), vec3(2.5));
    float Ls = lum(col);
    // Colour the surface by its interference where it catches light; dark ground keeps its own colour.
    float catchL = 0.25 + 0.75 * smoothstep(0.04, 0.55, Ls);
    col = mix(col, Ls * mix(vec3(1.0), tint, 0.78), w * catchL);
    col += R * (envL + 0.08) * uSheen * (6.8 + 2.4 * wBoost) * drive(uDM, uDA, uv);   // and reflect the scene in it
  } else if (uKind == 1) {
    // Foil: cells of microscopic gratings at random angles, slightly tilted facets.
    float cells = 10.0 + 70.0 * (1.0 - uScale);
    vec2 cid = floor(uv * vec2(uAspect, 1.0) * cells);
    vec2 r = h2(cid + 17.0);
    float phi = r.x * 3.14159265; vec2 gdir = vec2(cos(phi), sin(phi));
    vec2 tilt = L.xy + 2.0 * n.xy + (r - 0.5) * 0.25;
    float s = abs(dot(tilt, gdir)), perp = dot(tilt, vec2(-gdir.y, gdir.x));
    float D = 1300.0 * (0.6 + uThick / 900.0);                        // groove spacing in nm
    vec3 rainbow = vec3(0.0);
    for (int m = 1; m <= 3; m++) {
      float l = D * s / float(m);
      if (l > 380.0 && l < 740.0) rainbow += spectral(l) / float(m);
    }
    float lobe = exp(-sq(perp / (0.25 + 0.4 * uVar)));
    float Ls = lum(col);
    // The foil throws its spectra where the picture is lit; the dark ground stays dark.
    vec3 add = rainbow * lobe * (Ls * 1.6 + envL * 0.6 * smoothstep(0.02, 0.22, Ls)) * uSheen * (3.6 + 1.2 * wBoost);
    col = mix(col, Ls * (0.55 + 0.95 * rainbow * lobe / max(lum(rainbow * lobe) + 0.25, 0.25)), w * 0.7) + add * drive(uDM, uDA, uv);
  } else {
    // Projection: light only, in cyan, scanned, flickering, edges brighter (Fresnel), with a drifting interference band.
    float Ls = lum(col), edge = length(g) * 1.5;
    float y = uv.y / uTexel.y;
    float scan = 0.55 + 0.45 * sin(y * 3.14159265 / (1.5 + 2.5 * uScale) + uT * 6.0);
    float band = 1.0 + 1.2 * exp(-sq((fract(uv.y * 0.6 - uT * (0.08 + 0.3 * uSweep)) - 0.5) / 0.04));
    uint sd = hash(uint(uFrame) * 747796405u); float flick = 0.9 + 0.2 * rnd(sd);
    vec2 ab = vec2(uTexel.x * (2.0 + 6.0 * uVar), 0.0);
    float Lr = lum(texture(uImg, uv + ab).rgb), Lb = lum(texture(uImg, uv - ab).rgb);
    vec3 holo = vec3(0.25 * Lr, 0.85 * Ls, 1.0 * Lb) * 1.3 + vec3(0.35, 0.9, 1.0) * edge * (0.5 + uSheen);
    holo *= scan * band * flick;
    col = mix(col, holo + col * 0.08, w);
  }
  o = vec4(max(col, 0.0), c.a);
}`,
        // ---------- Meltdown: datamosh with optical flow (Careaga, Krishna Reddy & Aksoy, SIGGRAPH Asia 2023 posters) ----------
        // M_t = warp(M_{t-1}, gain·v) + r·(I_t − warp(I_{t-1}, v)); v is the backward flow, block-quantised like MPEG vectors.
        moshUpdate: `uniform sampler2D uCur, uPrevM, uPrevSrc, uFlow; uniform vec2 uFlowSize, uSize; uniform float uGain, uBlock, uRes; uniform int uHasFlow, uState;
void main(){
  vec4 cur = texture(uCur, uv);
  if (uState == 1) { o = cur; return; }                     // keyframe: refresh
  if (uState == 2) { o = texture(uPrevM, uv); return; }     // cut: the new shot's keyframe is dropped
  vec2 bq = uBlock > 1.0 ? (floor(uv * uSize / uBlock) + 0.5) * uBlock / uSize : uv;
  vec2 v = uHasFlow == 1 ? texture(uFlow, bq).rg / uFlowSize : vec2(0.0);
  vec4 m = texture(uPrevM, uv + v * uGain);
  vec4 res = cur - texture(uPrevSrc, uv + v);
  o = vec4(clamp(m.rgb + uRes * res.rgb, 0.0, 16.0), max(m.a, cur.a));
}`,
        moshMix: `uniform sampler2D uCur, uM; uniform float uMix, uDA; uniform int uDM;
void main(){ vec4 c = texture(uCur, uv), m = texture(uM, uv); o = mix(c, m, uMix * drive(uDM, uDA, uv)); }`,
        // ---------- display-referred stylisation (after the output shoulder) ----------
        // Torus Cybernetics: 4 living engines (Autopoiesis, Heterarchy, Bio-Sensor, Signal Matrix).
        cybernetics: `uniform sampler2D uImg; uniform vec2 uSize; uniform float uIntensity, uAuto, uHet, uBio, uMat, uScale, uSpeed, uChroma, uThr, uEdgeLock, uBgDark, uMix, uT, uDA; uniform int uPalette, uDM;
float ch12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 ch22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float cvnoise(vec2 p){ vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f); return mix(mix(ch12(i), ch12(i + vec2(1,0)), u.x), mix(ch12(i + vec2(0,1)), ch12(i + vec2(1,1)), u.x), u.y); }
float cfbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { v += a * cvnoise(p); p = p * 2.04 + vec2(17.1, 31.7); a *= 0.5; } return v; }
float cSegDist(vec2 p, vec2 a, vec2 b, out float tOut){ vec2 ba = b - a, pa = p - a; float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0); tOut = h; return length(pa - ba * h); }
float cGlyph(int d, int gx, int gy){
  if (gx < 0 || gx > 2 || gy < 0 || gy > 4) return 0.0;
  int m = 0;
  if (d == 0) m = 31599; else if (d == 1) m = 11415; else if (d == 2) m = 29671; else if (d == 3) m = 29647; else if (d == 4) m = 23497;
  else if (d == 5) m = 31183; else if (d == 6) m = 31215; else if (d == 7) m = 29257; else if (d == 8) m = 31727; else m = 31695;
  return float((m >> (14 - (gy * 3 + gx))) & 1);
}
void main(){
  vec4 src = textureLod(uImg, uv, 0.0);
  vec3 srcRGB = clamp(src.rgb, 0.0, 1.0);
  float wDrive = uMix * drive(uDM, uDA, uv);
  if (wDrive <= 0.0001 || uIntensity <= 0.0001) { o = src; return; }
  vec2 px = 1.0 / max(uSize, vec2(1.0));
  vec2 pAsp = vec2(uv.x * uAspect, uv.y);
  float Lc = lum(srcRGB);
  float Lr = lum(textureLod(uImg, uv + vec2(px.x * 2.0, 0.0), 0.0).rgb);
  float Ll = lum(textureLod(uImg, uv - vec2(px.x * 2.0, 0.0), 0.0).rgb);
  float Lu = lum(textureLod(uImg, uv + vec2(0.0, px.y * 2.0), 0.0).rgb);
  float Ld = lum(textureLod(uImg, uv - vec2(0.0, px.y * 2.0), 0.0).rgb);
  vec2 grad = vec2(Lr - Ll, Lu - Ld);
  float edgeMag = clamp(length(grad) * 5.2, 0.0, 1.0);
  float tt = uT * (0.35 + 1.45 * uSpeed) + 0.91;
  float sc = clamp(uScale, 0.15, 2.5);
  float thr = clamp(uThr, 0.0, 0.95);
  float gate = smoothstep(thr * 0.55, thr * 0.55 + 0.35, max(Lc, edgeMag * 1.15));
  float regionW = mix(1.0, clamp(edgeMag * 1.35 + smoothstep(thr, thr + 0.3, Lc) * 0.55, 0.0, 1.0), uEdgeLock);
  vec3 cPri, cSec, cAcc;
  if (uPalette == 1)      { cPri = vec3(0.92, 0.75, 0.38); cSec = vec3(0.98, 0.94, 0.82); cAcc = vec3(0.45, 0.85, 0.88); }
  else if (uPalette == 2) { cPri = vec3(0.35, 0.62, 1.00); cSec = vec3(0.55, 0.92, 0.98); cAcc = vec3(0.70, 0.45, 1.00); }
  else if (uPalette == 3) { cPri = vec3(0.32, 0.94, 0.56); cSec = vec3(0.84, 1.00, 0.80); cAcc = vec3(0.24, 0.82, 0.78); }
  else if (uPalette == 4) { cPri = vec3(1.00, 0.22, 0.76); cSec = vec3(0.14, 0.94, 1.00); cAcc = vec3(0.98, 0.86, 0.45); }
  else if (uPalette == 5) { vec3 nm = srcRGB / max(Lc, 0.12); cPri = clamp(nm * 0.95, 0.15, 1.35); cSec = mix(cPri, vec3(0.95, 0.95, 1.0), 0.45); cAcc = cPri.zxy; }
  else                    { cPri = vec3(0.36, 0.90, 0.84); cSec = vec3(0.90, 0.72, 0.36); cAcc = vec3(0.94, 0.91, 0.84); }
  vec3 base = mix(srcRGB, srcRGB * vec3(0.32, 0.38, 0.50) + vec3(0.015, 0.022, 0.045), uBgDark * 0.85);
  vec3 accum = base;
  if (uAuto > 0.001) {
    float aAmt = uAuto * uIntensity;
    vec2 fp = pAsp * (3.2 * sc) + vec2(tt * 0.18, -tt * 0.14);
    float n1 = cfbm(fp), n2 = cfbm(fp + vec2(3.7, 1.9) + grad * 4.0);
    vec2 curl = vec2(n2 - 0.5, 0.5 - n1) * (0.022 * aAmt * (0.4 + 0.9 * regionW));
    vec2 uv2 = uv + curl + vec2(grad.y, -grad.x) * (0.028 * aAmt);
    float ch = 0.008 * uChroma * aAmt * (0.4 + edgeMag);
    vec3 warped = vec3(textureLod(uImg, uv2 + vec2(ch, ch * 0.3), 0.0).r, textureLod(uImg, uv2, 0.0).g, textureLod(uImg, uv2 - vec2(ch, -ch * 0.3), 0.0).b);
    float rd = pow(0.5 + 0.5 * sin((n1 * 6.28318 + Lc * 8.5) * (1.2 + 0.8 * sc) - tt * 1.6), 3.0) * smoothstep(0.06, 0.45, edgeMag + Lc * 0.5);
    accum = mix(base, warped, clamp(0.65 * aAmt * regionW, 0.0, 0.92)) + mix(cPri, cSec, n2) * rd * (0.42 * aAmt * regionW);
  }
  if (uHet > 0.001) {
    float hAmt = uHet * uIntensity;
    float gridN = 8.0 + 10.0 * sc;
    vec2 gp = pAsp * gridN, cell = floor(gp);
    vec2 nodes[9]; float energies[9];
    int idx = 0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 cid = cell + vec2(float(i), float(j));
      vec2 rnd = ch22(cid + 7.0);
      vec2 npos = cid + 0.5 + (rnd - 0.5) * 0.55 + 0.22 * vec2(sin(tt * 0.9 + rnd.x * 6.28), cos(tt * 0.83 + rnd.y * 6.28));
      vec2 nuv = vec2(npos.x / (gridN * uAspect), npos.y / gridN);
      float nL = lum(textureLod(uImg, nuv, 0.0).rgb);
      float nR = lum(textureLod(uImg, nuv + vec2(px.x * 4.0, 0.0), 0.0).rgb);
      nodes[idx] = npos;
      energies[idx] = smoothstep(thr * 0.5, thr * 0.5 + 0.35, clamp(nL * 0.85 + abs(nR - nL) * 3.5, 0.0, 1.0));
      idx++;
    }
    float d1 = 1e6, d2 = 1e6, nodeGlow = 0.0;
    for (int k = 0; k < 9; k++) {
      float d = length(gp - nodes[k]);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      nodeGlow += energies[k] * exp(-d * d * 75.0);
    }
    float vorEdge = exp(-sq((d2 - d1) * 18.0)) * gate * 0.35;
    float linkGlow = 0.0, pulseGlow = 0.0;
    for (int k = 0; k < 9; k++) {
      if (k == 4) continue;
      float pairE = energies[4] * energies[k];
      if (pairE < 0.05) continue;
      float segLen = length(nodes[k] - nodes[4]);
      if (segLen > 1.48) continue;
      float tSeg = 0.0;
      float sd = cSegDist(gp, nodes[4], nodes[k], tSeg);
      linkGlow += exp(-sd * sd * 950.0) * pairE * (1.0 - segLen / 1.55);
      float wave = fract(tSeg - tt * 0.55 + float(k) * 0.17);
      pulseGlow += exp(-sq((wave - 0.5) * 9.0)) * exp(-sd * sd * 380.0) * pairE;
    }
    accum += (cPri * (linkGlow * 0.85 + vorEdge * 0.55) + cSec * (pulseGlow * 1.45 + nodeGlow * 1.15) + cAcc * (nodeGlow * 0.55)) * (0.85 * hAmt);
  }
  if (uBio > 0.001) {
    float bAmt = uBio * uIntensity;
    float Ls = (Lc * 2.0 + Lr + Ll + Lu + Ld) / 6.0;
    float iso = smoothstep(0.065, 0.012, abs(fract(Ls * (8.0 + 10.0 * sc)) - 0.5)) * smoothstep(thr * 0.35, thr * 0.35 + 0.25, Ls);
    float scanD = abs(uv.y - fract(tt * 0.14));
    float scanBeam = exp(-scanD * 55.0) * (0.45 + 0.55 * edgeMag);
    float tickX = smoothstep(0.06, 0.0, abs(fract(uv.x * 40.0 * sc) - 0.5)) * exp(-scanD * 140.0);
    vec2 rGrid = pAsp * (5.5 * sc), rLocal = fract(rGrid) - 0.5, rCell = floor(rGrid);
    float rL = lum(textureLod(uImg, vec2((rCell.x + 0.5) / (5.5 * sc * uAspect), (rCell.y + 0.5) / (5.5 * sc)), 0.0).rgb);
    float rAct = smoothstep(max(0.55, thr + 0.25), max(0.75, thr + 0.45), rL);
    float cH = smoothstep(0.025, 0.006, abs(rLocal.y)) * smoothstep(0.24, 0.12, abs(rLocal.x)) * smoothstep(0.04, 0.08, abs(rLocal.x));
    float cV = smoothstep(0.025, 0.006, abs(rLocal.x)) * smoothstep(0.24, 0.12, abs(rLocal.y)) * smoothstep(0.04, 0.08, abs(rLocal.y));
    float ring = smoothstep(0.022, 0.006, abs(length(rLocal) - 0.28));
    accum += (cPri * (iso * 0.72 + scanBeam * 0.55) + cSec * ((cH + cV + ring * 0.7) * rAct * 0.95 + tickX * 0.85) + cAcc * (iso * scanBeam * 0.8)) * (0.80 * bAmt);
  }
  if (uMat > 0.001) {
    float mAmt = uMat * uIntensity;
    float cellH = max(8.0, 26.0 / clamp(sc, 0.35, 2.2));
    vec2 cs = vec2(cellH * 0.68, cellH), pxPos = vec2(uv.x, 1.0 - uv.y) * uSize;
    vec2 cellID = floor(pxPos / cs), loc = fract(pxPos / cs);
    vec2 cUV = (cellID + 0.5) * cs / uSize; cUV.y = 1.0 - cUV.y;
    float cL = clamp(lum(textureLod(uImg, cUV, 0.0).rgb), 0.0, 0.999);
    int zone = int(floor(cL * 10.0)), syz = min(zone, 9 - zone);
    float hC = ch12(cellID + 11.0);
    int digit = ch12(cellID + floor(tt * 2.2 + hC * 9.0) * 1.37) < 0.22 ? abs(2 * zone - 9) : zone;
    float kW = syz == 1 ? 0.0 : syz == 2 ? 0.33 : syz == 4 ? 0.66 : 0.5;
    float pulse = 0.55 + 0.95 * exp(-sq((fract(tt * 0.28 - kW) - 0.5) * 5.0));
    float gOn = cGlyph(digit, int(floor((loc.x - 0.16) / 0.68 * 3.0)), int(floor((loc.y - 0.14) / 0.72 * 5.0)));
    vec3 gCol = syz <= 1 ? cPri : syz <= 3 ? cSec : cAcc;
    float mGate = mix(smoothstep(thr * 0.4, thr * 0.4 + 0.25, cL), regionW, uEdgeLock);
    accum += gCol * gOn * pulse * (0.25 + 0.85 * cL) * (0.95 * mAmt * mGate);
  }
  float mMax = max(accum.x, max(accum.y, accum.z));
  if (mMax > 0.85) { float s = (mMax - 0.85) / 0.15; accum *= (0.85 + 0.15 * s / (1.0 + 0.75 * s)) / mMax; }
  o = vec4(mix(srcRGB, clamp(accum, 0.0, 1.0), clamp(wDrive, 0.0, 1.0)), src.a);
}`,
        // Decimal labyrinth: each cell shows its zone 0–9 (from brightness); syzygies (pairs summing to nine) share colour;
        // currents (their differences) flicker through the cells; pulses run the Time-Circuit 8::1 → 7::2 → 5::4.
        numogram: `uniform sampler2D uImg, uAtlas; uniform vec2 uSize; uniform float uCell, uMix, uT, uSpeed, uGlow, uGround, uDA; uniform int uColour, uDM;
vec3 syzCol(int s){
  if (s == 0) return vec3(0.42, 0.36, 0.95);   // 9::0  Plex
  if (s == 1) return vec3(0.35, 0.86, 0.95);   // 8::1
  if (s == 2) return vec3(0.62, 0.92, 0.55);   // 7::2
  if (s == 3) return vec3(0.95, 0.90, 0.78);   // 6::3  Warp
  return vec3(0.92, 0.70, 0.30);               // 5::4
}
void main(){
  vec4 base = texture(uImg, uv);
  vec2 px = vec2(uv.x, 1.0 - uv.y) * uSize;
  vec2 cs = vec2(uCell * 0.62, uCell), cell = floor(px / cs), local = fract(px / cs);
  vec2 cuv = (cell + 0.5) * cs / uSize; cuv.y = 1.0 - cuv.y;
  vec3 cc = textureLod(uImg, cuv, log2(uCell)).rgb;
  float L = clamp(lum(cc), 0.0, 0.9999);
  int z = int(floor(L * 10.0)), s = min(z, 9 - z), cur = abs(2 * z - 9);
  uint hs = hash(uint(int(cell.x) + 4096) * 73856093u ^ uint(int(cell.y) + 4096) * 19349663u);
  float ph = float(hs & 1023u) / 1023.0;
  uint tick = uint(floor(uT * (0.5 + 10.0 * uSpeed) + ph * 7.0));
  uint hf = hash(hs ^ tick * 2654435761u);
  int d = (float(hf & 1023u) / 1023.0) < 0.12 + 0.25 * uSpeed ? cur : z;
  // Time-Circuit pulse: 8::1 (s=1) → 7::2 (s=2) → 5::4 (s=4) → back.
  float k = s == 1 ? 0.0 : s == 2 ? 1.0 : s == 4 ? 2.0 : -1.0;
  float pulse = k < 0.0 ? (s == 3 ? 0.6 + 0.4 * sin(uT * 7.0 + ph * 6.28) : 0.55) : 0.55 + 0.9 * exp(-sq((fract(uT * (0.08 + 0.4 * uSpeed) - k / 3.0) - 0.5) * 5.0));
  vec2 inset = (local - 0.5) * 1.12 + 0.5;
  float a = (inset.x < 0.0 || inset.x > 1.0 || inset.y < 0.0 || inset.y > 1.0) ? 0.0 : texture(uAtlas, vec2((float(d) + inset.x) / 10.0, 1.0 - inset.y)).r;
  vec3 gc = uColour == 0 ? syzCol(s) * (0.35 + 0.95 * L) : cc / max(lum(cc), 0.08) * (0.25 + 0.9 * L);
  vec3 col = base.rgb * uGround * 0.8 + gc * a * pulse * (0.8 + uGlow);
  o = vec4(mix(base.rgb, clamp(col, 0.0, 1.0), uMix * drive(uDM, uDA, uv)), base.a);
}`,
        // Pattern coordinates carried by the motion, so dither dots stick to moving surfaces (after Skovbo Johansen's
        // surface-stable dithering, here driven by optical flow instead of a mesh's UVs). Relaxes slowly to the screen.
        ditherCoord: `uniform sampler2D uPrevC, uFlow; uniform vec2 uFlowSize, uSize; uniform int uHasFlow, uFresh; uniform float uRelax;
void main(){
  vec2 px = uv * uSize;
  if (uFresh == 1 || uHasFlow == 0) { o = vec4(px, 0.0, 1.0); return; }
  vec2 v = texture(uFlow, uv).rg / uFlowSize;
  vec2 p = texture(uPrevC, uv + v).rg;
  if (uv.x + v.x < 0.0 || uv.x + v.x > 1.0 || uv.y + v.y < 0.0 || uv.y + v.y > 1.0) p = px;
  o = vec4(mix(p, px, uRelax), 0.0, 1.0);
}`,
        dither: `uniform sampler2D uImg, uCoord, uBlue; uniform vec2 uSize; uniform int uPattern, uPalette, uStick, uN, uDM; uniform float uCell, uLevels, uContrast, uSpread, uGlitch, uMix, uDA; uniform uint uSeed; uniform vec3 uPal[8];
int bayer(ivec2 p){ int x = p.x & 7, y = p.y & 7, z = x ^ y, v = 0; for (int i = 0; i < 3; i++) { v |= ((z >> i) & 1) << (5 - 2 * i); v |= ((y >> i) & 1) << (4 - 2 * i); } return v; }
void main(){
  vec2 q = uv;
  // Glitch: a few bands per frame slip sideways.
  if (uGlitch > 0.0) {
    float band = floor((1.0 - uv.y) * uSize.y / (6.0 * uCell));
    uint hb = hash(uint(band) * 2654435761u ^ uSeed * 40503u);
    if (float(hb & 4095u) / 4095.0 < uGlitch * 0.12) q.x = fract(q.x + (float((hb >> 12) & 255u) / 255.0 - 0.5) * 0.12 * uGlitch);
  }
  vec4 c = textureLod(uImg, q, 0.0);
  vec2 p = (uStick == 1 ? texture(uCoord, uv).rg : uv * uSize) / uCell;
  float t;
  if (uPattern == 0) t = (float(bayer(ivec2(floor(p)))) + 0.5) / 64.0;
  else if (uPattern == 1) t = texelFetch(uBlue, ivec2(floor(p)) & 63, 0).r;
  else { vec2 r = mat2(0.7071, -0.7071, 0.7071, 0.7071) * p / 4.0; vec2 f = fract(r) - 0.5; t = clamp(length(f) * 1.41421, 0.0, 1.0); }
  vec3 x = clamp((c.rgb - 0.5) * (1.0 + uContrast) + 0.5, 0.0, 1.0);
  vec3 r;
  if (uPalette == 4) {
    float n = uLevels - 1.0;
    r = floor(x * n + (t - 0.5) * uSpread + 0.5) / n;
  } else {
    // Nearest palette colour after a threshold offset along brightness (ordered dithering with a fixed palette).
    vec3 y = x + (t - 0.5) * uSpread * 0.5; float best = 1e9; r = uPal[0];
    for (int i = 0; i < 8; i++) { if (i >= uN) break; vec3 dd = (y - uPal[i]) * vec3(0.30, 0.59, 0.11) * 3.0 + (y - uPal[i]) * 0.35; float e = dot(dd, dd); if (e < best) { best = e; r = uPal[i]; } }
  }
  o = vec4(mix(c.rgb, clamp(r, 0.0, 1.0), uMix * drive(uDM, uDA, uv)), c.a);
}`,
        // VHS / NTSC: YIQ with tape bandwidths (luma sharp, chroma very soft and late), peaking overshoot, composite cross-colour,
        // edge wave, a rolling tracking band, head-switching at the bottom, snow and dropouts. After composite-video-simulator / ntsc-rs.
        vhs: `uniform sampler2D uImg; uniform vec2 uSize; uniform float uSc, uT, uLumaS, uChromaS, uDelay, uRing, uSnow, uWave, uTrack, uHead, uDrop, uSat, uRainbow, uMix, uDA; uniform uint uSeed; uniform int uDM;
const mat3 TOY = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
const mat3 TORGB = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
float h1(float n){ return fract(sin(n * 12.9898) * 43758.5453); }
float n1(float x){ float i = floor(x), f = fract(x); return mix(h1(i), h1(i + 1.0), f * f * (3.0 - 2.0 * f)) * 2.0 - 1.0; }
float rh(float row, uint salt){ return float(hash(uint(row) * 2654435761u ^ uSeed * 374761393u ^ salt) & 65535u) / 65535.0; }
void main(){
  float row = floor((1.0 - uv.y) * uSize.y), yN = row / uSize.y, rowN = row / uSc;
  float off = uWave * uSc * 2.5 * (0.7 * n1(rowN * 0.045 + uT * 1.9) + 0.3 * n1(rowN * 0.23 - uT * 4.7));
  float bandPos = fract(uT * 0.07 + 0.37) * 1.4 - 0.2;
  float band = uTrack * exp(-sq((yN - bandPos) / 0.03));
  off += band * (rh(row, 11u) - 0.5) * 70.0 * uSc;
  float hs = smoothstep(0.975, 1.0, yN); off += uHead * hs * hs * 46.0 * uSc * (0.8 + 0.4 * rh(row, 23u));
  float x = uv.x * uSize.x + off;
  vec3 acc = vec3(0.0); float wl = 0.0, wc = 0.0, yw = 0.0, ww = 0.0, yf = 0.0, wf = 0.0; vec2 iq = vec2(0.0);
  for (int k = -12; k <= 12; k++) {
    float fk = float(k);
    float xl = x + fk * uLumaS * 0.5, xc = x - uDelay * uSc + fk * uChromaS * 0.5;
    vec3 sl = TOY * textureLod(uImg, vec2(xl / uSize.x, uv.y), 0.0).rgb, sc = TOY * textureLod(uImg, vec2(xc / uSize.x, uv.y), 0.0).rgb;
    float gl = exp(-0.5 * fk * fk / 16.0), gc = gl;
    acc.x += sl.x * gl; wl += gl;
    float gw = exp(-0.5 * fk * fk / 64.0); yw += sl.x * gw; ww += gw;
    float gf = exp(-0.5 * fk * fk / 1.0); yf += sl.x * gf; wf += gf;
    iq += sc.yz * gc; wc += gc;
  }
  float Y = acc.x / wl, Yw = yw / ww, Yf = yf / wf; iq /= wc;
  Y += uRing * 1.6 * (Y - Yw);                                       // peaking: overshoot and ringing at edges
  float phase = x / uSc * 1.5707963 + row * 3.14159265 + float(uSeed & 1u) * 3.14159265;
  vec2 cc = vec2(cos(phase), sin(phase));
  iq += uRainbow * 0.6 * (Yf - Y) * cc;                              // cross-colour: fine luma read as chroma
  Y += uRainbow * 0.25 * length(iq) * cos(phase) * smoothstep(0.02, 0.15, length(iq));   // dot crawl on chroma
  float sn = (float(hash(uint(floor(x / (1.6 * uSc))) * 9277u ^ uint(row) * 7919u ^ uSeed * 104729u) & 4095u) / 4095.0 - 0.5);
  Y += uSnow * 0.28 * sn * (1.0 + 3.0 * band);
  iq += uSnow * 0.08 * vec2(n1(x * 0.05 / uSc + row * 0.7 + uT * 30.0), n1(x * 0.04 / uSc - row * 0.3 + uT * 23.0));
  if (rh(row, 37u) < uDrop * 0.03) {
    float x0 = rh(row, 41u) * uSize.x, len = (15.0 + 160.0 * rh(row, 43u)) * uSc;
    float d = (x - x0) / len; if (d > 0.0 && d < 1.0) Y = mix(Y, 0.95, 0.85 * (1.0 - d));
  }
  iq *= uSat;
  vec3 rgb = TORGB * vec3(Y, iq);
  rgb = rgb * 0.94 + 0.035;                                          // lifted black, as tape sets up at 7.5 IRE
  vec4 c = textureLod(uImg, uv, 0.0);
  o = vec4(mix(c.rgb, clamp(rgb, 0.0, 1.0), uMix * drive(uDM, uDA, uv)), c.a);
}`,
        // CRT: Gaussian beams whose width grows with brightness (as in Lottes' and Royale's models), a phosphor mask,
        // barrel curvature, glow from the glass, phosphor persistence and vignette.
        crt: `uniform sampler2D uImg, uPrev; uniform vec2 uSize; uniform float uLines, uScan, uBeam, uMaskAmt, uCurve, uGlow, uPersist, uVig, uPitch; uniform int uMaskType;
vec2 warpQ(vec2 q){ vec2 c = q * 2.0 - 1.0; c *= 1.0 + uCurve * 0.18 * vec2(c.y * c.y, c.x * c.x); return c * 0.5 + 0.5; }
void main(){
  vec2 q = warpQ(uv);
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) { o = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float ly = q.y * uLines - 0.5, l0 = floor(ly);
  float hl = max(0.0, log2(uSize.y / uLines) - 0.5);
  vec3 acc = vec3(0.0), flat3 = toLin(textureLod(uImg, q, hl).rgb);
  for (int k = -1; k <= 2; k++) {
    float yc = (l0 + float(k) + 0.5) / uLines;
    vec3 c = toLin(textureLod(uImg, vec2(q.x, yc), hl).rgb);
    float d = ly - (l0 + float(k));
    float sg = mix(0.22, 0.22 + 0.32 * uBeam, sqrt(clamp(max(max(c.r, c.g), c.b), 0.0, 1.0)));
    acc += c * exp(-0.5 * d * d / (sg * sg)) * (0.4 / sg);
  }
  vec3 col = mix(flat3, acc, uScan);
  vec2 px = q * uSize;
  vec3 m = vec3(1.0);
  float dim = 1.0 - uMaskAmt * 0.75;
  if (uMaskType == 0) { int ch = int(mod(floor(px.x / uPitch), 3.0)); m = vec3(dim); m[ch] = 1.0; }
  else if (uMaskType == 1) { int ch = int(mod(floor(px.x / uPitch), 3.0)); float triad = floor(px.x / (3.0 * uPitch)); float yy = mod(px.y + mod(triad, 2.0) * 2.0 * uPitch, 4.0 * uPitch); m = vec3(dim); m[ch] = 1.0; if (yy < uPitch * 0.7) m *= dim; }
  else { vec2 cellp = vec2(px.x / (3.0 * uPitch), px.y / (2.0 * uPitch)); float rowi = floor(cellp.y); cellp.x += mod(rowi, 2.0) * 0.5; int ch = int(mod(floor(fract(cellp.x) * 3.0) + rowi, 3.0)); m = vec3(dim); m[ch] = 1.0; }
  col *= m / ((1.0 + 2.0 * dim) / 3.0);
  col += uGlow * (0.45 * toLin(textureLod(uImg, q, hl + 3.0).rgb) + 0.3 * toLin(textureLod(uImg, q, hl + 5.0).rgb));
  vec2 vc = q * 2.0 - 1.0; col *= 1.0 - uVig * 0.55 * dot(vc * vc, vec2(0.5, 0.7));
  vec3 prev = texture(uPrev, uv).rgb;
  col = max(col, prev * uPersist);
  o = vec4(col, 1.0);
}`,
        crtOut: `uniform sampler2D uSrc; void main(){ o = vec4(toSrgb(texture(uSrc, uv).rgb), 1.0); }`,
        resample: `uniform sampler2D uSrc; void main(){ o = vec4(texture(uSrc, uv).rgb, 1.0); }`,
        lens: `uniform sampler2D uCur, uGlow, uGlare; uniform float uGlowI, uGlareI; uniform int uGlowOn, uGlareOn;
void main(){
  vec4 c = texture(uCur, uv); vec3 add = vec3(0.0);
  if (uGlowOn == 1) add += texture(uGlow, uv).rgb * uGlowI;
  if (uGlareOn == 1) add += max(texture(uGlare, uv).rgb, 0.0) * uGlareI;
  o = vec4(c.rgb + add, max(c.a, clamp(lum(add) * 1.5, 0.0, 1.0)));
}`,
        halation: `uniform sampler2D uCur, uHal; uniform float uI, uRange; uniform vec3 uTint;
void main(){
  vec4 c = texture(uCur, uv); vec3 h = texture(uHal, uv).rgb;
  float ground = 1.0 - smoothstep(0.0, uRange, lum(toSrgb(c.rgb)));
  vec3 add = uTint * lum(h) * uI * ground;
  o = vec4(c.rgb + add, max(c.a, clamp(lum(add) * 1.5, 0.0, 1.0)));
}`,
        // Shoulder, then grain as a Boolean model of discs (Newson et al. 2017).
        output: `uniform sampler2D uCur; uniform float uKnee, uExposure, uGrain, uGrainR, uChroma, uSigma, uGrade, uKeepCol, uKeepGreen, uGradeExp, uLutAmt, uLutN; uniform int uGrainOn, uLutWhere; uniform sampler3D uLut; uniform vec3 uLutMin, uLutMax; uniform uint uSeed; uniform vec2 uSize; uniform vec3 uShadow, uLight;
float shoulder(float x){ if (x <= uKnee) return x; float t = (x - uKnee) / (1.0 - uKnee); return uKnee + (1.0 - uKnee) * t / (1.0 + t); }
// Boolean model of silver discs, with each disc's coverage of the pixel's
// footprint taken analytically (soft edge of width sigma) instead of sampled.
float coverage(vec2 y, float u, float r, uint ch){
  float lam = -log(1.0 - clamp(u, 0.0, 0.995)) / (3.14159265 * r * r);
  float cell = r, miss = 1.0;
  vec2 c0 = floor(y / cell);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = c0 + vec2(i, j);
    uint s = hash(uint(int(c.x) + 65536) * 73856093u ^ uint(int(c.y) + 65536) * 19349663u ^ uSeed * 83492791u ^ ch * 2654435761u);
    float L = exp(-lam * cell * cell), p = rnd(s); int n = 0;
    while (p > L && n < 12) { p *= rnd(s); n++; }
    for (int k = 0; k < 12; k++) {
      if (k >= n) break;
      vec2 g = (c + vec2(rnd(s), rnd(s))) * cell;
      float rr = r * (0.7 + 0.6 * rnd(s));
      miss *= smoothstep(rr - uSigma, rr + uSigma, length(y - g));
    }
  }
  return 1.0 - miss;
}
void main(){
  vec4 c = texture(uCur, uv);
  float w = uGrade > 0.0 ? where(uv) : 0.0;
  float g = uExposure * mix(1.0, uGradeExp, w);
  vec3 x = max(c.rgb, 0.0);
  if (g < 1.0) {
    // Darken the displayed (shouldered) values, then re-expand, so the result is exactly the shown picture times g:
    // expanded highlights would otherwise sink unevenly and turn near-white grain into speckle.
    float m0 = max(max(x.r, x.g), x.b);
    if (m0 > uKnee) x *= shoulder(m0) / m0;
    x *= g;
    float m1 = max(max(x.r, x.g), x.b);
    if (m1 > uKnee) { float u = min((m1 - uKnee) / (1.0 - uKnee), 0.98); x *= (uKnee + (1.0 - uKnee) * u / (1.0 - u)) / m1; }
  } else x *= g;
  float m = max(max(x.r, x.g), x.b);
  if (m > uKnee) x *= shoulder(m) / m;
  vec3 d = toSrgb(clamp(x, 0.0, 1.0));
  if (uGrade > 0.0) d = mix(d, torusGrade(d, uKeepCol, uKeepGreen, uShadow, uLight), uGrade * w);
  // A 3D LUT (.cube) on display-referred colour, sampled trilinearly at lattice centres.
  if (uLutAmt > 0.0) {
    vec3 q = clamp((d - uLutMin) / max(uLutMax - uLutMin, vec3(1e-6)), 0.0, 1.0);
    vec3 l = texture(uLut, (q * (uLutN - 1.0) + 0.5) / uLutN).rgb;
    d = mix(d, clamp(l, 0.0, 1.0), uLutAmt * whereOf(uLutWhere, uv));
  }
  if (uGrainOn == 1) {
    vec2 y = uv * uSize;
    vec3 rs = vec3(1.0, 0.86, 1.22) * uGrainR;
    vec3 g = vec3(coverage(y, d.r, rs.r, 0u), coverage(y + 17.3, d.g, rs.g, uChroma > 0.5 ? 1u : 0u), coverage(y + 41.9, d.b, rs.b, uChroma > 0.5 ? 2u : 0u));
    vec3 delta = g - d;
    if (uChroma > 0.5) delta = mix(vec3(dot(delta, vec3(0.2126, 0.7152, 0.0722))), delta, 0.45);
    else delta = vec3(dot(delta, vec3(0.2126, 0.7152, 0.0722)));
    float mid = 0.3 + 0.7 * 4.0 * lum(d) * (1.0 - lum(d));
    d = clamp(d + delta * uGrain * mid, 0.0, 1.0);
  }
  o = vec4(d, c.a);
}`
    };

    // Palettes for Cyberdither (display-referred sRGB, 0–1).
    const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
    const DITHER_PALETTES = {
        torus: ['#0b1024', '#1d2a5c', '#3a8fb0', '#7fe0e6', '#a8e39b', '#d8aa52', '#ece3cc'].flatMap(hex),
        ink: ['#0e1018', '#ece3cc'].flatMap(hex),
        cyber: ['#05040a', '#ff2bd6', '#16f0ff', '#f4f1ff'].flatMap(hex),
        phosphor: ['#020a04', '#0d4d1c', '#2fb34a', '#b8ffb0'].flatMap(hex)
    };
    // Blue-noise ranks by void-and-cluster (Ulichney 1993), toroidal Gaussian energy, sigma 1.9. 64×64, computed once.
    let blueCache = null;
    function blueNoiseRank(N) {
        if (blueCache) return blueCache;
        const n = N * N, sig = 1.9, K = new Float32Array(n);
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const dx = Math.min(x, N - x), dy = Math.min(y, N - y); K[y * N + x] = Math.exp(-(dx * dx + dy * dy) / (2 * sig * sig)); }
        const E = new Float32Array(n), on = new Uint8Array(n), rank = new Int32Array(n);
        const splat = (p, s) => { const px = p % N, py = (p / N) | 0; for (let y = 0; y < N; y++) { const ry = ((y - py + N) % N) * N, row = y * N; for (let x = 0; x < N; x++) E[row + x] += s * K[ry + ((x - px + N) % N)]; } };
        let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
        const ones = Math.round(n * 0.1);
        for (let k = 0; k < ones;) { const p = (rnd() * n) | 0; if (!on[p]) { on[p] = 1; splat(p, 1); k++; } }
        const tightest = () => { let b = -1, v = -Infinity; for (let p = 0; p < n; p++) if (on[p] && E[p] > v) { v = E[p]; b = p; } return b; };
        const voidest = () => { let b = -1, v = Infinity; for (let p = 0; p < n; p++) if (!on[p] && E[p] < v) { v = E[p]; b = p; } return b; };
        // Relax the initial pattern until the tightest cluster and largest void coincide.
        for (let it = 0; it < 4 * n; it++) { const c = tightest(); on[c] = 0; splat(c, -1); const v = voidest(); if (v === c) { on[c] = 1; splat(c, 1); break; } on[v] = 1; splat(v, 1); }
        const proto = on.slice(), Eproto = E.slice();
        for (let r = ones - 1; r >= 0; r--) { const c = tightest(); on[c] = 0; splat(c, -1); rank[c] = r; }
        on.set(proto); E.set(Eproto);
        for (let r = ones; r < n; r++) { const v = voidest(); on[v] = 1; splat(v, 1); rank[v] = r; }
        return (blueCache = rank);
    }
    // ---------- FFT for diffraction glare ----------
    function createFFT(N) {
        const bits = Math.log2(N), rev = new Uint32Array(N), cs = new Float32Array(N / 2), sn = new Float32Array(N / 2);
        for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
        for (let i = 0; i < N / 2; i++) { cs[i] = Math.cos(2 * Math.PI * i / N); sn[i] = -Math.sin(2 * Math.PI * i / N); }
        const tr = new Float32Array(N), ti = new Float32Array(N);
        function fft1(re, im, inv) {
            for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
            for (let size = 2; size <= N; size <<= 1) {
                const half = size >> 1, step = N / size;
                for (let i = 0; i < N; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
                    const wr = cs[k], wi = inv ? -sn[k] : sn[k], a = i + j, b = a + half;
                    const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
                }
            }
        }
        function fft2(re, im, inv) {
            for (let y = 0; y < N; y++) {
                const o = y * N;
                for (let x = 0; x < N; x++) { tr[x] = re[o + x]; ti[x] = im[o + x]; }
                fft1(tr, ti, inv);
                for (let x = 0; x < N; x++) { re[o + x] = tr[x]; im[o + x] = ti[x]; }
            }
            for (let x = 0; x < N; x++) {
                for (let y = 0; y < N; y++) { tr[y] = re[y * N + x]; ti[y] = im[y * N + x]; }
                fft1(tr, ti, inv);
                for (let y = 0; y < N; y++) { re[y * N + x] = tr[y]; im[y * N + x] = ti[y]; }
            }
            if (inv) { const k = 1 / (N * N); for (let i = 0; i < N * N; i++) { re[i] *= k; im[i] *= k; } }
        }
        return { N, fft2 };
    }
    // Organic apertures. Their far-field (|FFT|²) is the glare a bright source makes.
    function aperture(kind, N, seed = 7) {
        let s = seed >>> 0;
        const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
        const A = new Float32Array(N * N), c = N / 2, R = N * 0.16;
        const set = (x, y, v = 1) => { if (x >= 0 && y >= 0 && x < N && y < N) A[(y | 0) * N + (x | 0)] = Math.max(A[(y | 0) * N + (x | 0)], v); };
        const disc = (x0, y0, r, v = 1) => { for (let y = Math.floor(y0 - r); y <= y0 + r; y++) for (let x = Math.floor(x0 - r); x <= x0 + r; x++) { const d = Math.hypot(x + 0.5 - x0, y + 0.5 - y0); if (d < r + 0.5) set(x, y, v * Math.min(1, r + 0.5 - d)); } };
        if (kind === 'diatom') {
            // A frustule: hexagonal pores in a round valve, slightly irregular.
            const p = 9.5;
            for (let j = -30; j <= 30; j++) for (let i = -30; i <= 30; i++) {
                const x = c + (i + (j & 1) * 0.5) * p + (rand() - 0.5) * 0.9, y = c + j * p * 0.866 + (rand() - 0.5) * 0.9;
                if (Math.hypot(x - c, y - c) < R - 3) disc(x, y, 2.4 + rand() * 0.8);
            }
            for (let a = 0; a < 720; a++) { const t = a / 720 * 2 * Math.PI; disc(c + Math.cos(t) * (R + 2), c + Math.sin(t) * (R + 2), 1.1); }
        } else if (kind === 'iris') {
            const n = 7, rot = rand();
            for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
                const dx = x + 0.5 - c, dy = y + 0.5 - c, t = Math.atan2(dy, dx) + rot, seg = 2 * Math.PI / n;
                const local = ((t % seg) + seg) % seg - seg / 2;
                const edge = R * Math.pow(Math.cos(seg / 2) / Math.cos(local), 0.55) * (1 + 0.025 * Math.sin(5 * t + rot * 9));
                const d = edge - Math.hypot(dx, dy);
                if (d > -0.5) A[y * N + x] = Math.min(1, d + 0.5);
            }
        } else if (kind === 'mycelium') {
            // Hyphae branching out from the centre.
            const tips = [];
            for (let i = 0; i < 6; i++) tips.push({ x: c, y: c, a: i / 6 * 2 * Math.PI + rand() * 0.4, w: 1.6 });
            for (let step = 0; step < 2600 && tips.length; step++) {
                const t = tips[step % tips.length];
                t.a += (rand() - 0.5) * 0.35; t.x += Math.cos(t.a) * 1.2; t.y += Math.sin(t.a) * 1.2;
                disc(t.x, t.y, t.w);
                if (Math.hypot(t.x - c, t.y - c) > R * 1.1) { tips.splice(tips.indexOf(t), 1); continue; }
                if (rand() < 0.012 && tips.length < 60) tips.push({ x: t.x, y: t.y, a: t.a + (rand() < 0.5 ? 0.7 : -0.7), w: Math.max(0.8, t.w * 0.85) });
            }
        } else {
            // 'radiolarian': pores on concentric shells, a slight spiral between shells.
            for (let i = 1; i <= 8; i++) {
                const rr = i * R / 8.6, count = Math.max(6, Math.round(2 * Math.PI * rr / 9.5));
                for (let j = 0; j < count; j++) { const t = j / count * 2 * Math.PI + i * 0.31 + (rand() - 0.5) * 0.04; disc(c + Math.cos(t) * rr, c + Math.sin(t) * rr, 2.3 + rand() * 0.6); }
            }
            disc(c, c, 3);
            for (let a = 0; a < 720; a++) { const t = a / 720 * 2 * Math.PI; disc(c + Math.cos(t) * (R + 2), c + Math.sin(t) * (R + 2), 1.1); }
        }
        return { A, D: 2 * R };
    }
    function psfOf(kind, fft) {
        const N = fft.N, { A, D } = aperture(kind, N), re = Float32Array.from(A), im = new Float32Array(N * N);
        fft.fft2(re, im, false);
        const P = new Float32Array(N * N), h = N / 2, r0 = 1.3 * N / D;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
            const sx = (x + h) % N, sy = (y + h) % N, i = sx + sy * N;
            const r = Math.hypot(x - h, y - h);
            P[y * N + x] = (re[i] * re[i] + im[i] * im[i]) * (1 - Math.exp(-((r / r0) ** 2)));
        }
        return { P, N, extent: Math.min(h - 2, 140) };
    }
    function bilinear(P, N, x, y) {
        if (x < 0 || y < 0 || x > N - 1.001 || y > N - 1.001) return 0;
        const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * N + x0;
        return (P[i] * (1 - fx) + P[i + 1] * fx) * (1 - fy) + (P[i + N] * (1 - fx) + P[i + N + 1] * fx) * fy;
    }

    function create(W, H, { historyBudget = 420e6 } = {}) {
        const canvas = document.createElement('canvas');
        canvas.width = W; canvas.height = H;
        const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
        if (!gl) throw Error('This browser cannot run WebGL2. Use a current Chrome, Edge or Safari.');
        if (!gl.getExtension('EXT_color_buffer_float')) throw Error('This GPU cannot render to float textures.');
        gl.getExtension('OES_texture_float_linear');
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const programs = {};
        function compile(type, src) {
            const sh = gl.createShader(type);
            gl.shaderSource(sh, src); gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error('Shader: ' + gl.getShaderInfoLog(sh));
            return sh;
        }
        for (const [name, body] of Object.entries(SHADERS)) {
            const pr = gl.createProgram();
            gl.attachShader(pr, compile(gl.VERTEX_SHADER, VERT));
            gl.attachShader(pr, compile(gl.FRAGMENT_SHADER, HEAD + body));
            gl.bindAttribLocation(pr, 0, 'p');
            gl.linkProgram(pr);
            if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw Error('Link ' + name + ': ' + gl.getProgramInfoLog(pr));
            programs[name] = { pr, loc: {} };
        }
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        function tex(w, h, { format = 'half', mips = false } = {}) {
            const t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, t);
            const [inf, f, ty] = format === 'half' ? [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT] : format === 'float' ? [gl.RGBA32F, gl.RGBA, gl.FLOAT] : format === 'rg' ? [gl.RG32F, gl.RG, gl.FLOAT] : [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE];
            const levels = mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
            gl.texStorage2D(gl.TEXTURE_2D, levels, inf, w, h);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            const fb = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
            return { t, fb, w, h, f, ty, mips };
        }
        const src = tex(W, H, { format: 'rgba8', mips: true });
        const work = tex(W, H, { mips: true }), A = tex(W, H), B = tex(W, H), drv = tex(W, H, { format: 'rgba8', mips: true });
        let echoA = null, echoB = null;
        const pyr = [], up = [];
        for (let k = 0, w = W, h = H; k < 7; k++) { w = Math.max(1, Math.ceil(w / 2)); h = Math.max(1, Math.ceil(h / 2)); pyr.push(tex(w, h)); up.push(tex(w, h)); }
        // History ring for time displacement, as 8-bit frames.
        const histN = Math.max(2, Math.min(48, Math.floor(historyBudget / (W * H * 4))));
        let hist = null, histHead = -1, histCount = 0;
        function ensureHistory() {
            if (hist) return;
            hist = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D_ARRAY, hist);
            gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, W, H, histN);
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        const histFb = gl.createFramebuffer();
        const blank = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, blank);
        gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 1, 1, 1);
        let flowTex = null, flowW = 0, flowH = 0;
        let maskTex = null, maskW = 0, maskH = 0, depthTex = null, depthW = 0, depthH = 0, depthRange = [0, 1];
        function plainTex(internal, w, h) {
            const t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.texStorage2D(gl.TEXTURE_2D, 1, internal, w, h);
            for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
            return t;
        }
        // Rows arrive top-down; textures here are bottom-up.
        function flipRows(src, w, h, comps, Type) { const out = new Type(src.length), row = w * comps; for (let y = 0; y < h; y++) out.set(src.subarray(y * row, (y + 1) * row), (h - 1 - y) * row); return out; }
        const blankMask = plainTex(gl.RGBA8, 1, 1);
        // 3D LUT texture, uploaded when the LUT changes. RGB16F is filterable in WebGL2, so the GPU interpolates.
        const make3D = (n, data) => {
            const t = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_3D, t);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
            gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, n, n, n, 0, gl.RGB, gl.FLOAT, data);
            for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
            gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
            return t;
        };
        const blank3D = make3D(2, new Float32Array([0,0,0, 1,0,0, 0,1,0, 1,1,0, 0,0,1, 1,0,1, 0,1,1, 1,1,1]));
        let lutTex = null, lutKey = '';
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
        let glare = null;

        let soundNow = new Float32Array(4);
        function use(name, uniforms) {
            const p = programs[name];
            gl.useProgram(p.pr);
            let unit = 0;
            for (const [k, v] of Object.entries(uniforms)) {
                let loc = p.loc[k];
                if (loc === undefined) loc = p.loc[k] = gl.getUniformLocation(p.pr, k);
                if (loc === null) continue;
                if (v && v.sampler) {
                    gl.activeTexture(gl.TEXTURE0 + unit);
                    gl.bindTexture(v.three ? gl.TEXTURE_3D : v.array ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, v.sampler);
                    gl.uniform1i(loc, unit++);
                } else if (v && v.i !== undefined) gl.uniform1i(loc, v.i);
                else if (v && v.u !== undefined) gl.uniform1ui(loc, v.u);
                else if (v && v.v3) gl.uniform3fv(loc, v.v3);
                else if (v && v.v2) gl.uniform2fv(loc, v.v2);
                else if (Array.isArray(v)) (v.length === 2 ? gl.uniform2fv : v.length === 3 ? gl.uniform3fv : gl.uniform4fv).call(gl, loc, v);
                else gl.uniform1f(loc, v);
            }
            // The frame's sound drives reach every program that reads them.
            let sl = p.loc.uSound;
            if (sl === undefined) sl = p.loc.uSound = gl.getUniformLocation(p.pr, 'uSound');
            if (sl) gl.uniform4fv(sl, soundNow);
        }
        function draw(target) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
            gl.viewport(0, 0, target ? target.w : W, target ? target.h : H);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        const S = t => ({ sampler: t.t }), I = i => ({ i });
        let cocTex = null, apertureKey = '', apertureP = null, ovTex = null;
        // Meltdown (datamosh) state: its own picture, the previous source frame, frames since the last keyframe.
        let moshA = null, moshB = null, moshPrev = null, moshAge = 0, moshPending = false, moshLive = false;
        // Display-referred stage: ping-pong textures, dither coordinates, CRT persistence, glyph atlas, blue noise.
        let dispA = null, dispB = null, coordA = null, coordB = null, coordFresh = true, crtA = null, crtB = null, crtLin = null, atlasTex = null, blueTex = null;
        const clearT = t => { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); };
        function glyphAtlas() {
            if (atlasTex) return atlasTex;
            const c = document.createElement('canvas'); c.width = 640; c.height = 96;
            const g = c.getContext('2d'); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
            g.font = '600 84px "Fira Sans", "Segoe UI", system-ui, sans-serif';
            for (let d = 0; d < 10; d++) g.fillText(String(d), 32 + 64 * d, 50);
            atlasTex = plainTex(gl.RGBA8, 640, 96);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.bindTexture(gl.TEXTURE_2D, atlasTex);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 640, 96, gl.RGBA, gl.UNSIGNED_BYTE, c);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            return atlasTex;
        }
        function blueNoise() {
            if (blueTex) return blueTex;
            const v = blueNoiseRank(64);
            const data = new Uint8Array(64 * 64 * 4);
            for (let i = 0; i < 64 * 64; i++) data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = Math.round(255 * (v[i] + 0.5) / 4096), data[4 * i + 3] = 255;
            blueTex = plainTex(gl.RGBA8, 64, 64);
            gl.bindTexture(gl.TEXTURE_2D, blueTex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, data);
            return blueTex;
        }
        // Aperture sample points inside the unit disc, drawn from the same organic shapes as the glare.
        function aperturePoints(kind) {
            if (apertureKey === kind) return apertureP;
            if (kind === 'iris') {
                // A straight-edged heptagon, filled evenly.
                const pts = [], n = 7, inR = Math.cos(Math.PI / n);
                for (let i = 0; pts.length < 127 && i < 4000; i++) {
                    const a = i * 2.39996323, r = Math.sqrt((i + 0.5) / 140), x = r * Math.cos(a), y = r * Math.sin(a);
                    const t = Math.atan2(y, x) + Math.PI / 2, seg = 2 * Math.PI / n, local = ((t % seg) + seg) % seg - seg / 2;
                    if (Math.hypot(x, y) <= inR / Math.cos(local)) pts.push([x, y]);
                }
                apertureKey = kind; apertureP = new Float32Array(pts.flat()); return apertureP;
            }
            const N = 256, { A, D } = aperture(kind, N, 11), c = N / 2, R = D / 2, pts = [];
            let seed = 9; const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
            for (let tries = 0; pts.length < 127 && tries < 300000; tries++) {
                const x = (rand() * 2 - 1), y = (rand() * 2 - 1);
                if (x * x + y * y > 1.08) continue;
                const px = Math.round(c + x * R), py = Math.round(c + y * R);
                if (A[py * N + px] > 0.5 && pts.every(([a, b]) => (a - x) ** 2 + (b - y) ** 2 > 0.007)) pts.push([x, y]);
            }
            while (pts.length < 127) pts.push(pts[pts.length % Math.max(1, pts.length)] || [0, 0]);
            apertureKey = kind; apertureP = new Float32Array(pts.flat());
            return apertureP;
        }
        const DRIVES = { none: 0, light: 1, shadow: 2, edges: 3, motion: 4, still: 5, vertical: 6, radial: 7, near: 8, far: 9, sound: 10, bass: 11, treble: 12, beat: 13 };
        const WHERE = { all: 0, inA: 1, inB: 2, inC: 3, inD: 4, outA: 5, outB: 6, outC: 7, outD: 8 };
        const wh = d => I(WHERE[d?.where] || 0);
        const dm = d => I(DRIVES[d?.drive] || 0);
        const aspect = W / H;

        let maskNow = null;
        function pyramid(source, { thr, knee, tint = [1, 1, 1], drive, levels = 7, weights }) {
            use('prefilter', { uSrc: S(source), uTexel: [1 / source.w, 1 / source.h], uThr: thr, uKnee: knee, uTint: tint, uDrive: S(drv), uAspect: aspect, uDM: dm(drive), uWhere: wh(drive), uMask: maskNow, uDA: drive?.amount ?? 1 });
            draw(pyr[0]);
            for (let k = 1; k < levels; k++) { use('down', { uSrc: S(pyr[k - 1]), uTexel: [1 / pyr[k - 1].w, 1 / pyr[k - 1].h] }); draw(pyr[k]); }
            if (!weights) return null;
            for (let k = levels - 1; k >= 0; k--) {
                const small = k + 1 < levels ? up[k + 1] : null;
                use('up', { uLevel: S(pyr[k]), uSmall: small ? S(small) : S(pyr[k]), uHasSmall: I(small ? 1 : 0), uTexel: small ? [1 / small.w, 1 / small.h] : [0, 0], uW: weights[k] });
                draw(up[k]);
            }
            return up[0];
        }
        // Per-octave weights: equal energy per octave is a 1/r² falloff.
        function glowWeights(spread, spectral, levels = 7) {
            const r = 0.55 + 0.7 * spread, ch = [1 + 0.35 * spectral, 1, 1 - 0.3 * spectral], w = [];
            for (let k = 0; k < levels; k++) w.push(ch.map(c => Math.pow(r * c, k)));
            for (let c = 0; c < 3; c++) { const sum = w.reduce((a, x) => a + x[c], 0); for (const x of w) x[c] /= sum; }
            return w;
        }
        function halWeights(size, levels = 7) {
            const centre = 0.8 + size * 3, w = [];
            for (let k = 0; k < levels; k++) { const v = Math.exp(-((k - centre) ** 2) / 1.6); w.push([v, v, v]); }
            const sum = w.reduce((a, x) => a + x[0], 0); for (const x of w) x[0] = x[1] = x[2] = x[0] / sum;
            return w;
        }
        // Spectral weights for 8 wavelengths, 400–700 nm, normalised per channel.
        const specW = (() => {
            const g = (l, m, s) => Math.exp(-0.5 * ((l - m) / s) ** 2), w = [];
            for (let k = 0; k < 8; k++) { const l = 400 + 300 * (k + 0.5) / 8; w.push([g(l, 610, 45) + 0.15 * g(l, 445, 25), g(l, 545, 42), g(l, 450, 30)]); }
            for (let c = 0; c < 3; c++) { const s = w.reduce((a, x) => a + x[c], 0); for (const x of w) x[c] /= s; }
            return new Float32Array(w.flat());
        })();

        // ---------- diffraction glare ----------
        const fft = createFFT(512), psfs = {};
        function glareKernel(g) {
            const N = 512, size = Math.min(0.95, Math.max(0.05, g.size));
            const m = Math.max(128, Math.floor(N / (1 + 2 * Math.min(size, 0.65))));
            const rho = Math.min(Math.floor(N * 0.42), Math.floor(size * m));
            const life = Math.max(0, Math.min(1, g.life ?? 0.85));
            const tPhase = life > 0.01 ? Math.round((g.t || 0) * 24) / 24 : 0;
            const key = [g.aperture, rho, Math.round(g.angle * 2) / 2, Math.round((g.colour ?? 0.75) * 50), Math.round(life * 50), tPhase].join('|');
            if (glare?.key === key) return glare;
            const psf = psfs[g.aperture] || (psfs[g.aperture] = psfOf(g.aperture, fft));
            // Nine wavelengths, 420–680 nm: each scales the far field by λ, weighted into R, G, B.
            const gw = (l, m, sd) => Math.exp(-0.5 * ((l - m) / sd) ** 2), waves = [];
            for (let k = 0; k < 9; k++) { const l = 420 + 260 * k / 8; waves.push({ s: l / 540, w: [gw(l, 610, 45) + 0.15 * gw(l, 445, 25), gw(l, 545, 42), gw(l, 450, 30)] }); }
            const th = g.angle * Math.PI / 180, ct = Math.cos(th), st = Math.sin(th), K = [];
            const tentCount = g.aperture === 'radiolarian' ? 8 : g.aperture === 'diatom' ? 6 : 7;
            const chanDisp = [1.095, 1.0, 0.905];
            const tau = Math.PI * 2;
            const tAnim = tPhase * 1.65 + 1.15; // non-zero phase so stills show graceful organic curvature
            for (let c = 0; c < 3; c++) {
                const re = new Float32Array(N * N), im = new Float32Array(N * N);
                const disp = chanDisp[c];
                let sum = 0;
                for (let dy = -rho; dy <= rho; dy++) for (let dx = -rho; dx <= rho; dx++) {
                    const r = Math.hypot(dx, dy);
                    if (r > rho) continue;
                    const rx = dx * ct - dy * st, ry = dx * st + dy * ct;
                    let v = 0;
                    for (const wv of waves) { if (wv.w[c] < 0.01) continue; const k = psf.extent / rho / wv.s; v += wv.w[c] * bilinear(psf.P, psf.N, psf.N / 2 + rx * k, psf.N / 2 + ry * k) / (wv.s * wv.s); }
                    v *= 1 - (r / rho) ** 4;
                    re[((dy + N) % N) * N + ((dx + N) % N)] = v; sum += v;
                }
                if (sum > 0) for (let i = 0; i < re.length; i++) re[i] /= sum;
                // Living undulating octopus-tentacle light filaments (matches Torus FX Premiere plugin)
                if (life > 0.01) {
                    const tentBuf = new Float32Array(N * N);
                    let tSum = 0;
                    const maxR = rho * 0.96;
                    const steps = Math.max(48, Math.round(maxR * 1.8));
                    for (let a = 0; a < tentCount; a++) {
                        const baseA = (a / tentCount) * tau + th + 0.22 * Math.sin(a * 2.1 + tAnim * 0.45);
                        const armPhase = a * 1.37;
                        const curlSign = (a % 2 === 0 ? 1 : -1);
                        for (let s = 1; s <= steps; s++) {
                            const u = s / steps; // 0..1 along tentacle
                            const rad = u * maxR * disp;
                            if (rad > rho) continue;
                            // Multi-harmonic traveling octopus wave: stiffer near root, curling whip at tip
                            const env = u * u * (0.45 + 0.55 * life);
                            const wave = (0.38 * Math.sin(u * 5.2 - tAnim * 1.4 + armPhase)
                                + 0.22 * Math.sin(u * 9.8 - tAnim * 2.3 + armPhase * 1.7)
                                + 0.18 * curlSign * u) * env;
                            const ang = baseA + wave;
                            const px = Math.cos(ang) * rad, py = Math.sin(ang) * rad;
                            const width = Math.max(0.85, (2.6 - 1.75 * u) * (0.7 + 0.5 * life));
                            const bright = Math.pow(1 - u * 0.88, 1.35) * (0.75 + 0.25 * Math.sin(u * 12.0 - tAnim * 3.0 + armPhase));
                            const radPx = Math.ceil(width * 2.2);
                            const ix0 = Math.round(px), iy0 = Math.round(py);
                            for (let oy = -radPx; oy <= radPx; oy++) for (let ox = -radPx; ox <= radPx; ox++) {
                                const d2 = (ix0 + ox - px) ** 2 + (iy0 + oy - py) ** 2;
                                const gVal = bright * Math.exp(-d2 / (2 * width * width));
                                if (gVal > 1e-4) {
                                    const idx = ((iy0 + oy + N) % N) * N + ((ix0 + ox + N) % N);
                                    tentBuf[idx] += gVal; tSum += gVal;
                                }
                            }
                            // Secondary tendril fork on mycelium/diatom
                            if ((g.aperture === 'mycelium' || g.aperture === 'diatom') && u > 0.35 && u < 0.88 && (s % 2 === 0)) {
                                const fu = (u - 0.35) / 0.53;
                                const fAng = ang + curlSign * (0.35 + 0.45 * fu + 0.2 * Math.sin(fu * 6.0 - tAnim * 1.8 + armPhase));
                                const fRad = rad + fu * maxR * 0.22 * disp;
                                if (fRad <= rho) {
                                    const fx = Math.cos(fAng) * fRad, fy = Math.sin(fAng) * fRad;
                                    const fVal = bright * 0.45 * (1 - fu);
                                    const idx = ((Math.round(fy) + N) % N) * N + ((Math.round(fx) + N) % N);
                                    tentBuf[idx] += fVal; tSum += fVal;
                                }
                            }
                        }
                    }
                    if (tSum > 0) {
                        const mixT = 0.58 * life;
                        const boostT = 1.0 + 0.9 * life;
                        for (let i = 0; i < re.length; i++) re[i] = re[i] * (1 - mixT * 0.35) + (tentBuf[i] / tSum) * mixT * boostT;
                    }
                }
                K.push([re, im]);
            }
            // Colour: blend each channel's kernel toward their mean (0 = white, 1 = full spectra, >1 = hyper-spectral).
            const col = Math.max(0, Math.min(2, g.colour ?? 0.75));
            if (col !== 1) { const n2 = N * N; for (let i = 0; i < n2; i++) { const mn = (K[0][0][i] + K[1][0][i] + K[2][0][i]) / 3; for (let c = 0; c < 3; c++) K[c][0][i] = Math.max(0, mn + (K[c][0][i] - mn) * col); } }
            for (const [re, im] of K) fft.fft2(re, im, false);
            const mw = W >= H ? m : Math.max(8, Math.round(m * W / H)), mh = H > W ? m : Math.max(8, Math.round(m * H / W));
            if (glare) { gl.deleteTexture(glare.map.t); gl.deleteFramebuffer(glare.map.fb); gl.deleteTexture(glare.out); }
            const map = tex(mw, mh, { format: 'float' });
            const out = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, out);
            gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, mw, mh);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            glare = { key, K, map, out, mw, mh, read: new Float32Array(mw * mh * 4), up: new Float32Array(mw * mh * 4), re: new Float32Array(N * N), im: new Float32Array(N * N) };
            return glare;
        }
        function renderGlare(source, g) {
            const G = glareKernel(g), N = 512;
            pyramid(source, { thr: g.threshold, knee: 0.2 * g.threshold, drive: g, levels: 7 });
            // Pick the smallest level still at least as large as the map.
            let lvl = 0;
            while (lvl + 1 < pyr.length && pyr[lvl + 1].w >= G.mw && pyr[lvl + 1].h >= G.mh) lvl++;
            use('resample', { uSrc: S(pyr[lvl]) });
            draw(G.map);
            gl.bindFramebuffer(gl.FRAMEBUFFER, G.map.fb);
            gl.readPixels(0, 0, G.mw, G.mh, gl.RGBA, gl.FLOAT, G.read);
            const { re, im } = G;
            G.up.fill(0);
            // Sources: the brightest lights only. Each kept source is gathered into one point carrying its
            // surrounding energy, so it throws one clean diffraction pattern instead of a copy of its shape.
            const mw = G.mw, mh = G.mh, n = mw * mh, Lm = new Float32Array(n);
            for (let i = 0; i < n; i++) Lm[i] = 0.2126 * G.read[4 * i] + 0.7152 * G.read[4 * i + 1] + 0.0722 * G.read[4 * i + 2];
            const peaks = [], R = 5;
            for (let y = 1; y < mh - 1; y++) for (let x = 1; x < mw - 1; x++) {
                const i = y * mw + x, v = Lm[i];
                if (v <= 0 || v < Lm[i - 1] || v < Lm[i + 1] || v < Lm[i - mw] || v < Lm[i + mw] || v < Lm[i - mw - 1] || v < Lm[i - mw + 1] || v < Lm[i + mw - 1] || v < Lm[i + mw + 1]) continue;
                let e = 0;
                for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < mw && yy < mh && dx * dx + dy * dy <= R * R) e += Lm[yy * mw + xx]; }
                peaks.push({ x, y, e });
            }
            peaks.sort((p1, p2) => p2.e - p1.e);
            const kept = [], K = Math.max(1, Math.round(g.sources ?? 6));
            for (const p of peaks) { if (kept.length >= K * 2) break; if (kept.every(q => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 > 64)) kept.push(p); }
            const eK = kept[Math.min(kept.length, K) - 1]?.e || 0, src = new Float32Array(4 * n);
            for (const [rank, p] of kept.entries()) {
                // Soft edge on the ranking, so a light near the cut fades rather than pops.
                const w = rank < K ? 1 : Math.max(0, Math.min(1, (p.e - 0.5 * eK) / (0.5 * eK + 1e-6)));
                if (w <= 0) continue;
                for (let c = 0; c < 3; c++) {
                    let e = 0;
                    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const xx = p.x + dx, yy = p.y + dy; if (xx >= 0 && yy >= 0 && xx < mw && yy < mh && dx * dx + dy * dy <= R * R) e += G.read[4 * (yy * mw + xx) + c]; }
                    src[4 * (p.y * mw + p.x) + c] += e * w;
                }
            }
            G.read.set(src);
            for (let c = 0; c < 3; c++) {
                re.fill(0); im.fill(0);
                // Pre-scale by the area ratio so energy survives the downsample.
                for (let y = 0; y < G.mh; y++) for (let x = 0; x < G.mw; x++) re[y * N + x] = G.read[4 * (y * G.mw + x) + c];
                fft.fft2(re, im, false);
                const [kr, ki] = G.K[c];
                for (let i = 0; i < N * N; i++) { const a = re[i], b = im[i]; re[i] = a * kr[i] - b * ki[i]; im[i] = a * ki[i] + b * kr[i]; }
                fft.fft2(re, im, true);
                for (let y = 0; y < G.mh; y++) for (let x = 0; x < G.mw; x++) G.up[4 * (y * G.mw + x) + c] = re[y * N + x];
            }
            gl.bindTexture(gl.TEXTURE_2D, G.out);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, G.mw, G.mh, gl.RGBA, gl.FLOAT, G.up);
            return G.out;
        }

        // ---------- one frame ----------
        // image: canvas/ImageData/ImageBitmap at W×H. flow: {u,v,fw,fh} backward flow (current → previous) or null.
        // passes: { depth: {data: Float32Array, w, h, range: [near, far]}, mask: {data: Uint8Array RGBA, w, h} } from Blender, optional.
        function frame(image, flow, fx, { t = 0, frameIndex = 0, passes = null, overlay = null, sound = null } = {}) {
            soundNow = sound ? Float32Array.from(sound) : new Float32Array(4);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            let hasDepth = 0;
            if (passes?.depth) {
                const dp = passes.depth;
                if (!depthTex || depthW !== dp.w || depthH !== dp.h) { if (depthTex) gl.deleteTexture(depthTex); depthTex = plainTex(gl.R32F, dp.w, dp.h); depthW = dp.w; depthH = dp.h; }
                gl.bindTexture(gl.TEXTURE_2D, depthTex);
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, dp.w, dp.h, gl.RED, gl.FLOAT, flipRows(dp.data, dp.w, dp.h, 1, Float32Array));
                depthRange = dp.range; hasDepth = 1;
            }
            if (passes?.mask) {
                const mk = passes.mask;
                if (!maskTex || maskW !== mk.w || maskH !== mk.h) { if (maskTex) gl.deleteTexture(maskTex); maskTex = plainTex(gl.RGBA8, mk.w, mk.h); maskW = mk.w; maskH = mk.h; }
                gl.bindTexture(gl.TEXTURE_2D, maskTex);
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, mk.w, mk.h, gl.RGBA, gl.UNSIGNED_BYTE, flipRows(mk.data, mk.w, mk.h, 4, Uint8Array));
            }
            const maskS = { sampler: passes?.mask ? maskTex : blankMask };
            maskNow = maskS;
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
            gl.bindTexture(gl.TEXTURE_2D, src.t);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, image);
            gl.generateMipmap(gl.TEXTURE_2D);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            let hasFlow = 0;
            if (flow) {
                if (!flowTex || flowW !== flow.fw || flowH !== flow.fh) {
                    if (flowTex) gl.deleteTexture(flowTex);
                    flowTex = gl.createTexture(); flowW = flow.fw; flowH = flow.fh;
                    gl.bindTexture(gl.TEXTURE_2D, flowTex);
                    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG32F, flowW, flowH);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                }
                // Rows bottom-up and y pointing up, to match texture space.
                const rg = new Float32Array(2 * flowW * flowH);
                for (let y = 0; y < flowH; y++) {
                    const sy = flowH - 1 - y;
                    for (let x = 0; x < flowW; x++) { const s = sy * flowW + x, d = 2 * (y * flowW + x); rg[d] = flow.u[s]; rg[d + 1] = -flow.v[s]; }
                }
                gl.bindTexture(gl.TEXTURE_2D, flowTex);
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, flowW, flowH, gl.RG, gl.FLOAT, rg);
                hasFlow = 1;
            }
            const flowS = flowTex ? { sampler: flowTex } : S(src);
            use('drive', { uSrc: S(src), uFlow: flowS, uFlowSize: [flowW || 1, flowH || 1], uTexel: [1 / W, 1 / H], uHasFlow: I(hasFlow),
                uDepth: { sampler: depthTex || blankMask }, uHasDepth: I(hasDepth), uDepthRange: depthRange });
            draw(drv);
            gl.bindTexture(gl.TEXTURE_2D, drv.t); gl.generateMipmap(gl.TEXTURE_2D);
            // Time: write this frame into the ring, then read back from the past.
            const tm = fx.time, em = fx.emanate;
            // A grade limited to some objects applies to the plate; a whole-frame grade stays at the output, over everything.
            const plateGrade = fx.grade?.on && fx.grade.where && fx.grade.where !== 'all' ? fx.grade : null;
            if (tm?.on || em?.on) {
                ensureHistory();
                histHead = (histHead + 1) % histN; histCount = Math.min(histN, histCount + 1);
                gl.bindFramebuffer(gl.FRAMEBUFFER, histFb);
                gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, hist, 0, histHead);
                use('copy', { uSrc: S(src) });
                gl.viewport(0, 0, W, H); gl.drawArrays(gl.TRIANGLES, 0, 3);
            }
            use('time', { uSrc: S(src), uHist: { sampler: hist || blank, array: true }, uOn: I(tm?.on && hist ? 1 : 0), uHead: I(Math.max(0, histHead)), uN: I(histN),
                uMax: Math.min(histN - 1, tm?.depth ?? 0), uAvail: Math.max(0, histCount - 1), uDrive: S(drv), uAspect: aspect, uDM: dm(tm), uWhere: wh(tm), uMask: maskS, uDA: tm?.driveAmount ?? 1, uDS: tm?.strength ?? 1, uDriveLod: 4.5, uRCset: I(tm?.centre ? 1 : 0), uRC: tm?.centre || [0.5, 0.5], uKnee: fx.finish?.knee ?? 0.8,
                uPG: plateGrade ? plateGrade.amount : 0, uPWhere: wh(plateGrade), uPKeepCol: plateGrade?.keepColour ?? 0, uPKeepGreen: plateGrade?.keepGreen ?? 0,
                uPExp: Math.pow(2, plateGrade?.exposure ?? 0), uPShadow: plateGrade?.shadow || [0.06, 0.09, 0.17], uPLight: plateGrade?.light || [0.93, 0.89, 0.8] });
            draw(work);
            gl.bindTexture(gl.TEXTURE_2D, work.t); gl.generateMipmap(gl.TEXTURE_2D);
            let cur = work, other = A;
            const swap = () => { const n = cur === A ? B : A; return n; };
            // Echoes carried by the motion field.
            const ec = fx.echo;
            if (ec?.on) {
                if (!echoA) { echoA = tex(W, H); echoB = tex(W, H); for (const e of [echoA, echoB]) { gl.bindFramebuffer(gl.FRAMEBUFFER, e.fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); } }
                // Tails cool (positive drift) or warm (negative) as they age: channels decay at different rates.
                const base = Math.pow(0.04, 1 / Math.max(1, ec.length)), sh = Math.max(-0.85, Math.min(0.85, ec.hue / 4));
                const decay = [Math.pow(base, 1 + sh), Math.pow(base, 1 + 0.15 * Math.abs(sh)), Math.pow(base, 1 - sh)];
                use('echoUpdate', { uPrev: S(echoA), uCur: S(cur), uFlow: flowS, uFlowSize: [flowW || 1, flowH || 1], uTexel: [1 / W, 1 / H], uHasFlow: I(hasFlow),
                    uCarry: ec.carry, uDecay: decay, uSwirl: ec.swirl, uHue: ec.hue * 0.25 * Math.PI / 180, uDiffuse: ec.diffuse, uThr: ec.threshold, uEmit: 1, uT: t,
                    uDrive: S(drv), uAspect: aspect, uDM: dm(ec), uWhere: wh(ec), uMask: maskS, uDA: ec.amount ?? 1 });
                draw(echoB);
                [echoA, echoB] = [echoB, echoA];
                other = swap();
                use('echoMix', { uCur: S(cur), uAcc: S(echoA), uThr: ec.threshold, uEmit: 1, uMix: ec.mix, uDrive: S(drv), uAspect: aspect, uDM: dm(ec), uWhere: wh(ec), uMask: maskS, uDA: ec.amount ?? 1 });
                draw(other); cur = other;
            }
            if (em?.on && hist && histCount > 1) {
                other = cur === A ? B : A;
                use('emanate', { uCur: S(cur), uHist: { sampler: hist, array: true }, uHead: I(histHead), uN: I(histN), uAvail: histCount - 1, uShells: I(em.shells), uStep: em.step,
                    uGrow: em.grow, uThr: em.threshold, uRadius: em.radius, uInner: em.inner, uTexel: [1 / W, 1 / H], uStyle: I(em.style === 'contours' ? 1 : 0), uSoft: em.soft ?? 0.012, uHue: em.hue, uMix: em.mix, uDecay: em.decay, uCentre: em.centre, uAspect: aspect, uDrive: S(drv), uDM: dm(em), uWhere: wh(em), uMask: maskS, uDA: em.amount ?? 1 });
                draw(other); cur = other;
            }
            // Meltdown: the picture stops refreshing and is pushed by the motion of what follows.
            const md = fx.meltdown;
            if (md?.on) {
                if (!moshA) { moshA = tex(W, H); moshB = tex(W, H); moshPrev = tex(W, H); moshLive = false; }
                const cut = moshPending; moshPending = false;
                let st;
                if (!moshLive) { st = 1; moshAge = 0; moshLive = true; }
                else if (cut) { st = 2; moshAge = 1; }
                else if (md.trigger === 'cuts') { if (moshAge > 0 && moshAge < md.hold) { st = 0; moshAge++; } else { st = 1; moshAge = 0; } }
                else if (moshAge >= md.hold) { st = 1; moshAge = 0; }
                else { st = 0; moshAge++; }
                const gain = md.smear * (1 + md.feedback * Math.min(moshAge, 96) / 12);
                use('moshUpdate', { uCur: S(cur), uPrevM: S(moshA), uPrevSrc: S(moshPrev), uFlow: flowS, uFlowSize: [flowW || 1, flowH || 1], uSize: [W, H],
                    uGain: gain, uBlock: md.block * H / 1080, uRes: md.residual, uHasFlow: I(hasFlow), uState: I(st) });
                draw(moshB); [moshA, moshB] = [moshB, moshA];
                use('copy', { uSrc: S(cur) }); draw(moshPrev);
                other = cur === A ? B : A;
                use('moshMix', { uCur: S(cur), uM: S(moshA), uMix: md.mix, uDrive: S(drv), uAspect: aspect, uDM: dm(md), uWhere: wh(md), uMask: maskS, uDA: md.amount ?? 1 });
                draw(other); cur = other;
            }
            const rf = fx.refract;
            if (rf?.on) {
                let img = cur;
                if (cur !== work) { use('copy', { uSrc: S(cur) }); draw(work); img = work; gl.bindTexture(gl.TEXTURE_2D, work.t); gl.generateMipmap(gl.TEXTURE_2D); }
                other = A;
                use('refract', { uImg: S(img), uTexel: [1 / W, 1 / H], uStrength: rf.strength * 0.02, uDisp: rf.dispersion, uLod: rf.scale, uW: { v3: specW }, uDrive: S(drv), uAspect: aspect, uDM: dm(rf), uWhere: wh(rf), uMask: maskS, uDA: rf.amount ?? 1 });
                draw(other); cur = other;
            }
            const df = fx.dof;
            if (df?.on && passes?.depth) {
                if (!cocTex) cocTex = tex(W, H, { mips: true });
                const maxR = Math.max(1, df.size * H / 1080);
                use('coc', { uDepth: { sampler: depthTex }, uFocus: df.focusDistance, uScale: maxR, uMaxR: maxR });
                draw(cocTex);
                gl.bindTexture(gl.TEXTURE_2D, cocTex.t); gl.generateMipmap(gl.TEXTURE_2D);
                // The gather reads a mipmapped copy of the frame.
                if (cur !== work) { use('copy', { uSrc: S(cur) }); draw(work); }
                gl.bindTexture(gl.TEXTURE_2D, work.t); gl.generateMipmap(gl.TEXTURE_2D);
                other = cur === A ? B : A;
                use('dof', { uImg: S(work), uCoc: S(cocTex), uTexel: [1 / W, 1 / H], uP: { v2: aperturePoints(df.aperture) }, uN: I(127), uMaxR: maxR });
                draw(other); cur = other;
            }
            if (overlay && fx.field?.on) {
                if (!ovTex) ovTex = plainTex(gl.RGBA8, W, H);
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
                gl.bindTexture(gl.TEXTURE_2D, ovTex);
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, overlay);
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
                other = cur === A ? B : A;
                use('overlay', { uCur: S(cur), uOv: { sampler: ovTex }, uI: fx.field.intensity });
                draw(other); cur = other;
            }
            const ho = fx.holo;
            if (ho?.on) {
                if (cur !== work) { use('copy', { uSrc: S(cur) }); draw(work); }
                gl.bindTexture(gl.TEXTURE_2D, work.t); gl.generateMipmap(gl.TEXTURE_2D);
                other = cur === A ? B : A;
                use('holo', { uImg: S(work), uDepth: { sampler: depthTex || blankMask }, uHasDepth: I(hasDepth && ho.fromDepth ? 1 : 0), uDepthRange: depthRange, uTexel: [1 / W, 1 / H],
                    uKind: I(ho.kind === 'foil' ? 1 : ho.kind === 'projection' ? 2 : 0), uMix: ho.mix, uSheen: ho.sheen, uThick: ho.thickness, uVar: ho.variation, uRelief: ho.relief,
                    uSweep: ho.sweep, uScale: ho.scale, uT: t, uFrame: frameIndex, uIor: ho.ior ?? 1.33, uDrive: S(drv), uAspect: aspect, uDM: dm(ho), uWhere: wh(ho), uMask: maskS, uDA: ho.amount ?? 1 });
                draw(other); cur = other;
            }
            const gw = fx.glow, ga = fx.glare;
            if (gw?.on || ga?.on) {
                const g1 = ga?.on ? renderGlare(cur, ga) : null;
                const g0 = gw?.on ? pyramid(cur, { thr: gw.threshold, knee: gw.knee, drive: gw, weights: glowWeights(gw.spread, gw.spectral) }) : null;
                other = cur === A ? B : A;
                use('lens', { uCur: S(cur), uGlow: g0 ? S(g0) : S(cur), uGlare: g1 ? { sampler: g1 } : S(cur), uGlowI: gw?.intensity ?? 0, uGlareI: ga?.intensity ?? 0,
                    uGlowOn: I(g0 ? 1 : 0), uGlareOn: I(g1 ? 1 : 0) });
                draw(other); cur = other;
            }
            const hl = fx.halation;
            if (hl?.on) {
                const h = pyramid(cur, { thr: hl.threshold, knee: 0.25, tint: [1, 0.6, 0.35], weights: halWeights(hl.size) });
                other = cur === A ? B : A;
                use('halation', { uCur: S(cur), uHal: S(h), uI: hl.intensity, uRange: hl.range, uTint: [1, 0.34, 0.12] });
                draw(other); cur = other;
            }
            const gr = fx.grain, fin = fx.finish || {}, lt = fx.lut?.on && fx.lut.data ? fx.lut : null;
            if (lt && lt.key !== lutKey) { if (lutTex) gl.deleteTexture(lutTex); lutTex = make3D(lt.size, lt.data); lutKey = lt.key; }
            use('output', { uCur: S(cur), uKnee: fin.knee ?? 0.8, uExposure: Math.pow(2, fin.exposure ?? 0), uGrainOn: I(gr?.on ? 1 : 0), uGrain: gr?.amount ?? 0,
                uGrainR: Math.max(0.65, (gr?.size ?? 1) * H / 1080), uChroma: gr?.colour ?? 1, uSigma: Math.max(0.5, 0.6 * H / 1080), uSeed: { u: (frameIndex * 2654435761) >>> 0 }, uSize: [W, H],
                uGrade: fx.grade?.on && !(fx.grade.where && fx.grade.where !== 'all') ? fx.grade.amount : 0, uKeepCol: fx.grade?.keepColour ?? 0.35, uKeepGreen: fx.grade?.keepGreen ?? 0.8,
                uLutAmt: lt ? lt.amount : 0, uLutN: lt ? lt.size : 2, uLut: { sampler: lt ? lutTex : blank3D, three: true }, uLutMin: lt?.min || [0, 0, 0], uLutMax: lt?.max || [1, 1, 1], uLutWhere: wh(lt),
                uGradeExp: Math.pow(2, fx.grade?.exposure ?? 0), uWhere: wh(fx.grade), uMask: maskNow || { sampler: blankMask }, uShadow: fx.grade?.shadow || [0.06, 0.09, 0.17], uLight: fx.grade?.light || [0.93, 0.89, 0.8] });
            const cy = fx.cybernetics, nu = fx.numogram, di = fx.dither, vh = fx.vhs, cr = fx.crt;
            const stages = [cy?.on && 'cybernetics', nu?.on && 'numogram', di?.on && 'dither', vh?.on && 'vhs', cr?.on && 'crt'].filter(Boolean);
            if (!stages.length) { draw(null); return; }
            if (!dispA) { dispA = tex(W, H, { mips: true }); dispB = tex(W, H, { mips: true }); }
            draw(dispA);
            let d = dispA;
            const next = () => (d === dispA ? dispB : dispA);
            const mips = t2 => { gl.bindTexture(gl.TEXTURE_2D, t2.t); gl.generateMipmap(gl.TEXTURE_2D); };
            const common = e => ({ uDrive: S(drv), uAspect: aspect, uDM: dm(e), uWhere: wh(e), uMask: maskNow || { sampler: blankMask }, uDA: e.amount ?? 1 });
            stages.forEach((name, k) => {
                const last = k === stages.length - 1, target = last && name !== 'crt' ? null : next();
                if (name === 'cybernetics') {
                    const palIdx = ['biolume', 'gold', 'abyss', 'jade', 'magenta', 'source'].indexOf(cy.palette || 'biolume');
                    use('cybernetics', { uImg: S(d), uSize: [W, H], uIntensity: cy.intensity, uAuto: cy.autopoiesis, uHet: cy.heterarchy, uBio: cy.biosensor, uMat: cy.matrix,
                        uScale: cy.scale, uSpeed: cy.speed, uChroma: cy.chroma, uThr: cy.threshold, uEdgeLock: cy.edgeLock, uBgDark: cy.bgDarken, uMix: cy.mix, uT: t,
                        uPalette: I(Math.max(0, palIdx)), ...common(cy) });
                } else if (name === 'numogram') {
                    mips(d);
                    use('numogram', { uImg: S(d), uAtlas: { sampler: glyphAtlas() }, uSize: [W, H], uCell: Math.max(4, nu.cell * H / 1080), uMix: nu.mix, uT: t, uSpeed: nu.speed, uGlow: nu.glow, uGround: nu.ground, uColour: I(nu.colour === 'image' ? 1 : 0), ...common(nu) });
                } else if (name === 'dither') {
                    const cell = Math.max(1, di.cell * H / 1080);
                    if (di.stick) {
                        if (!coordA) { coordA = tex(W, H, { format: 'float' }); coordB = tex(W, H, { format: 'float' }); coordFresh = true; }
                        use('ditherCoord', { uPrevC: S(coordA), uFlow: flowS, uFlowSize: [flowW || 1, flowH || 1], uSize: [W, H], uHasFlow: I(hasFlow), uFresh: I(coordFresh ? 1 : 0), uRelax: 0.012 });
                        draw(coordB); [coordA, coordB] = [coordB, coordA]; coordFresh = false;
                    }
                    const pal = DITHER_PALETTES[di.palette] || DITHER_PALETTES.torus;
                    use('dither', { uImg: S(d), uCoord: coordA ? S(coordA) : S(d), uBlue: { sampler: blueNoise() }, uSize: [W, H], uPattern: I(di.pattern === 'blue' ? 1 : di.pattern === 'halftone' ? 2 : 0),
                        uPalette: I(di.palette === 'source' ? 4 : 0), uStick: I(di.stick && coordA ? 1 : 0), uN: I(pal.length / 3), uPal: { v3: new Float32Array([...pal, ...new Array(24 - pal.length).fill(0)]) },
                        uCell: cell, uLevels: di.levels, uContrast: di.contrast, uSpread: di.spread, uGlitch: di.glitch, uMix: di.mix, uSeed: { u: (frameIndex * 2654435761) >>> 0 }, ...common(di) });
                } else if (name === 'vhs') {
                    const sc = H / 480;
                    use('vhs', { uImg: S(d), uSize: [W, H], uSc: sc, uT: t, uLumaS: vh.lumaPx * sc, uChromaS: vh.chromaPx * sc, uDelay: vh.delay, uRing: vh.sharpen, uSnow: vh.noise, uWave: vh.wave, uTrack: vh.tracking,
                        uHead: vh.head, uDrop: vh.dropouts, uSat: vh.saturation, uRainbow: vh.rainbow, uMix: vh.mix, uSeed: { u: frameIndex >>> 0 }, ...common(vh) });
                } else {
                    if (!crtA) { crtA = tex(W, H); crtB = tex(W, H); clearT(crtA); clearT(crtB); }
                    mips(d);
                    use('crt', { uImg: S(d), uPrev: S(crtA), uSize: [W, H], uLines: cr.lines, uScan: cr.scan, uBeam: cr.beam, uMaskAmt: cr.maskAmt, uCurve: cr.curve, uGlow: cr.glow, uPersist: cr.persist,
                        uVig: cr.vignette, uPitch: Math.max(1, H / 1080), uMaskType: I(cr.mask === 'slot' ? 1 : cr.mask === 'shadow' ? 2 : 0) });
                    draw(crtB); [crtA, crtB] = [crtB, crtA];
                    use('crtOut', { uSrc: S(crtA) });
                    if (last) { draw(null); return; }
                }
                draw(target);
                if (target) d = target;
            });
        }
        function reset({ cut = false } = {}) {
            // A cut keeps the meltdown going (the next shot's motion pushes the old picture); everything else starts over.
            if (cut) moshPending = moshLive; else moshLive = false;
            coordFresh = true;
            for (const e of [crtA, crtB]) if (e) clearT(e);
            histHead = -1; histCount = 0;
            for (const e of [echoA, echoB]) if (e) { gl.bindFramebuffer(gl.FRAMEBUFFER, e.fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
        }
        function destroy() { gl.getExtension('WEBGL_lose_context')?.loseContext(); canvas.width = canvas.height = 1; }
        return { canvas, frame, reset, destroy, isLost: () => gl.isContextLost(), W, H, historyFrames: histN };
    }
    return { create, aperture, psfOf, createFFT };
})();
