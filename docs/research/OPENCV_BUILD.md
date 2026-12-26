# LumaTrace — OpenCV.js build record (Stage 3.2B)

**Status:** Verified local runtime (browser).  
**Date:** 2026-12-02  
**Scope:** Obtain and verify one production-ready local OpenCV.js build. CLAHE app integration is **not** part of this stage.

---

## 1. Environment constraints (verified)

| Tool | Available? |
| --- | --- |
| Docker | **No** |
| Emscripten (`emcc`) | **No** |
| CMake | **No** |
| Python | Yes (3.11) |
| Node.js | Yes (v20) |

**Consequence:** A from-source custom OpenCV.js build was **not practical** on this machine. Stage 3.2B used a **reproducible prebuilt** artifact from a pinned public release instead of inventing a placeholder.

---

## 2. Previous candidates (Stage 3.2 / 3.2A)

| File | Size (bytes) | SHA-256 | Provenance | Runtime |
| --- | --- | --- | --- | --- |
| `opencv.js` (old) | 10,378,211 | `E9AA95159522347410ABA2321A72B19A71764DE737B29030A341439AB60EA724` | `docs.opencv.org/4.10.0/opencv.js` | Init **not** verified (hangs) |
| `opencv-4x.js` | 10,964,323 | `63366510248ADF3A7EDDF3E793DD825404EFB7DF3749F4D6F8557C7FA4CA8AA0` | `docs.opencv.org/4.x/opencv.js` | Not verified |
| `opencv-jsdelivr.js` / `opencv-unpkg.js` | 10,378,215 | `19B46167B59EFBEF9CC3836264B0B657110833E4B1DF84282004B8B3141C048D` | npm package mirrors of similar 4.10-era single-file | Not verified |

These duplicates were removed after the canonical build passed runtime verification.

---

## 3. Selected strategy

**Priority 1 (custom source build):** blocked — Docker/Emscripten/CMake missing.  
**Priority 2 (pinned prebuilt):** adopted.

### Artifact

| Field | Value |
| --- | --- |
| OpenCV version | **5.0.0** |
| Distributor release | TechStark/opencv-js **`opencv-js-5.0.0-build8`** |
| Download URL | https://github.com/TechStark/opencv-js/releases/download/opencv-js-5.0.0-build8/opencv-js-5.0.0-build8.zip |
| Release page | https://github.com/TechStark/opencv-js/releases/tag/opencv-js-5.0.0-build8 |
| Toolchain (release notes) | Emscripten **4.0.20**, CMake option `-DCMAKE_CXX_STANDARD=17` |
| Configuration | **split-files** (JS + separate WASM), **non-threaded** (no pthreads / no SharedArrayBuffer requirement) |
| License | Apache-2.0 (`vendor/opencv/LICENSE`) |

### Canonical files (vendored)

| File | Size (bytes) | SHA-256 |
| --- | --- | --- |
| `vendor/opencv/opencv.js` | 128,468 | `37E44EA4DD267F4D593C78491D0DF5764FB9E764BAE818C2336357C18D06E052` |
| `vendor/opencv/opencv_js.wasm` | 11,958,134 | `3D08352E7651F12C6B3BB32322052C9EE81955E6FCBABEF1FF837C8FC3DB7ADA` |

Runtime serves these **locally** via `scripts/dev-server.mjs` (no CDN).

---

## 4. Whitelist verification (pinned OpenCV 5.0.0)

Inspected official file:

https://raw.githubusercontent.com/opencv/opencv/5.0.0/platforms/js/opencv_js.config.py

**Required LumaTrace roadmap symbols present in that whitelist:**

| Symbol | In 5.0.0 `opencv_js.config.py`? |
| --- | --- |
| `createCLAHE` | Yes (imgproc) |
| `CLAHE` methods (`apply`, getters/setters) | Yes |
| `bilateralFilter` | Yes |
| `medianBlur` | Yes |
| `GaussianBlur` | Yes |
| `addWeighted` | Yes (core) |
| `cvtColor` | Yes |
| `split` / `merge` | Yes (core) |
| `LUT` | Yes (core) |

**No custom whitelist edits were made** (no local rebuild).

### Runtime API note (important)

On this TechStark **5.0.0-build8** artifact, browser runtime exposes:

