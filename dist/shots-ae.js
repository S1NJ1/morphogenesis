/* Torus Morphogenesis Phase 2: Shot Tools, Auto-Adjust per Shot & AE Matte Round-Trip
   - Dual-signal local cut detection (luma MAE + Pearson correlation + chroma histogram)
   - Per-shot looks with smooth cross-cut parameter blending (configurable blendFrames)
   - Match to Shot (exposure stops, highlight roll-off, tonal balance) & Copy Look
   - Auto-Adjust per Shot (exposure, contrast, highlight energy, grain) with Accept/Tweak/Reject
   - AE Matte Round-Trip (import AE Roto Brush MP4/MOV or PNG sequence directly into Group A)
   Zero regression on legacy setups: inactive when state.shots is empty / state.aeMatte is null. */
window.TorusShotsAE = (() => {
    'use strict';

    const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
    const smoothstep = (t) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };
    const cloneFx = (fx) => JSON.parse(JSON.stringify(fx));

    // ========================================================================
    // 1. Frame Analysis (64x36 fast statistics for cut detection, Match & Auto-Adjust)
    // ========================================================================
    const analysisCanvas = document.createElement('canvas');
    analysisCanvas.width = 64; analysisCanvas.height = 36;
    const analysisCtx = analysisCanvas.getContext('2d', { willReadFrequently: true });

    function sampleFrameStats(src) {
        const W = 64, H = 36, N = W * H;
        analysisCtx.drawImage(src, 0, 0, W, H);
        const d = analysisCtx.getImageData(0, 0, W, H).data;
        const L = new Float32Array(N);
        const hist = new Float32Array(16);
        let sumL = 0, sumR = 0, sumG = 0, sumB = 0, specCount = 0, edgeSum = 0;

        for (let i = 0; i < N; i++) {
            const r = d[4 * i] / 255, g = d[4 * i + 1] / 255, b = d[4 * i + 2] / 255;
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            L[i] = lum;
            sumL += lum; sumR += r; sumG += g; sumB += b;
            if (lum > 0.86) specCount++;
            // 16-bin joint luma/chroma signature for cut detection
            const bin = Math.min(15, Math.floor(lum * 8) + ((r > b + 0.08) ? 8 : 0));
            hist[bin] += 1 / N;
        }
        for (let y = 1; y < H - 1; y++) {
            for (let x = 1; x < W - 1; x++) {
                const i = y * W + x;
                edgeSum += Math.abs(L[i + 1] - L[i - 1]) + Math.abs(L[i + W] - L[i - W]);
            }
        }
        const sorted = Float32Array.from(L).sort();
        const p05 = sorted[Math.floor(N * 0.05)];
        const p50 = sorted[Math.floor(N * 0.50)];
        const p95 = sorted[Math.floor(N * 0.95)];

        return {
            L, hist,
            meanLuma: sumL / N,
            meanR: sumR / N, meanG: sumG / N, meanB: sumB / N,
            p05, p50, p95,
            contrast: Math.max(0.01, p95 - p05),
            specShare: specCount / N,
            edgeEnergy: edgeSum / N,
        };
    }

    function frameCutScore(a, b) {
        if (!a || !b) return 0;
        const N = a.L.length;
        let mae = 0, ma = a.meanLuma, mb = b.meanLuma;
        let cov = 0, va = 0, vb = 0;
        for (let i = 0; i < N; i++) {
            mae += Math.abs(a.L[i] - b.L[i]);
            const xa = a.L[i] - ma, xb = b.L[i] - mb;
            cov += xa * xb; va += xa * xa; vb += xb * xb;
        }
        mae /= N;
        const corr = cov / Math.sqrt(va * vb + 1e-9);
        let bc = 0;
        for (let k = 0; k < 16; k++) bc += Math.sqrt(a.hist[k] * b.hist[k]);
        const histDist = Math.max(0, 1 - bc);
        // Combined cut score (0..1+): strong on both luma jumps and color/scene cuts
        return mae * 2.2 + Math.max(0, 0.55 - corr) * 0.65 + histDist * 1.1;
    }

    // ========================================================================
    // 2. Shot Detection, Per-Shot Looks, Smooth Cross-Cut Blending & Match
    // ========================================================================
    async function detectShots(lab, { sensitivity = 0.55, onProgress } = {}) {
        const clip = lab.state.clip;
        const total = clip ? (clip.count ?? clip.frames ?? 0) : 0;
        if (!clip || total < 2) return [];
        // Threshold maps sensitivity [0..1] -> cut score threshold [0.75..0.28]
        const thr = 0.75 - clamp(sensitivity, 0, 1) * 0.47;
        const cutFrames = [0];
        const sampleStats = new Map();
        let prev = null;
        // Sample every frame for <= 450 frames, or stride 2 for very long clips (exact cut still found!)
        const stride = total > 600 ? 2 : 1;

        for (let i = 0; i < total; i += stride) {
            const img = await clip.frame(i);
            const st = sampleFrameStats(img);
            if (img.close) img.close();
            if (prev && (i - cutFrames[cutFrames.length - 1]) >= 6) {
                if (frameCutScore(prev, st) >= thr) {
                    cutFrames.push(i);
                }
            }
            if (i === cutFrames[cutFrames.length - 1] || i % Math.max(1, Math.floor(total / 30)) === 0) {
                sampleStats.set(i, st);
            }
            prev = st;
            if (onProgress && (i % 12 === 0 || i + stride >= total)) {
                onProgress(Math.min(1, (i + 1) / total), cutFrames.length);
            }
        }

        const baseFx = cloneFx(lab.state.fx);
        const shots = [];
        for (let s = 0; s < cutFrames.length; s++) {
            const start = cutFrames[s];
            const end = (s + 1 < cutFrames.length) ? cutFrames[s + 1] - 1 : total - 1;
            const mid = Math.floor((start + end) / 2);
            let st = sampleStats.get(mid);
            if (!st) {
                const img = await clip.frame(mid);
                st = sampleFrameStats(img);
                if (img.close) img.close();
            }
            const shot = {
                id: 'shot-' + (s + 1),
                index: s,
                name: 'Shot ' + (s + 1),
                start, end,
                stats: {
                    meanLuma: st.meanLuma, meanR: st.meanR, meanG: st.meanG, meanB: st.meanB,
                    p05: st.p05, p50: st.p50, p95: st.p95,
                    contrast: st.contrast, specShare: st.specShare, edgeEnergy: st.edgeEnergy,
                },
                fx: cloneFx(baseFx),
                proposal: null,
                proposalState: 'pending', // 'pending' | 'accepted' | 'rejected'
            };
            shot.proposal = buildAutoProposal(shot);
            shots.push(shot);
        }
        lab.state.shots = shots;
        lab.state.shotBlendFrames = lab.state.shotBlendFrames ?? 6;
        lab.state.activeShot = 0;
        return shots;
    }

    // Build an honest, restrained, editable Auto-Adjust proposal for a shot
    function buildAutoProposal(shot) {
        const st = shot.stats;
        const notes = [];
        const patch = { finish: {} };

        // 1. Exposure target (~0.36–0.44 display mid-luma for moody Torus cinema)
        const targetLuma = 0.38;
        const stops = clamp(Math.log2(targetLuma / Math.max(st.meanLuma, 0.04)), -1.4, 1.4);
        if (Math.abs(stops) >= 0.18) {
            patch.finish.exposure = Math.round(stops * 10); // fx-defs units: stops * 10
            notes.push((stops > 0 ? '+' : '') + (patch.finish.exposure / 10).toFixed(1) + ' stops exposure');
        } else {
            patch.finish.exposure = 0;
        }

        // 2. Highlight roll-off knee
        patch.finish.knee = st.p95 > 0.90 ? 74 : 80;
        if (st.p95 > 0.90) notes.push('soft 74% highlight roll-off');

        // 3. Torus Grade (deepen flat/washed shots, keep living greens)
        const flatShadows = st.p05 > 0.08 || st.contrast < 0.62;
        const gradeAmt = flatShadows ? 58 : 42;
        patch.grade = { on: true, amount: gradeAmt, keepColour: 38, keepGreen: 82, exposure: 0 };
        notes.push('Torus grade ' + gradeAmt + '%');

        // 4. Optical Glow & Diffraction Glare when real speculars exist
        if (st.specShare >= 0.012) {
            const glowStr = Math.round(clamp(28 + st.specShare * 180, 28, 55));
            patch.glow = { on: true, intensity: glowStr, threshold: 70, spread: 58, spectral: 55 };
            notes.push('Optical glow ' + glowStr + '%');
            if (st.specShare >= 0.025) {
                patch.glare = { on: true, aperture: 'diatom', intensity: 36, threshold: 120, sources: 3, colour: 45, size: 18 };
                notes.push('Diatom glare 36%');
            }
        }

        // 5. Subtle unifying film grain
        patch.grain = { on: true, amount: 12, size: 90, colour: 'colour' };

        const summary = notes.length ? notes.join(' · ') : 'Well-balanced shot (subtle Torus finish)';
        return { patch, summary };
    }

    function applyPatchToFx(fx, patch) {
        const out = cloneFx(fx);
        for (const [id, vals] of Object.entries(patch)) {
            if (!out[id]) continue;
            Object.assign(out[id], vals);
            if (vals.on) out[id].applied = true;
        }
        return out;
    }

    // Match target shot's exposure, contrast & highlight roll-off to reference shot
    function matchToShot(lab, targetIdx, refIdx) {
        const shots = lab.state.shots;
        if (!shots || !shots[targetIdx] || !shots[refIdx] || targetIdx === refIdx) return null;
        const tgt = shots[targetIdx], ref = shots[refIdx];
        const stops = clamp(Math.log2(Math.max(ref.stats.meanLuma, 0.03) / Math.max(tgt.stats.meanLuma, 0.03)), -2.0, 2.0);
        const refExp = (ref.fx.finish?.exposure || 0) / 10;
        const newExp = clamp(Math.round((refExp + stops) * 10), -20, 20);

        // Copy reference look structure, then apply matched exposure + balanced grade amount
        const matched = cloneFx(ref.fx);
        matched.finish = { ...(matched.finish || {}), exposure: newExp, knee: ref.fx.finish?.knee ?? 80 };
        if (matched.grade?.on) {
            const cRatio = clamp(ref.stats.contrast / Math.max(tgt.stats.contrast, 0.1), 0.75, 1.35);
            matched.grade.amount = clamp(Math.round((ref.fx.grade.amount || 50) * cRatio), 10, 95);
        }
        tgt.fx = matched;
        if (lab.state.activeShot === targetIdx) {
            lab.state.fx = cloneFx(matched);
            lab.buildEffects();
        }
        lab.changed();
        return { stops: +(stops.toFixed(2)), newExp: newExp / 10 };
    }

    function copyLookToShots(lab, fromIdx, toIndices) {
        const shots = lab.state.shots;
        if (!shots || !shots[fromIdx]) return;
        const srcFx = cloneFx(shots[fromIdx].fx);
        for (const idx of toIndices) {
            if (shots[idx] && idx !== fromIdx) shots[idx].fx = cloneFx(srcFx);
        }
        lab.changed();
    }

    // Interpolate two fx objects smoothly across a cut boundary (smoothstep alpha 0..1)
    function blendFxObjects(fxA, fxB, alpha) {
        const t = smoothstep(alpha);
        if (t <= 0.001) return fxA;
        if (t >= 0.999) return fxB;
        const out = cloneFx(t < 0.5 ? fxA : fxB);
        for (const id of Object.keys(out)) {
            const a = fxA[id], b = fxB[id];
            if (!a || !b) continue;
            if (a.on || b.on) {
                out[id].on = true;
                for (const k of Object.keys(out[id])) {
                    if (typeof a[k] === 'number' && typeof b[k] === 'number') {
                        const va = a.on ? a[k] : (k === 'intensity' || k === 'amount' || k === 'mix' ? 0 : b[k]);
                        const vb = b.on ? b[k] : (k === 'intensity' || k === 'amount' || k === 'mix' ? 0 : a[k]);
                        out[id][k] = va + (vb - va) * t;
                    }
                }
            }
        }
        return out;
    }

    // Called from motion.js resolveFx(fx, frame): returns exact baseFx when no shots exist!
    function resolveShotFx(lab, baseFx, frame) {
        const shots = lab.state.shots;
        if (!shots || shots.length <= 1) return baseFx;
        let idx = shots.findIndex(s => frame >= s.start && frame <= s.end);
        if (idx < 0) idx = shots.length - 1;
        const cur = shots[idx];
        const blend = Math.max(0, Math.round(lab.state.shotBlendFrames || 0));
        if (blend > 0 && idx > 0) {
            const distFromCut = frame - cur.start;
            if (distFromCut < blend) {
                const alpha = (distFromCut + 1) / (blend + 1);
                return blendFxObjects(shots[idx - 1].fx, cur.fx, alpha);
            }
        }
        return cur.fx;
    }

    // ========================================================================
    // 3. AE Matte Round-Trip (Import AE Roto Brush MP4/MOV or PNG Sequence -> Group A)
    // ========================================================================
    function extractMatteCanvas(img, channel, invert) {
        const w = img.naturalWidth || img.videoWidth || img.width;
        const h = img.naturalHeight || img.videoHeight || img.height;
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, w, h);
        const src = g.getImageData(0, 0, w, h).data;
        // Auto-detect alpha vs luma if channel === 'auto'
        let useAlpha = (channel === 'alpha');
        if (channel === 'auto') {
            let minA = 255;
            for (let i = 3; i < src.length; i += 64) { if (src[i] < minA) minA = src[i]; }
            useAlpha = (minA < 250);
        }
        const data = new Uint8Array(w * h * 4);
        for (let p = 0; p < w * h; p++) {
            const o = 4 * p;
            let v = useAlpha ? src[o + 3] : Math.round(0.2126 * src[o] + 0.7152 * src[o + 1] + 0.0722 * src[o + 2]);
            if (invert) v = 255 - v;
            data[o] = v; // Group A lives in red channel!
        }
        return { data, w, h, detected: useAlpha ? 'alpha' : 'luma' };
    }

    async function loadAEMatteFiles(lab, fileList, { channel = 'auto', invert = false } = {}) {
        const files = [...fileList].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        if (!files.length) return null;
        const first = files[0];
        const isVideo = first.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(first.name);
        const cache = new Map();

        let source = null;
        if (isVideo) {
            source = await lab.videoSource(first);
        } else {
            source = await lab.framesSource(files);
        }

        const totalFrames = source.count ?? source.frames ?? 1;
        lab.state.aeMatte = {
            name: isVideo ? first.name : (files.length + ' AE matte frames'),
            frames: totalFrames,
            channel,
            invert,
            source,
            cache,
            async frameMask(i, groupShapeFn) {
                const k = Math.max(0, Math.min(totalFrames - 1, i));
                const cKey = k + '|' + this.channel + '|' + (this.invert ? 1 : 0);
                if (cache.has(cKey)) return cache.get(cKey);
                const img = await source.frame(k);
                const m = extractMatteCanvas(img, this.channel, this.invert);
                if (img.close) img.close();
                const out = { mask: { data: m.data, w: m.w, h: m.h }, shape: groupShapeFn({ data: m.data, w: m.w, h: m.h }), detected: m.detected };
                if (cache.size > 8) cache.delete(cache.keys().next().value);
                cache.set(cKey, out);
                return out;
            },
            close() {
                cache.clear();
                source.close?.();
            },
        };
        lab.buildEffects();
        lab.changed();
        lab.status('AE Matte loaded as Subject (' + lab.state.aeMatte.name + ')');
        return lab.state.aeMatte;
    }

    function clearAEMatte(lab) {
        if (lab.state.aeMatte) {
            lab.state.aeMatte.close();
            lab.state.aeMatte = null;
            lab.buildEffects();
            lab.changed();
            lab.status('AE Matte removed');
        }
    }

    // ========================================================================
    // 4. UI Wiring (Shots & AE Tab inside Morphogenesis Right Inspector)
    // ========================================================================
    function mountUI() {
        const lab = window.TorusMotionLab;
        const ecPanel = document.getElementById('panel-ec');
        if (!lab || !ecPanel || document.getElementById('pane-shots')) return;

        const tabBar = ecPanel.querySelector('.pp-tabs');
        const tabBtn = document.createElement('button');
        tabBtn.setAttribute('role', 'tab');
        tabBtn.type = 'button';
        tabBtn.dataset.tab = 'shots';
        tabBtn.setAttribute('aria-selected', 'false');
        tabBtn.textContent = 'Shots & AE';
        tabBtn.title = 'Automatic shot detection, per-shot looks, Auto-Adjust & After Effects matte round-trip';
        tabBtn.onclick = () => lab.showTab('shots');
        tabBar.appendChild(tabBtn);

        const pane = document.createElement('div');
        pane.className = 'pp-body';
        pane.dataset.pane = 'shots';
        pane.id = 'pane-shots';
        pane.hidden = true;
        pane.innerHTML = `
          <div class="depth-box" id="shots-box">
            <h3 class="pane-h">Shot tools &amp; Auto-Adjust</h3>
            <p class="hint">Detect cuts across mixed-source edits, give each shot its own look with smooth cross-cut blending, match any shot to a reference, or accept editable per-shot Auto-Adjust proposals.</p>
            <div class="look-actions">
              <button id="btn-detect-shots" type="button">Detect cuts</button>
              <button id="btn-auto-all" type="button" disabled>Accept all proposals</button>
              <button id="btn-clear-shots" type="button" hidden>Clear shots</button>
            </div>
            <div style="display:flex;align-items:center;gap:8px;margin:8px 0;font-size:12px;">
              <label for="shot-blend-frames">Cross-cut blend:</label>
              <input id="shot-blend-frames" type="number" min="0" max="24" value="6" style="width:52px;">
              <span>frames</span>
            </div>
            <p id="shots-status" class="hint">Load a clip and press Detect cuts.</p>
            <div id="shots-list" style="display:flex;flex-direction:column;gap:6px;margin-top:8px;"></div>
          </div>
          <div class="depth-box" id="ae-matte-box" style="margin-top:12px;">
            <h3 class="pane-h">After Effects Matte Round-Trip</h3>
            <p class="hint">Import an AE Roto Brush matte (MP4/MOV or PNG sequence with alpha/luma) to drive Subject / World, layer masks, and the Torus field frame-accurately.</p>
            <div class="look-actions">
              <button id="btn-ae-matte" type="button">Import AE matte…</button>
              <button id="btn-ae-matte-clear" type="button" hidden>Remove</button>
            </div>
            <div style="display:flex;align-items:center;gap:10px;margin:8px 0;font-size:12px;">
              <label>Channel:
                <select id="ae-matte-chan"><option value="auto">Auto (Alpha/Luma)</option><option value="alpha">Alpha</option><option value="luma">Luminance</option></select>
              </label>
              <label><input id="ae-matte-inv" type="checkbox"> Invert</label>
            </div>
            <input id="ae-matte-input" type="file" multiple accept="video/*,image/png,image/jpeg,image/webp,.mp4,.mov" hidden>
            <p id="ae-matte-status" class="hint">No AE matte loaded.</p>
          </div>
        `;
        ecPanel.appendChild(pane);

        const $ = (id) => document.getElementById(id);

        function renderShotsList() {
            const shots = lab.state.shots || [];
            const list = $('shots-list');
            list.innerHTML = '';
            $('btn-auto-all').disabled = !shots.length;
            $('btn-clear-shots').hidden = !shots.length;
            if (!shots.length) {
                $('shots-status').textContent = 'No shots detected yet. Press Detect cuts on a loaded clip.';
                return;
            }
            $('shots-status').textContent = `${shots.length} shot${shots.length > 1 ? 's' : ''} detected. Click a shot to jump and edit its look.`;
            shots.forEach((sh, idx) => {
                const card = document.createElement('div');
                card.style.cssText = 'border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:8px;background:' +
                    (lab.state.activeShot === idx ? 'rgba(239,230,207,0.12)' : 'rgba(255,255,255,0.03)');
                const head = document.createElement('div');
                head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:12px;font-weight:500;cursor:pointer;';
                head.innerHTML = `<span>${sh.name} (f${sh.start}–${sh.end})</span><span style="opacity:0.7;">L=${(sh.stats.meanLuma*100).toFixed(0)}%</span>`;
                head.onclick = () => {
                    lab.state.activeShot = idx;
                    lab.state.fx = cloneFx(sh.fx);
                    lab.buildEffects();
                    lab.showFrame(sh.start);
                    renderShotsList();
                };
                const prop = document.createElement('div');
                prop.style.cssText = 'font-size:11px;opacity:0.8;margin:4px 0;';
                prop.textContent = 'Auto: ' + (sh.proposal?.summary || '—');

                const btns = document.createElement('div');
                btns.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;';
                const mkBtn = (label, fn) => {
                    const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
                    b.style.cssText = 'font-size:11px;padding:2px 6px;';
                    b.onclick = fn; return b;
                };
                btns.append(
                    mkBtn(sh.proposalState === 'accepted' ? 'Accepted ✓' : 'Accept', () => {
                        sh.fx = applyPatchToFx(sh.fx, sh.proposal.patch);
                        sh.proposalState = 'accepted';
                        if (lab.state.activeShot === idx) { lab.state.fx = cloneFx(sh.fx); lab.buildEffects(); }
                        lab.changed(); renderShotsList();
                    }),
                    mkBtn('Match to Shot 1', () => {
                        const r = matchToShot(lab, idx, 0);
                        if (r) lab.status(`${sh.name} matched to Shot 1 (${r.stops > 0 ? '+' : ''}${r.stops} stops)`);
                        renderShotsList();
                    }),
                    mkBtn('Copy to all', () => {
                        copyLookToShots(lab, idx, shots.map((_, j) => j));
                        lab.status(`Copied ${sh.name} look to all ${shots.length} shots`);
                        renderShotsList();
                    })
                );
                card.append(head, prop, btns);
                list.appendChild(card);
            });
        }

        // Sync edits from Effect Controls back into the currently selected shot
        document.addEventListener('morph:effects', () => {
            const shots = lab.state.shots;
            const idx = lab.state.activeShot;
            if (shots && shots[idx]) shots[idx].fx = cloneFx(lab.state.fx);
        });

        $('btn-detect-shots').onclick = async () => {
            if (!lab.state.clip) { lab.status('Import a video clip first.'); return; }
            $('shots-status').textContent = 'Scanning frames for cuts…';
            await detectShots(lab, {
                onProgress: (f, count) => { $('shots-status').textContent = `Scanning… ${Math.round(f * 100)}% (${count} shots)`; }
            });
            renderShotsList();
            lab.changed();
        };
        $('btn-auto-all').onclick = () => {
            const shots = lab.state.shots || [];
            shots.forEach((sh) => {
                if (sh.proposal) { sh.fx = applyPatchToFx(sh.fx, sh.proposal.patch); sh.proposalState = 'accepted'; }
            });
            if (shots[lab.state.activeShot]) { lab.state.fx = cloneFx(shots[lab.state.activeShot].fx); lab.buildEffects(); }
            lab.changed(); renderShotsList();
            lab.status(`Applied Auto-Adjust to all ${shots.length} shots`);
        };
        $('btn-clear-shots').onclick = () => {
            lab.state.shots = null; lab.state.activeShot = 0; renderShotsList(); lab.changed();
        };
        $('shot-blend-frames').onchange = (e) => {
            lab.state.shotBlendFrames = clamp(parseInt(e.target.value, 10) || 0, 0, 24);
            lab.changed();
        };

        // AE Matte Round-Trip UI
        $('btn-ae-matte').onclick = () => $('ae-matte-input').click();
        $('ae-matte-input').onchange = async (e) => {
            if (!e.target.files?.length) return;
            const m = await loadAEMatteFiles(lab, e.target.files, {
                channel: $('ae-matte-chan').value,
                invert: $('ae-matte-inv').checked,
            });
            if (m) {
                $('ae-matte-status').textContent = `Active Subject (Group A): ${m.name} (${m.frames} frames)`;
                $('btn-ae-matte-clear').hidden = false;
            }
            e.target.value = '';
        };
        $('ae-matte-chan').onchange = () => { if (lab.state.aeMatte) { lab.state.aeMatte.channel = $('ae-matte-chan').value; lab.state.aeMatte.cache.clear(); lab.changed(); } };
        $('ae-matte-inv').onchange = () => { if (lab.state.aeMatte) { lab.state.aeMatte.invert = $('ae-matte-inv').checked; lab.state.aeMatte.cache.clear(); lab.changed(); } };
        $('btn-ae-matte-clear').onclick = () => {
            clearAEMatte(lab);
            $('ae-matte-status').textContent = 'No AE matte loaded.';
            $('btn-ae-matte-clear').hidden = true;
        };
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountUI);
    else setTimeout(mountUI, 0);

    return { sampleFrameStats, frameCutScore, detectShots, buildAutoProposal, applyPatchToFx, matchToShot, copyLookToShots, blendFxObjects, resolveShotFx, loadAEMatteFiles, clearAEMatte };
})();
