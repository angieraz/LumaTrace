# ONNX Runtime Web 1.31.1 — vendored runtime assets

Served locally; no CDN at runtime. Copied unmodified from the npm package `dist/` folder.

| Field | Value |
|---|---|
| Package | `onnxruntime-web@1.31.1` (MIT, Microsoft Corporation) |
| Tarball | https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz |
| Tarball integrity | `sha512-5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw==` (matches registry) |
| License | `LICENSE` (MIT), from https://github.com/microsoft/onnxruntime tag `v1.31.1` |

| File | Bytes | SHA-256 |
|---|---|---|
| `ort.wasm.min.mjs` | 53,725 | `c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234` |
| `ort-wasm-simd-threaded.mjs` | 24,738 | `30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3` |
| `ort-wasm-simd-threaded.wasm` | 14,848,852 | `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d` |

Only the WASM execution provider is vendored. The WebGPU build (`ort.webgpu.min.mjs` +
`ort-wasm-simd-threaded.asyncify.{mjs,wasm}`, ~28.7 MB) is not included because WebGPU has not been
verified. Multi-threaded WASM in browsers requires COOP/COEP headers; without them ORT runs single-threaded.
