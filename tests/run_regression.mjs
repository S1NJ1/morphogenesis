#!/usr/bin/env node
// Torus Labs — Automated Regression Suite (Chromium WebGL2 on macOS Apple Silicon)
// Verifies:
//   1. Legacy .torus study bit-identical export (/Users/s1nj/Downloads/transdifferentiation.torus)
//   2. Transparency sacred (RGBA PNG in -> RGBA PNG out with zero alpha drop)
//   3. Morphogenesis WebGL2 engine parity (4 presets on ESO's alien bubbles 2)
//   4. Fresh-session determinism (Marbled flow + Luminance-band region across 2 fresh browser contexts!)
//
// Usage:
//   node tests/run_regression.mjs --record-golden   (run ONCE on unmodified v10)
//   node tests/run_regression.mjs                   (run after every change)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('/Users/s1nj/Documents/DISTRO-APP/node_modules/playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const GOLDEN_PATH = path.join(ROOT, 'tests', 'golden_hashes.json');
const RECORD = process.argv.includes('--record-golden');
const CHROMIUM_EXEC = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.woff': 'font/woff',
    '.cube': 'text/plain',
    '.onnx': 'application/octet-stream',
};

function startServer() {
    return new Promise((resolve) => {
        const srv = http.createServer((req, res) => {
            const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
            const filePath = path.join(DIST, urlPath === '/' ? 'index.html' : urlPath);
            if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
                res.writeHead(404); res.end('Not found'); return;
            }
            const ext = path.extname(filePath);
            res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
            fs.createReadStream(filePath).pipe(res);
        });
        srv.listen(0, '127.0.0.1', () => {
            const addr = srv.address();
            resolve({ server: srv, baseUrl: `http://127.0.0.1:${addr.port}` });
        });
    });
}

function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

async function waitIdle(page) {
    await page.waitForFunction(() => {
        const lab = window.TorusLab;
        return lab && lab.state && !lab.state.loading && lab.state.image;
    }, { timeout: 25000 });
    await page.waitForTimeout(800);
}

async function exportCanvasHash(page) {
    // Wait for download triggered by TorusLab.exportPng()
    const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 60000 }),
        page.evaluate(() => window.TorusLab.exportPng()),
    ]);
    const p = await dl.path();
    const buf = fs.readFileSync(p);
    return { hash: sha256(buf), bytes: buf.length, buf };
}