- `cv.CLAHE` (**function / constructor**) — **verified**
- `cv.createCLAHE` — **undefined**

CLAHE is usable as:

```js
const clahe = new cv.CLAHE(2.0, new cv.Size(8, 8));
clahe.apply(src, dst);
clahe.delete();
```

Future LumaTrace CLAHE integration must call the **constructor API** for this build (or feature-detect `createCLAHE` then `CLAHE`).

---

## 5. Build instructions (reproducibility)

### A. Re-obtain the same prebuilt (what this project used)

```bash
# download
curl -L -o opencv-js-5.0.0-build8.zip \
  https://github.com/TechStark/opencv-js/releases/download/opencv-js-5.0.0-build8/opencv-js-5.0.0-build8.zip

# extract and install canonical pair
# copy opencv.js          -> vendor/opencv/opencv.js
# copy opencv_js.wasm     -> vendor/opencv/opencv_js.wasm
```

Verify hashes against the table above.

### B. Custom from-source build (recommended when Docker/Emscripten exist)

When tooling is available, prefer building OpenCV **5.0.0** (or a later pinned tag) with:

```bash
# conceptual outline — requires Emscripten + CMake + Python
git clone --branch 5.0.0 --depth 1 https://github.com/opencv/opencv.git
# optional: edit platforms/js/opencv_js.config.py (smallest possible whitelist)
emcmake python ./opencv/platforms/js/build_js.py build_js --build_wasm --disable_single_file
# do NOT pass --threads for LumaTrace Stage 3
```

Expected outputs (names may vary slightly by script): JS glue + `opencv_js.wasm`.

Document any whitelist trimming in this file before replacing vendored binaries.

---

## 6. Initialization contract

Implemented in `core/opencv/opencv-loader.js`:

1. Inject `<script src="/vendor/opencv/opencv.js">` once.
2. Read `window.cv`.
3. If `cv` is thenable → `await cv` (this TechStark build returns an **async factory / Promise**).
4. Else if `cv.Mat` already exists → ready.
5. Else register `onRuntimeInitialized` (classic path).
6. Hard timeout default: **30s**.
7. Singleton: repeated `ensureOpenCv()` reuses the same resolved instance.

`opencv_js.wasm` is resolved via Emscripten `locateFile("opencv_js.wasm")` next to the script URL (`/vendor/opencv/`).

Dev server MIME: `.wasm` → `application/wasm` (required for reliable streaming instantiation).

---

## 7. Runtime verification results

Command:

```bash
node scripts/verify-opencv-runtime.mjs
```

Page: `tests/opencv-runtime-verify.html`

**Actual result (2026-12-02):** `status: ok`

| Check | Result |
| --- | --- |
| Init time | **~623 ms** |
| `ensureOpenCv` reuse | same instance |
| `cv.Mat` | function |
| `cv.bilateralFilter` | function |
| `cv.medianBlur` | function |
| `cv.GaussianBlur` | function |
| `cv.cvtColor` | function |
| `cv.split` / `cv.merge` | function |
| `cv.addWeighted` | function |
| `cv.LUT` | function |
| `cv.createCLAHE` | **undefined** |
| `cv.CLAHE` | function |
| Create 32×32 synthetic gray `Mat` | ok |
| `new cv.CLAHE(2, Size(8,8)).apply(...)` | ok (output 32×32) |
| `GaussianBlur` smoke | ok |
| Temp object `delete()` | ok |
| Page errors / failed requests | none |

---

## 8. License and attribution

- Apache License 2.0 text: `vendor/opencv/LICENSE`
- Short attribution: `vendor/opencv/ATTRIBUTION.md`
- NOTICE: included when available from upstream tag `5.0.0`

---

## 9. Remaining limitations

- Not a locally compiled custom whitelist build (tooling absent).
- Artifact still includes a broad default module set (~12 MB WASM).
- `createCLAHE` factory missing; use `new cv.CLAHE(...)`.
- Loader is browser-oriented; Node unit tests do not yet boot WASM by default.
- Application UI / CLAHE method registration **not** implemented in 3.2B.

---

## 10. Next stage (out of scope here)

Stage 3.2 / 3.3 implementation: ImageFrame ↔ `cv.Mat` adapter, register `clahe` method using `new cv.CLAHE`, UI controls, keep loading offline via `ensureOpenCv()`.
