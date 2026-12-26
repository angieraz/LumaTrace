# nafnet-gopro-w32 (ONNX) — provenance, license, attribution

## Artifact

| Field | Value |
|---|---|
| File | `nafnet-gopro-w32.onnx` |
| Size | 68,893,222 bytes |
| SHA-256 | `4edd6e10a26559920be49f9ff6830ef4a519bc452bf89dec0cda58aa3b497936` |
| Format | ONNX, IR 8, opset 17, fp32, producer PyTorch |
| Architecture | NAFNet width=32, enc `[1,1,1,28]`, middle=1, dec `[1,1,1,1]` (plain `NAFNet`, not `NAFNetLocal`) |
| Input | `input` float32 `[1, 3, height, width]`, NCHW, RGB in [0, 1], dynamic H/W |
| Output | `output` float32 `[1, 3, height, width]` (same spatial size); residual add in-graph; not clipped — clamp at the consumer |
| Operators | Add, Constant, Conv, DepthToSpace, Div, Gather, GlobalAveragePool, Mul, Pow, ReduceMean, Shape, Slice, Sqrt, Sub (2323 nodes) |
| Padding | **Caller must pad H and W to multiples of 16** (four encoder stages). Crop after inference. |

## Upstream weights (original pretrained)

| Field | Value |
|---|---|
| Project | [megvii-research/NAFNet](https://github.com/megvii-research/NAFNet) |
| Repo HEAD used for docs/arch cross-check | `2b4af71ebe098a92a75910c233a3965a3e93ede4` (2024-03-28) |
| Architecture file revision | `basicsr/models/archs/NAFNet_arch.py` @ `35d0eb9b3752511ca258cd942734a3083b3ef74d` (2022-08-02) |
| Official listing | `docs/GoPro.md` — **NAFNet-GoPro-width32** Google Drive id `1Fr2QadtDCEXg6iwWX8OzeZLbHOx2t5Bj` |
| Obtained bytes | Hugging Face mirror `https://huggingface.co/nyanko7/nafnet-models/resolve/main/NAFNet-GoPro-width32.pth` (TLS via Windows Schannel / curl; Python `requests` CA store failed on this machine — TLS was **not** disabled) |
| `.pth` size | 68,671,121 bytes |
| `.pth` SHA-256 | `19394e6155d12ef6371d1d57496f87f0ec88f92bdffa27c0792690722d5d1a5c` |
| Checkpoint | `{'params': …}` — 664 tensors; `strict=True` load into GoPro width32 layout |

Direct Google Drive `uc?export=download` via curl returned an HTML interstitial (not the weights). Provenance therefore rests on: official Drive ID documented upstream + SHA-256 of the obtained `.pth` + architecture key match.

## Export provenance

| Field | Value |
|---|---|
| Script | `export_nafnet.py` + `nafnet_arch.py` (this directory / `scripts/nafnet/`) |
| Tooling | PyTorch 2.9.0+cpu, `torch.onnx.export` (TorchScript exporter, `dynamo=False`), opset 17, constant folding on |
| LayerNorm | Export-safe channel-wise LN (same math as upstream `LayerNormFunction`; max abs vs autograd path = 0 on probe) |
| Internal pad | Omitted from graph so H/W stay dynamic; pad externally to ×16 |

## Third-party ONNX (not vendored)

OpenCV Zoo / HF `opencv/deblurring_nafnet` `deblurring_nafnet_2025may.onnx`:

- SHA-256 `07263f416febecce10193dd648e950b22e397cf521eedab1a114ef77b2bc9587`, 91,736,251 bytes
- Opset **21**, contains `QuantizeLinear` / `DequantizeLinear` (not a plain fp32 twin of this export)
- README points to Drive id `14D4V4raNYIOhETfcuuLI3bGLB-OYIv6X` — **not** the official GoPro-width32 id `1Fr2QadtDCEXg6iwWX8OzeZLbHOx2t5Bj`
- Runtime compare against our export failed (Pad/`edge` on zero-size dims in their AdaptiveAvgPool path)

**Do not treat the OpenCV ONNX as a drop-in substitute for official GoPro-width32.**

## Verification (Stage 5.2A)

PyTorch (export-safe NAFNet + official `params`) vs ORT CPU on this ONNX — deterministic RGB `[0,1]` NCHW inputs:

| Shape | max \|Δ\| | mean \|Δ\| |
|---|---|---|
| 64×64 | 1.05e-5 | 9.8e-7 |
| 128×128 | 1.26e-4 | 1.4e-5 |
| 256×256 | 4.55e-5 | 6.5e-6 |
| 100×80 (pad→112×80) | 8.01e-5 | 5.8e-6 |
| 255×255 (pad→256×256) | 1.03e-4 | 1.5e-5 |

Threshold: max abs &lt; **5e-4** → **pass**. Full machine JSON: `verify.json`.

## License

MIT (megvii-model) + Apache-2.0 BasicSR notice — full text in `LICENSE`. Redistribution requires retaining copyright and permission notices.

## Attribution

Liangyu Chen et al. / megvii-model — NAFNet (Simple Baselines for Image Restoration).  
https://github.com/megvii-research/NAFNet

ONNX re-export performed for LumaTrace Stage 5.2A from the official GoPro-width32 pretrained weights; no Worker/UI registration in this stage.