async function main() {
    const { server, baseUrl } = await startServer();
    const browser = await chromium.launch({
        executablePath: CHROMIUM_EXEC,
        headless: true,
        args: [
            '--use-gl=angle', '--use-angle=metal', '--enable-webgl', '--ignore-gpu-blocklist',
            '--disable-features=BraveFingerprinting,BraveFarbling,BraveAdblock',
            '--disable-brave-extension',
            '--fingerprinting-canvas-image-data-noise=false',
        ],
    });

    const results = {};
    let failures = 0;

    try {
        console.log('=================================================================');
        console.log(`  TORUS LABS REGRESSION SUITE (${RECORD ? 'RECORD GOLDEN' : 'VERIFY'})`);
        console.log('=================================================================\n');

        // ------------------------------------------------------------------
        // TEST 1: Legacy .torus Study (/Users/s1nj/Downloads/transdifferentiation.torus)
        // ------------------------------------------------------------------
        {
            const studyPath = '/Users/s1nj/Downloads/transdifferentiation.torus';
            const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
            const page = await ctx.newPage();
            await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => !!window.TorusLab, { timeout: 10000 });
            await page.setInputFiles('#image-input', studyPath);
            await waitIdle(page);
            const info = await page.evaluate(() => ({
                name: window.TorusLab.state.name,
                w: window.TorusLab.state.image?.naturalWidth,
                h: window.TorusLab.state.image?.naturalHeight,
                layers: window.TorusLab.layers().map(l => ({ id: l.id, mode: l.mode, visible: l.visible })),
            }));
            const exp = await exportCanvasHash(page);
            results.legacy_transdifferentiation = { hash: exp.hash, bytes: exp.bytes, w: info.w, h: info.h, layerCount: info.layers.length };
            console.log(`[TEST 1] Legacy study (${info.name}, ${info.w}x${info.h}, ${info.layers.length} layers): sha256=${exp.hash.slice(0, 16)}... (${exp.bytes} B)`);
            await ctx.close();
        }

        // ------------------------------------------------------------------
        // TEST 2: Transparency Sacred (RGBA PNG -> fx-glow + fx-grade -> PNG)
        // ------------------------------------------------------------------
        {
            const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 720 } });
            const page = await ctx.newPage();
            await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => !!window.TorusLab, { timeout: 10000 });
            // Create synthetic transparent PNG in browser & load into #image-input
            const alphaCheck = await page.evaluate(async () => {
                const c = document.createElement('canvas'); c.width = 512; c.height = 512;
                const g = c.getContext('2d');
                g.clearRect(0, 0, 512, 512);
                const grd = g.createRadialGradient(256, 256, 10, 256, 256, 110);
                grd.addColorStop(0, 'rgba(255,248,230,1)');
                grd.addColorStop(1, 'rgba(120,220,210,1)');
                g.fillStyle = grd; g.beginPath(); g.arc(256, 256, 110, 0, Math.PI * 2); g.fill();
                const blob = await new Promise(r => c.toBlob(r, 'image/png'));
                const file = new File([blob], 'alpha_test.png', { type: 'image/png' });
                const dt = new DataTransfer(); dt.items.add(file);
                const inp = document.getElementById('image-input');
                inp.files = dt.files; inp.dispatchEvent(new Event('change'));
                return true;
            });
            await waitIdle(page);
            await page.evaluate(() => {
                window.TorusLab.addLayer('fx-glow');
                window.TorusLab.addLayer('fx-grade');
                window.TorusLab.refresh();
            });
            await waitIdle(page);
            const stats = await page.evaluate(() => {
                const art = document.getElementById('art');
                const d = art.getContext('2d').getImageData(0, 0, art.width, art.height).data;
                const cornerA = d[3]; // top-left corner should stay transparent (0)
                const centerIdx = (Math.floor(art.height / 2) * art.width + Math.floor(art.width / 2)) * 4;
                const centerA = d[centerIdx + 3]; // center should stay opaque (255)
                return { cornerA, centerA };
            });
            const exp = await exportCanvasHash(page);
            const passAlpha = (stats.cornerA === 0 && stats.centerA === 255);
            results.transparency_sacred = { hash: exp.hash, cornerA: stats.cornerA, centerA: stats.centerA, pass: passAlpha };
            console.log(`[TEST 2] Transparency Sacred: cornerA=${stats.cornerA} centerA=${stats.centerA} sha256=${exp.hash.slice(0, 16)}... -> ${passAlpha ? 'PASS' : 'FAIL'}`);
            if (!passAlpha) failures++;
            await ctx.close();
        }

        // ------------------------------------------------------------------
        // TEST 3: Morphogenesis WebGL2 Engine Parity (4 Looks on alien bubbles 2)
        // ------------------------------------------------------------------
        {
            const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
            const page = await ctx.newPage();
            await page.goto(`${baseUrl}/motion.html`, { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => !!window.TorusMotionGL && !!window.TorusFX, { timeout: 10000 });
            const b64 = fs.readFileSync('/Users/s1nj/Torus FX/verification/m1/src_bubbles_00.png').toString('base64');
            const morphoHashes = await page.evaluate(async (imgB64) => {
                const img = new Image();
                img.src = 'data:image/png;base64,' + imgB64;
                await img.decode();
                const eng = window.TorusMotionGL.create(img.naturalWidth, img.naturalHeight);
                const looks = ['Oracle light', 'Bubble film', 'Cyberdither', 'Clean'];
                const out = {};
                for (const name of looks) {
                    const fx = window.TorusFX.defaults();
                    const patch = window.TorusFX.STARTS[name] || {};
                    for (const [k, v] of Object.entries(patch)) Object.assign(fx[k], v);
                    const efx = window.TorusFX.engineFx(fx, 0);
                    eng.reset();
                    eng.frame(img, null, efx, { t: 0, frameIndex: 0 });
                    const gl = eng.canvas.getContext('webgl2');
                    const px = new Uint8Array(img.naturalWidth * img.naturalHeight * 4);
                    gl.readPixels(0, 0, img.naturalWidth, img.naturalHeight, gl.RGBA, gl.UNSIGNED_BYTE, px);
                    const digest = await crypto.subtle.digest('SHA-256', px);
                    out[name] = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
                }
                eng.destroy();
                return out;
            }, b64);
            results.morphogenesis_looks = morphoHashes;
            for (const [name, h] of Object.entries(morphoHashes)) {
                console.log(`[TEST 3] Morphogenesis "${name}": sha256=${h.slice(0, 16)}...`);
            }
            await ctx.close();
        }

        // ------------------------------------------------------------------
        // TEST 4: Fresh-Session Determinism (Marbled flow + Luminance-band region)
        // ------------------------------------------------------------------
        {
            const runFresh = async () => {
                const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 720 } });
                const page = await ctx.newPage();
                await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => !!window.TorusLab, { timeout: 10000 });
                await page.setInputFiles('#image-input', '/Users/s1nj/Torus FX/verification/m1/src_bubbles_00.png');
                await waitIdle(page);
                await page.evaluate(() => {
                    const l1 = window.TorusLab.addLayer('marble');
                    l1.settings.focus = 60;
                    l1.region = { ...l1.region, source: 'luma', low: 20, high: 80, living: 50 };
                    window.TorusLab.refresh();
                });
                await waitIdle(page);
                const exp = await exportCanvasHash(page);
                await ctx.close();
                return exp.hash;
            };
            const h1 = await runFresh();
            const h2 = await runFresh();
            const detPass = (h1 === h2);
            results.fresh_session_determinism = { session1: h1, session2: h2, pass: detPass };
            console.log(`[TEST 4] Fresh-Session Determinism (Marbled + Luma-band): ${h1.slice(0, 12)} vs ${h2.slice(0, 12)} -> ${detPass ? 'PASS' : 'FAIL (known bug!)'}`);
            if (!RECORD && !detPass) failures++;
        }

        // ------------------------------------------------------------------
        // TEST 5: Morphogenesis Phase 2 — Shot Tools, Auto-Adjust & AE Matte
        // ------------------------------------------------------------------
        if (!RECORD) {
            const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
            const page = await ctx.newPage();
            await page.goto(`${baseUrl}/motion.html`, { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => !!window.TorusMotionLab && !!window.TorusShotsAE, { timeout: 10000 });
            const p2 = await page.evaluate(async () => {
                const lab = window.TorusMotionLab;
                const sa = window.TorusShotsAE;
                // Build synthetic 3-shot mixed-source clip (30 frames: 0-9 dark blue, 10-19 bright warm, 20-29 moody green)
                const mkFrame = (r, g, b, spot) => {
                    const c = document.createElement('canvas'); c.width = 320; c.height = 180;
                    const x = c.getContext('2d');
                    x.fillStyle = `rgb(${r},${g},${b})`; x.fillRect(0, 0, 320, 180);
                    if (spot) { x.fillStyle = '#ffffff'; x.beginPath(); x.arc(160, 90, 26, 0, Math.PI * 2); x.fill(); }
                    return c;
                };
                const frames = [];
                for (let i = 0; i < 30; i++) {
                    if (i < 10) frames.push(mkFrame(25, 35, 65, false));
                    else if (i < 20) frames.push(mkFrame(185, 160, 125, true));
                    else frames.push(mkFrame(30, 90, 50, false));
                }
                lab.state.clip = { frames: 30, fps: 24, width: 320, height: 180, frame: async (i) => frames[i] };

                // 1. Detect cuts
                const shots = await sa.detectShots(lab, { sensitivity: 0.55 });
                // 2. Auto-adjust proposals
                const hasProposals = shots.every(s => s.proposal && s.proposal.summary.length > 0);
                // 3. Match Shot 1 (bright) to Shot 0 (dark) -> negative stop adjustment expected
                const matchRes = sa.matchToShot(lab, 1, 0);
                // 4. Smooth cross-cut blend across cut at frame 10
                lab.state.shotBlendFrames = 6;
                const fxCut = lab.resolveFx(lab.state.fx, 10);
                const fxMid = lab.resolveFx(lab.state.fx, 18);
                const blendWorks = (fxCut.finish.exposure !== fxMid.finish.exposure);

                // 5. AE Matte Round-Trip (load synthetic transparent PNG circle as AE Roto matte)
                const mc = document.createElement('canvas'); mc.width = 320; mc.height = 180;
                const mg = mc.getContext('2d'); mg.clearRect(0, 0, 320, 180);
                mg.fillStyle = 'rgba(255,255,255,1)'; mg.beginPath(); mg.arc(160, 90, 45, 0, Math.PI * 2); mg.fill();
                const mBlob = await new Promise(r => mc.toBlob(r, 'image/png'));
                const mFile = new File([mBlob], 'roto_0001.png', { type: 'image/png' });
                await sa.loadAEMatteFiles(lab, [mFile], { channel: 'auto', invert: false });
                const hasA = lab.hasGroupA();
                const pass0 = await lab.passesFor(0, 160, 90);
                const centerMaskVal = pass0?.mask?.data ? pass0.mask.data[4 * (90 * 320 + 160)] : 0;
                const cornerMaskVal = pass0?.mask?.data ? pass0.mask.data[0] : 255;
                sa.clearAEMatte(lab);
                return {
                    shotCount: shots.length,
                    starts: shots.map(s => s.start),
                    hasProposals,
                    matchStops: matchRes?.stops,
                    blendWorks,
                    aeMatteOk: hasA && centerMaskVal === 255 && cornerMaskVal === 0,
                };
            });
            const passP2 = (p2.shotCount === 3 && p2.starts.join(',') === '0,10,20' && p2.hasProposals && p2.matchStops < -0.5 && p2.blendWorks && p2.aeMatteOk);
            console.log(`[TEST 5] Phase 2 (Shots=${p2.shotCount} [${p2.starts}], Match=${p2.matchStops} stops, Blend=${p2.blendWorks}, AEMatte=${p2.aeMatteOk}): ${passP2 ? 'PASS' : 'FAIL'}`);
            if (!passP2) failures++;
            await ctx.close();
        }

        // ------------------------------------------------------------------
        // TEST 6: Phase 3 — GPU 4K Treatments, 16-bit PNG (sRGB+RGBA), Sharp Edges
        // ------------------------------------------------------------------
        if (!RECORD) {
            const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
            const page = await ctx.newPage();
            await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => !!window.TorusTreatmentsGL && !!window.TorusPNG16 && !!window.TorusEdgeRefine, { timeout: 10000 });
            const p3 = await page.evaluate(async () => {
                // 1. 4K GPU treatment benchmark (3840x2160 Marbled flow + Print finish)
                const c4k = document.createElement('canvas'); c4k.width = 3840; c4k.height = 2160;
                const g4k = c4k.getContext('2d');
                g4k.fillStyle = '#18243c'; g4k.fillRect(0, 0, 3840, 2160);
                g4k.fillStyle = '#efe6cf'; g4k.beginPath(); g4k.arc(1920, 1080, 420, 0, Math.PI * 2); g4k.fill();

                const t0 = performance.now();
                window.TorusTreatmentsGL.runGPU('marble', c4k, { intensity: 100, scale: 50, depth: 50, focus: 50, angle: 30, waves: 40 }, 7, []);
                const tMarbleMs = performance.now() - t0;
                const t1 = performance.now();
                window.TorusTreatmentsGL.runGPU('print', c4k, { intensity: 100, scale: 50, depth: 50, focus: 30, grain: 20, green: 80, style: 'navy' }, 7);
                const tPrintMs = performance.now() - t1;

                // 2. 16-bit RGBA PNG encoding + IHDR/sRGB chunk verification
                const cSmall = document.createElement('canvas'); cSmall.width = 256; cSmall.height = 256;
                const gs = cSmall.getContext('2d'); gs.clearRect(0, 0, 256, 256);
                gs.fillStyle = 'rgba(120,230,210,1)'; gs.fillRect(64, 64, 128, 128);
                const blob16 = await window.TorusPNG16.encode(cSmall);
                const bytes = new Uint8Array(await blob16.arrayBuffer());
                const dv = new DataView(bytes.buffer);
                const pngSigOk = bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
                const w16 = dv.getUint32(16, false), h16 = dv.getUint32(20, false);
                const bitDepth = bytes[24], colorType = bytes[25];
                const hasSRGB = new TextDecoder('latin1').decode(bytes.subarray(0, 120)).includes('sRGB');

                // 3. Full-Res Guided Filter Sharp Edge Refinement (64x64 coarse mask -> sharp 256x256 edge)
                const mw = 64, mh = 64, gw = 256, gh = 256;
                const coarse = new Uint8Array(mw * mh);
                for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) coarse[y * mw + x] = (x >= 32) ? 255 : 0;
                const guide = new Uint8ClampedArray(gw * gh * 4);
                for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
                    const v = (x >= 128) ? 240 : 20, o = 4 * (y * gw + x);
                    guide[o] = v; guide[o + 1] = v; guide[o + 2] = v; guide[o + 3] = 255;
                }
                const refined = window.TorusEdgeRefine.refineMask(coarse, mw, mh, guide, gw, gh, { radius: 8, eps: 0.001 });
                const leftV = refined[128 * gw + 126], rightV = refined[128 * gw + 130];
                const edgeSharp = (rightV - leftV) > 200;

                return { tMarbleMs: +tMarbleMs.toFixed(1), tPrintMs: +tPrintMs.toFixed(1), png16Ok: pngSigOk && w16 === 256 && h16 === 256 && bitDepth === 16 && colorType === 6 && hasSRGB, bytes16: bytes.length, edgeSharp, edgeDelta: rightV - leftV };
            });
            const passP3 = (p3.tMarbleMs < 500 && p3.tPrintMs < 500 && p3.png16Ok && p3.edgeSharp);
            console.log(`[TEST 6] Phase 3 (4K GPU Marble=${p3.tMarbleMs}ms Print=${p3.tPrintMs}ms, 16-bit PNG=${p3.png16Ok} [${p3.bytes16}B], EdgeRefine delta=${p3.edgeDelta}): ${passP3 ? 'PASS' : 'FAIL'}`);
            if (!passP3) failures++;
            await ctx.close();
        }

        // ------------------------------------------------------------------
        // TEST 7: Phase 4 — Live Cybermycelium + Alpha + Determinism + Unified Presets
        // ------------------------------------------------------------------
        if (!RECORD) {
            const runMycelium = async () => {
                const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
                const page = await ctx.newPage();
                await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded' });
                await page.waitForFunction(() => !!window.TorusCybermycelium && !!window.Treatments && !!window.TorusFX, { timeout: 10000 });
                const res = await page.evaluate(async () => {
                    const registered = window.Treatments.isOwn('cybermycelium');
                    const c = document.createElement('canvas'); c.width = 512; c.height = 512;
                    const g = c.getContext('2d');
                    g.clearRect(0, 0, 512, 512);
                    g.fillStyle = '#0e2030';
                    g.beginPath(); g.arc(256, 256, 170, 0, Math.PI * 2); g.fill();
                    g.fillStyle = '#e8f5ee';
                    g.beginPath(); g.arc(256, 256, 65, 0, Math.PI * 2); g.fill();
                    const srcData = g.getImageData(0, 0, 512, 512).data;
                    const field = window.TorusCybermycelium.buildField(srcData, 512, 512, 'edges');
                    const segs = window.TorusCybermycelium.growNetwork(field, 1.0, { model: 'torus', density: 0.6, branching: 0.6, guidance: 0.8, seed: 137 });
                    const out = window.TorusCybermycelium.renderCanvas(segs, 512, 512, { growth: 0.85, thickness: 2.5, phase: 0.35, veinColor: '#5ce6d6', sporeColor: '#f5df98' });
                    const img = out.getContext('2d').getImageData(0, 0, 512, 512).data;
                    const cornerA = img[3];
                    let litPixels = 0;
                    for (let i = 0; i < img.length; i += 4) if (img[i + 3] > 0 && (img[i + 1] > 180 || img[i + 2] > 180)) litPixels++;
                    const blob = await new Promise(r => out.toBlob(r, 'image/png'));
                    const buf = new Uint8Array(await blob.arrayBuffer());
                    const presets = window.TorusFX.FX_PRESETS;
                    const unifiedPresetsOk =
                        presets.glow.some(p => p[0] === 'Torus Biolume') &&
                        presets.holo.some(p => p[0] === 'Living Chitin') &&
                        presets.dither.some(p => p[0] === 'Biolume Abyss') &&
                        presets.grade.some(p => p[0] === 'Biolume Night');
                    return { registered, segments: segs.length, cornerA, litPixels, unifiedPresetsOk, bytes: Array.from(buf) };
                });
                await ctx.close();
                const hash = sha256(Buffer.from(res.bytes));
                return { ...res, hash };
            };
            const m1 = await runMycelium();
            const m2 = await runMycelium();
            const passP4 = (m1.registered && m1.segments > 200 && m1.cornerA === 0 && m1.litPixels > 500 && m1.unifiedPresetsOk && m1.hash === m2.hash);
            console.log(`[TEST 7] Phase 4 (Cybermycelium segs=${m1.segments} lit=${m1.litPixels} cornerA=${m1.cornerA} det=${m1.hash.slice(0,12)}==${m2.hash.slice(0,12)} presets=${m1.unifiedPresetsOk}): ${passP4 ? 'PASS' : 'FAIL'}`);
            if (!passP4) failures++;
        }

        if (RECORD) {
            fs.writeFileSync(GOLDEN_PATH, JSON.stringify(results, null, 2));
            console.log(`\nSaved golden hashes to ${GOLDEN_PATH}`);
        } else {
            const golden = JSON.parse(fs.readFileSync(GOLDEN_PATH, 'utf8'));
            console.log('\n=== Golden Hash Comparison ===');
            const cmp = (label, a, b) => {
                const ok = (a === b);
                console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}: ${a.slice(0, 16)} ${ok ? '==' : '!='} ${b.slice(0, 16)}`);
                if (!ok) failures++;
            };
            cmp('legacy_transdifferentiation', results.legacy_transdifferentiation.hash, golden.legacy_transdifferentiation.hash);
            cmp('transparency_sacred', results.transparency_sacred.hash, golden.transparency_sacred.hash);
            for (const name of Object.keys(golden.morphogenesis_looks)) {
                cmp(`morphogenesis:${name}`, results.morphogenesis_looks[name], golden.morphogenesis_looks[name]);
            }
            console.log(`\n=== SUMMARY: ${failures === 0 ? 'ALL TESTS PASSED' : failures + ' FAILURE(S)'} ===`);
        }
    } finally {
        await browser.close();
        server.close();
    }
    process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
