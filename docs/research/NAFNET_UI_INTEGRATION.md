# Stage 5.5C — AI Deblurring Production UI Integration

**Date:** 2026-12-09  
**Method ID:** `ai-deblur-nafnet-gopro-w32`  
**Display name:** AI Deblurring  
**Model:** NAFNet-GoPro-width32 (SHA-256 `4edd6e10…7936`, 68 893 222 B)  
**Limits:** 1024 px per side / 1 MP (from Stage 5.5E; this report is the production UI contract)

---

## 1. Summary

AI Deblurring is a production Methods-tab card under **AI Restoration — Motion Deblurring**. It reuses the existing NAFNet adapter, dedicated Worker, Worker client, calibrated quality gates, and engine registration. The UI talks to the engine **only** through `engine.runUiEnhancementAsync({ methodId: 'ai-deblur-nafnet-gopro-w32' })`.

This pass did **not** rebuild infrastructure. It audited the 5.5C/5.5E stack, aligned card copy / size-and-time warnings / quality-reject UX / duration display with the production spec, and added a real-model Chromium UI test.

---

## 2. Files created and modified

### Created

| Path | Role |
|------|------|
| `scripts/nafnet/run-nafnet-ui-browser.mjs` | Real NAFNet ONNX UI browser test (`npm run test:nafnet:ui`) |
| `docs/research/NAFNET_UI_INTEGRATION.md` | This report (updated) |

### Modified

| Path | Change |
|------|--------|
| `frontend/index.html` | Card description (Ukrainian NAFNet wording) + model name `NAFNet-GoPro-width32` |
| `frontend/css/app.css` | `.method-model` styling for the model line |
| `frontend/js/app.js` | Original vs expected processing dimensions; tiered time warnings; quality-reject copy; duration on Compare/Export; `exportStatus` / `lastDurationMs` debug surface |
| `tests/run-tests.mjs` | Card copy, size-panel, duration helper, quality-reject wording |
| `tests/browser-smoke.mjs` | Card/size/duration/quality-reject assertions (fake Worker) |
| `package.json` | `test:nafnet:ui` script |

### Not modified

- ONNX weights / SHA-256 / ORT 1.31.1  
- Calibrated quality-gate thresholds (`clipPct>25` / `maxAbs>2.5`)  
- Adapter / Worker / client / method execution path (1024 limits already in place)  
- Real-ESRGAN / AI Upscale ×4 architecture  
- Auto / Balanced planners; CLAHE / denoising / Unsharp Mask  
- No tiling, no CDN, no auto-routing into NAFNet

---

## 3. Architecture

Unchanged from Stages 5.2D–5.5E:

```
UI (app.js)
  → engine.runUiEnhancementAsync({ methodId: ai-deblur-nafnet-gopro-w32, signal, onProgress })
    → dedicated NAFNet Worker client (independent of Real-ESRGAN)
      → nafnet-deblur.worker.js → adapter (pad ×16, ORT WASM, gates on raw crop)
```

Lifecycle: shared NAFNet client per engine; `releaseNafnetDeblur()` on image clear only — **not** when switching methods. Upscale and NAFNet AbortControllers, Workers, and sessions stay separate.

---

## 4. Final UI behavior

| Element | Behavior |
|---------|----------|
| Card group | `AI Restoration — Motion Deblurring` (tag **NAFNet**) |
| Method button | **AI Deblurring** + “Відновлення різкості фотографій із руховим розмиттям за допомогою нейронної мережі NAFNet.” + **NAFNet-GoPro-width32** |
| Size panel | Shows **original** and **expected processing** dimensions (always equal; no resize) |
| Apply | Always `state.original` via `runUiEnhancementAsync` |
| Progress | `initialize` / `preprocess` / `inference` / `complete` + Cancel |
| Simultaneous UI | Blocked by `state.processing` |
| Stale | `processGeneration` + `sourceRef` + engine `SUPERSEDED` |
| Quality reject | Ukrainian explanation (different blur type / insufficient motion blur); code `NAFNET_QUALITY_REJECTED`; **prior Enhanced canvas kept** |
| Success | Full-resolution NAFNet canvas → Compare (split + side-by-side) + Export PNG / JPEG / WEBP; dimensions + duration |
| Auto / Balanced | Never select NAFNet |

### Time warnings (no silent resize)

