# Stage 5.5D — NAFNet Resolution and Performance Benchmark

**Date:** 2026-12-08  
**Model:** `nafnet-gopro-w32` (SHA-256 `4edd6e10…7936`)  
**Runtime:** ONNX Runtime Web **1.31.1** WASM, single thread  
**Host:** AMD Ryzen 7 3700U · 8 logical CPUs · ~15 GB RAM (≈2.8–3.1 GB free at start) · Windows / Node v20.19.0  
**Scope:** Research only. **Production 384×384 limit, UI, Engine, gates, weights, and AI Upscale were not changed.**

Raw data: `docs/research/nafnet-resolution/results.json`  
Harness: `npm run test:nafnet:resolution` → `scripts/nafnet/run-resolution-benchmark.mjs`  
Research Worker (elevated size cap only in-process): `scripts/nafnet/experimental/node-nafnet-research-worker.mjs` + `nafnet-research-deblur.mjs`

---

## 1. Method

| Constraint | How it was met |
|------------|----------------|
| Verified ONNX + ORT 1.31.1 WASM | Vendored model/runtime; SHA verified at INIT |
| Isolated Worker | Dedicated `worker_threads` research entry (not the production browser Worker URL) |
| Full-frame only | One `session.run` per image; pad H/W to ×16 |
| No tiling / no resize-to-fit | Inputs generated or loaded at the stated size |
| Same preprocess / gates / clamp | Research override mirrors production pipeline; production `HARD_MAX` untouched on disk |
| Sequential sizes | One job at a time; stop rules for OOM / free RAM / worker crash (none triggered) |
| Init vs inference | INIT session create measured separately from DEBLUR timings |

**Production protocol note:** The shipping Worker host still validates `MAX_PIXELS = 384×384`. The research Worker uses a **separate** host with a research max of **1024×1024** so oversized full-frame jobs can be measured without editing production modules.

---

## 2. Environment snapshot

| Metric | Value |
|--------|------:|
| Session create | **~3.6–4.4 s** |
| RSS after INIT (parent) | **~314 MB** (Δ ≈ **+280 MB**) |
| Free RAM at start | **~3.1 GB** |
| Lowest free RAM during suite | **~1.7 GB** (after large aspect + native fixtures) |

---

## 3. Square ladder (synthetic motion-like, exact size)

| Size | Gate | Infer | Wall | RSS Δ | Free after | Output / source |
|------|------|------:|-----:|------:|-----------:|-----------------|
| 256×256 | warning | **5.0 s** | 5.1 s | −10 MB | 2.82 GB | OK, alpha OK |
| 384×384 | warning | **7.5 s** | 7.6 s | +96 MB | 2.71 GB | OK |
| 512×512 | warning | **21.2 s** | 21.3 s | +112 MB | 2.64 GB | OK |
| 640×640 | accepted | **18.7 s** | 18.7 s | +125 MB | 2.47 GB | OK |
| 768×768 | accepted | **45.6 s** | 45.7 s | +212 MB | 2.36 GB | OK |
| 1024×1024 | accepted | **109.4 s** | 109.5 s | +164 MB | 2.50 GB | OK |

Notes:

- No NaN/Inf gate failures; Worker remained stable through **1024²**.
- 640² faster than 512² once is consistent with WASM cache / OS noise — treat times as **±20%** order-of-magnitude.
- Estimated activation budget (`estimateNafnetMemory`) scales ~linearly with pixels (256² ≈ 17.5 MB → 1024² ≈ 280 MB class); measured RSS deltas are higher due to ORT/WASM heaps.

---

## 4. Realistic aspect ratios (synthetic)

| Size | Gate | Infer | Wall | Free after |
|------|------|------:|-----:|-----------:|
| 640×480 | warning | **13.2 s** | 13.3 s | 2.53 GB |
| 800×600 | accepted | **19.9 s** | 20.0 s | 2.36 GB |
| 1024×768 | accepted | **78.7 s** | 78.9 s | **1.75 GB** |

**1024×768** completed but pushed free RAM under **2 GB** — viable for offline/research, risky alongside browser UI + optional Upscale session.

---

