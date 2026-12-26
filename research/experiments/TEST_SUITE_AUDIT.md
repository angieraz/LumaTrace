# Test suite audit for Chapter 4

**Date of this audit:** 2026-12-20  
**Host Node.js:** v24.21.0  
**Scope:** Collect verified counts and outcomes for the eight required npm suites.  
**Not modified:** production code, test logic, experiment results, `CHAPTER_4_TABLES.md`, coursework DOCX.

Historical reports were searched first. Those records do not contain a complete set of total / passed / failed / skipped / exit-code fields for the current tree, so each required suite was rerun individually. Previously documented results are listed separately from the 2026-12-20 executions.

Skipped counts are recorded as **not reported** because none of these runners print a skip total. No skip lines appeared in the captured output.

## Summary of verified results (executed 2026-12-20)

| Suite | Date | Total | Passed | Failed | Skipped | Exit code | Outcome | Evidence |
| --- | --- | ---: | ---: | ---: | --- | ---: | --- | --- |
| `npm test` | 2026-12-20 | 122 | 122 | 0 | not reported | 0 | PASS | captured run; runner line `Results: 122 passed, 0 failed` |
| `npm run test:browser` | 2026-12-20 | 35 | 35 | 0 | not reported | 0 | PASS | captured run; 35 `✓` lines; `Browser smoke test passed.` |
| `npm run test:sr` | 2026-12-20 | 173 | 173 | 0 | not reported | 0 | PASS | captured run; stage lines 29+46+56+24+18 |
| `npm run test:sr:browser` | 2026-12-20 | 15 | 15 | 0 | not reported | 0 | PASS | captured JSON; 15 named steps, `"status": "ok"` |
| `npm run test:nafnet` | 2026-12-20 | 23 | 23 | 0 | not reported | 0 | PASS | captured run; model `8 passed, 0 failed` + 15 WASM `✓` lines; `Node WASM: PASS (0 failed)` |
| `npm run test:nafnet:safe` | 2026-12-20 | 29 | 29 | 0 | not reported | 0 | PASS | captured run; `Adapter: 17 passed, 0 failed`; `Worker: 12 passed, 0 failed` |
| `npm run test:nafnet:engine` | 2026-12-20 | 5 | 4 | 1 | not reported | 1 | FAIL | captured run; `4 passed, 1 failed` |
| `npm run test:nafnet:ui` | 2026-12-20 | 3 named checks | 3 | 0 | not reported | 0 | PASS | captured run; 3 `✓` lines; `NAFNet UI browser verification PASSED` |

`npm run test:nafnet:engine` is **not** reported as passed.

## Script commands

From `package.json`:

| Script | Command |
| --- | --- |
| `npm test` | `node tests/run-tests.mjs` |
| `npm run test:browser` | `node tests/browser-smoke.mjs` |
| `npm run test:sr` | `node scripts/verify-super-resolution.mjs && node scripts/verify-super-resolution-adapter.mjs && node scripts/verify-super-resolution-worker.mjs && node scripts/verify-super-resolution-tiling.mjs && node scripts/verify-super-resolution-engine.mjs` |
| `npm run test:sr:browser` | `node scripts/run-sr-worker-browser.mjs` |
| `npm run test:nafnet` | `node tests/nafnet-model-verify.mjs && node scripts/nafnet/verify-nafnet-wasm.mjs` |
| `npm run test:nafnet:safe` | `node scripts/nafnet/verify-nafnet-adapter.mjs && node scripts/nafnet/verify-nafnet-worker.mjs` |
| `npm run test:nafnet:engine` | `node scripts/nafnet/verify-nafnet-engine.mjs` |
| `npm run test:nafnet:ui` | `node scripts/nafnet/run-nafnet-ui-browser.mjs` |

## Why suites were rerun

Saved evidence contained historical PASS/FAIL notes, but not a complete current record of total, passed, failed, skipped, and exit code for every suite. No saved `.log` files or HTML test reports were found. The HTML files under `tests/` are harness pages, not result reports.

Reruns were judged safe:

- Suites read production files and vendored models; they do not edit production code or test logic.
- They do not write under `research/experiments/E1`–`E7`.
- `test:browser` rewrites `tests/fixtures/sample.png`, which is the smoke-test fixture.
- `test:sr:browser` writes photo artifacts under the OS temp directory `lumatrace-sr-browser`.
- Playwright `1.49.1` and Chromium were already present, so the smoke test did not need to install packages.

Each suite was executed once. The failed engine suite was not rerun.

## Previously documented results

These are historical notes only. They are not substituted for the 2026-12-20 executions. Where a field was not written in the source report, it is marked unavailable.