| Max side | Level | Copy |
|----------|-------|------|
| ≤ 384 | `normal` | No time warning |
| 385–511 | `notice` | 384–512: processing may take longer |
| 512–768 | `slow` | 512–768: long processing (tens of seconds) |
| 769–1024 | `very-slow` | 768–1024: ~1–2 minutes or longer |
| > 1024 side or > 1 MP | blocked | Hard reject |

---

## 5. Supported image dimensions

| Rule | Value |
|------|------:|
| Max side | **1024 px** |
| Max area | **1 048 576 (1 MP)** |
| Resize / crop / tile | **Forbidden** |
| Output size | Identical to original |

Hard reject examples: 1025×100, 1024×1025. 1024×1024 and 1024×768 are accepted (with very-slow warning).

---

## 6. Actual inference timings

From Stage 5.5D on Ryzen 7 3700U · ORT Web 1.31.1 WASM (research Worker; production path is the same model/runtime):

| Input | Inference |
|------:|----------:|
| 256×256 | ~5 s |
| 384×384 | ~7.5 s |
| 512×512 | ~21 s |
| 640×640 | ~19 s |
| 768×768 | ~46 s |
| 1024×1024 | ~109 s |
| 1024×768 | ~79 s |

Session create ≈ **3.5–4.5 s** once per Worker.

Live production UI (Chromium, this session, `photo_img1_motion.png` 256×256):

| Metric | Value |
|--------|------:|
| Wall clock (Apply → done) | **8171 ms** |
| `meta.durationMs` | **7729 ms** |
| Export status | `Готово · 256 × 256 px · 7.7 с` |
| Output | **256×256** (unchanged) |

---

## 7. Memory observations

- RSS after model load ≈ **+280 MB**.  
- Large frames add further heap; research suite free RAM dipped toward **~1.7 GB**.  
- Do not eagerly co-load Upscale + NAFNet. Clearing the image releases the NAFNet Worker; switching methods does not.

---

## 8. Quality-gate behavior

Unchanged calibrated Gate B:

- Reject if `clipPct > 25` or `maxAbs > 2.5` → `NAFNET_QUALITY_REJECTED`.  
- UI never publishes rejected pixels, never replaces a prior valid result, never weakens thresholds, never auto-retries.  
- Copy explains that the photograph may have a **different blur type** or **insufficient motion-blur characteristics**.

---

## 9. Test results

Recorded 2026-12-09 after the UI polish.

| Suite | Result |
|-------|--------|
| `npm test` | **78 passed, 0 failed** |
| `npm run test:sr` | **PASS** — verify 29/0, adapter 46/0, worker 56/0, tiling 24/0, engine 18/0 |
| `npm run test:sr:browser` | **PASS** (Node↔browser byte parity; no CDN/errors) |
| `npm run test:nafnet` | **PASS** — model pin 8/0 + Node WASM |
| `npm run test:nafnet:safe` | **PASS** — adapter 17/0, worker 12/0 |
| `npm run test:browser` | **PASS** — card copy, 1024 limits, warn tiers, apply/cancel/quality-reject/export/switch |
| `npm run test:nafnet:browser` | **PASS** — Chromium WASM; sessionCreateMs≈3.46 s; 8 inferences |
| `npm run test:nafnet:ui` | **PASS** — real NAFNet through `/frontend/` on `photo_img1_motion.png` 256×256 → 256×256 in 7.7 s |

Coverage: UI method registration, size limits and warnings, 1024×1024 acceptance, over-limit rejection, progress and cancellation, quality-gate rejection, Compare + full-resolution export, Upscale ↔ Deblurring panel switch, Auto/Balanced isolation, CLAHE / denoise / Unsharp regression.

---

## 10. Remaining limitations

1. Untiled only — SCA/GAP still forbids production tiling.  
2. WASM inference is non-preemptible without Worker terminate (cancel reloads the session).  
3. Gates are numerical safety, not a visual-quality guarantee.  
4. Motion-blur model — not for defocus.  
5. 1024² may take 1–2+ minutes on this class of CPU.  
6. Auto / Balanced never select NAFNet (intentional).  
7. Fake-Worker smoke does not load ONNX; real weights are covered by `test:nafnet*` and `test:nafnet:ui`.

---

## 11. Approval checkpoint

**Stage 5.5C production UI integration is complete** at the 1024 / 1 MP production limit. Stopped before Blur Analyzer or additional models.