## 5. Quality evaluation (native fixtures, not resized)

| Case | Expect | Result | Infer | clip% |
|------|--------|--------|------:|------:|
| `realish_img104_shake` 256² | accept | **ACCEPT** | 5.4 s | 1.06 |
| `photo_img1_motion` 256² | accept | **ACCEPT** | 6.9 s | 0.05 |
| `real_img0_as_is` 256² | reject | **NAFNET_QUALITY_REJECTED** | 5.4 s | 97.9 |
| `real_img13_as_is` 256² | reject | **NAFNET_QUALITY_REJECTED** | 5.9 s | 95.3 |
| `perf_512` 512² native | any | **ACCEPT** | 23.4 s | 0.00 |

**Gates remain effective** at the existing 256² reference set (no regression vs Stage 5.2D expectations). Rejected cases still publish `image: null`.

### Odd sizes + RGBA

| Case | Result | Infer |
|------|--------|------:|
| 255×255 (odd, pad×16) | ACCEPT (warning) | 5.7 s |
| 320×241 | ACCEPT (warning) | 4.7 s |
| 384×384 reference | ACCEPT (warning) | 8.2 s |
| 128×96 variable alpha | ACCEPT; **alpha preserved** | 0.6 s |

---

## 6. Conclusions

### 1) Largest reliably supported full-frame dimensions

On this Ryzen 7 3700U Node WASM Worker run:

- **Stability ceiling measured:** **1024×1024** and **1024×768** completed without worker crash, with finite outputs and intact sources.
- **Practical interactive ceiling:** about **512×512** to **640×640** (≈19–21 s inference).
- **Stretch interactive:** **768×768** (~46 s) — long but finished under a 2-minute hard budget.
- **Not interactive:** **1024²** (~109 s) / **1024×768** (~79 s).

### 2) Expected processing time (order of magnitude, this host)

| Class | Typical inference |
|-------|------------------:|
| 256² | ~5–7 s |
| 384² | ~7–8 s |
| 512² | ~21–24 s |
| 640² / 640×480 | ~13–19 s |
| 768² | ~45–50 s |
| 1024² | ~100–110 s |
| Session INIT | ~3.5–4.5 s (once per Worker lifetime) |

### 3) Memory risks

- Model + ORT load alone ≈ **+280 MB** RSS.
- Large full-frame runs add **~100–200 MB** RSS swings; system free RAM fell to **~1.7 GB**.
- Concurrent AI Upscale + NAFNet + Chromium on ≤4 GB free is a **real OOM risk**.
- Prefer dispose/idle release of the unused model; never co-init eagerly.

### 4) Quality results

- Known motion successes still **accept**; catastrophic `real_img0` / `real_img13` still **reject**.
- Synthetic large frames often **accept** or soft-**warning** — gates do not explode solely due to size on these patterns.
- Size increase does **not** remove the need for gates; numerical safety ≠ visual success on arbitrary photos.

### 5) Recommended production limit

**Keep the current production hard max at 384×384 for now as the shipping default**, and treat a raise as an explicit product decision:

| Option | Recommendation |
|--------|----------------|
| **Conservative (default ship)** | **Remain at 384×384** — proven UX (~8 s), lowest memory pressure with Upscale coexistence |
| **Cautious raise (approved follow-up)** | **512×512** hard max (side **and** area) — measured stable ~21 s; soft-warn above 384 |
| **Aggressive (not recommended yet)** | 640–768 — workable offline, weak for default UI; 1024 — research/batch only |

**Do not** enable tiling. **Do not** weaken gates. Any limit change should update Engine `isCompatible`, UI copy, Worker protocol `MAX_PIXELS`, and adapter `HARD_MAX` **together** in a dedicated stage after approval.

---

## 7. Production restrictions (confirmed)

This stage did **not**:

- Change the production 384×384 limit  
- Modify UI or Engine registration  
- Modify model weights or quality-gate thresholds  
- Enable tiling or add another model  
- Change AI Upscale  

---

## 8. Approval checkpoint

**Stage 5.5D benchmark complete.**  

Await approval before any production limit change (suggested next candidate: **512×512** with soft warn above 384).