| Suite | Documented date | Documented result | Unavailable fields | Source |
| --- | --- | --- | --- | --- |
| `npm test` | 2026-12-08 | 65 passed, 0 failed | total, skipped, exit code | `docs/research/NAFNET_WASM_VERIFICATION.md` |
| `npm test` | 2026-12-08 | 76 passed, 0 failed | total, skipped, exit code | `docs/research/NAFNET_ENGINE_INTEGRATION.md` |
| `npm test` | 2026-12-08 | 78 passed, 0 failed | total, skipped, exit code | `docs/research/NAFNET_1024_PRODUCTION_INTEGRATION.md` |
| `npm test` | 2026-12-08 | 78 passed | failed, total, skipped, exit code | `docs/research/RESTORMER_DPDD_VERIFICATION.md` |
| `npm test` | 2026-12-09 | 78 passed, 0 failed | total, skipped, exit code | `docs/research/NAFNET_UI_INTEGRATION.md` |
| `npm test` | 2026-12-16 | 122 passed, 0 failed | total, skipped, exit code | `research/IMPLEMENTATION_REPORT.md` |
| `npm test` | 2026-12-08 | “(run in suite)” | all counts and exit code | `docs/research/NAFNET_SAFE_WORKER_INTEGRATION.md` |
| `npm run test:browser` | 2026-12-08 | PASS | total, passed, failed, skipped, exit code | `docs/research/NAFNET_1024_PRODUCTION_INTEGRATION.md` |
| `npm run test:browser` | 2026-12-09 | PASS | total, passed, failed, skipped, exit code | `docs/research/NAFNET_UI_INTEGRATION.md` |
| `npm run test:sr` | 2026-12-08 | all SR stages passed | counts, skipped, exit code | `docs/research/NAFNET_WASM_VERIFICATION.md` |
| `npm run test:sr` | 2026-12-08 | PASS | counts, skipped, exit code | `docs/research/NAFNET_ENGINE_INTEGRATION.md` |
| `npm run test:sr` | 2026-12-08 | PASS — worker 56/0, tiling 24/0, engine 18/0 | verify/adapter counts, skipped, exit code | `docs/research/NAFNET_1024_PRODUCTION_INTEGRATION.md` |
| `npm run test:sr` | 2026-12-09 | PASS — verify 29/0, adapter 46/0, worker 56/0, tiling 24/0, engine 18/0 | skipped, exit code | `docs/research/NAFNET_UI_INTEGRATION.md` |
| `npm run test:sr:browser` | 2026-12-08 | PASS, exit 0 | total, passed, failed, skipped | `docs/research/NAFNET_1024_PRODUCTION_INTEGRATION.md` |
| `npm run test:sr:browser` | 2026-12-08 | PASS | counts, skipped, exit code | `docs/research/NAFNET_ENGINE_INTEGRATION.md` |
| `npm run test:sr:browser` | 2026-12-09 | PASS | counts, skipped, exit code | `docs/research/NAFNET_UI_INTEGRATION.md` |
| `npm run test:nafnet` | 2026-12-08 | PASS | counts, skipped, exit code | `docs/research/NAFNET_WASM_VERIFICATION.md`, `NAFNET_ENGINE_INTEGRATION.md`, `NAFNET_1024_PRODUCTION_INTEGRATION.md` |
| `npm run test:nafnet` | 2026-12-09 | PASS — model pin 8/0 + Node WASM | WASM passed count, skipped, exit code | `docs/research/NAFNET_UI_INTEGRATION.md` |
| `npm run test:nafnet:safe` | 2026-12-08 | PASS (adapter 16 + worker 12) | skipped, exit code | `docs/research/NAFNET_ENGINE_INTEGRATION.md` |
| `npm run test:nafnet:safe` | 2026-12-08 | PASS — adapter 17/0, worker 12/0 | skipped, exit code | `docs/research/NAFNET_1024_PRODUCTION_INTEGRATION.md` |
| `npm run test:nafnet:safe` | 2026-12-09 | PASS — adapter 17/0, worker 12/0 | skipped, exit code | `docs/research/NAFNET_UI_INTEGRATION.md` |
| `npm run test:nafnet:engine` | 2026-12-08 | 5 passed, 0 failed | total, skipped, exit code | `docs/research/NAFNET_ENGINE_INTEGRATION.md` |
| `npm run test:nafnet:ui` | 2026-12-09 | PASS — `photo_img1_motion.png` 256×256 → 256×256 in 7.7 s | total, passed, failed, skipped, exit code | `docs/research/NAFNET_UI_INTEGRATION.md` |

The latest previously documented `npm test` count was 122 passed, 0 failed on 2026-12-16. The 2026-12-20 rerun recorded the same passed/failed counts.

The latest previously documented `test:nafnet:engine` result was 5 passed, 0 failed on 2026-12-08. The 2026-12-20 rerun recorded 4 passed, 1 failed.

## Newly executed results

### `npm test`

- Start: 2026-12-20T14:40:39+02:00
- End: 2026-12-20T14:40:42+02:00
- Printed result: `Results: 122 passed, 0 failed` / `All tests passed.`
- Exit code: 0
- Check lines counted from captured output: 122 `✓`, 0 `✗`

### `npm run test:browser`

- Start: 2026-12-20T14:41:43+02:00
- End: 2026-12-20T14:42:08+02:00
- Printed result: `Browser smoke test passed.`
- Exit code: 0
- Check lines counted from captured output: 35 `✓`
- Side effect: `tests/fixtures/sample.png` LastWriteTime became 2026-12-20 14:41:46

### `npm run test:sr`

- Start: 2026-12-20T14:43:34+02:00
- End: 2026-12-20T14:48:11+02:00
- Printed stage results:
  - verify: `Results: 29 passed, 0 failed`
  - adapter: `Results: 46 passed, 0 failed`
  - worker: `Results: 56 passed, 0 failed`
  - tiling: `Results: 24 passed, 0 failed`
  - engine: `Results: 18 passed, 0 failed`
- Combined printed total: 173 passed, 0 failed
- Check lines counted from captured output: 173 `✓`, 0 `✗`
- Exit code: 0

### `npm run test:sr:browser`

- Start: 2026-12-20T14:55:25+02:00
- End: 2026-12-20T14:56:30+02:00
- Printed result: JSON `"status": "ok"`, `"problems": []`
- Named steps counted from captured output: 15
- Failed steps (`"ok": false`): 0
- Node comparison: `differingBytes` 0 for both 32×24 and tiled 72×40
- Exit code: 0

### `npm run test:nafnet`

- Start: 2026-12-20T14:42:22+02:00
- End: 2026-12-20T14:42:37+02:00
- Model verify: `8 passed, 0 failed`
- Node WASM: `Node WASM: PASS (0 failed)`
- Check lines counted from captured output: 23 `✓`
- Exit code: 0

### `npm run test:nafnet:safe`

- Start: 2026-12-20T14:42:44+02:00
- End: 2026-12-20T14:43:26+02:00
- Adapter: `Adapter: 17 passed, 0 failed`
- Worker: `Worker: 12 passed, 0 failed`
- Combined: 29 passed, 0 failed
- Check lines counted from captured output: 29 `✓`
- Exit code: 0

### `npm run test:nafnet:engine`

- Start: 2026-12-20T14:40:59+02:00
- End: 2026-12-20T14:41:00+02:00
- Printed result: `4 passed, 1 failed`
- Exit code: 1
- Failed check: `oversize rejected before worker; cancel and supersede work`
- Observed error:

```text
TypeError: Cannot read properties of undefined (reading 'code')
    at file:///E:/LumaTrace_photo/scripts/nafnet/verify-nafnet-engine.mjs:176:25
```

This suite is recorded as **FAIL**. Production code and test logic were left unchanged.

### `npm run test:nafnet:ui`

- Start: 2026-12-20T14:56:42+02:00
- End: 2026-12-20T14:56:54+02:00
- Named checks printed: 3
- JSON status: `"ok"`
- Fixture: `photo_img1_motion.png`, 256×256 → 256×256
- Wall clock: 8665 ms
- Printed result: `NAFNet UI browser verification PASSED (256x256 → 256x256, wall 8665 ms, meta 8332 ms)`
- Exit code: 0
- The runner does not print a separate passed/failed total beyond those three named checks and the final PASSED line.

## Preservation check

- `research/experiments/CHAPTER_4_TABLES.md` LastWriteTime remained 2026-12-20 00:25:12, before this audit.
- Newest files under `research/experiments/` before this report were from 2026-12-20 00:42:10 or earlier.
- Vendored model files kept their earlier December 2026 timestamps.
- The only project file rewritten by a suite during this audit was the browser-smoke fixture `tests/fixtures/sample.png`.

## Unavailable items

- Historical skip counts: unavailable in every saved report.
- Historical exit codes: unavailable except `test:sr:browser` on 2026-12-08, which recorded exit 0.
- A current PASS for `npm run test:nafnet:engine`: unavailable. The 2026-12-20 execution failed.
