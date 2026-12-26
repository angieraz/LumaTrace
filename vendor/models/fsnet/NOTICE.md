# fsnet — provenance, license, attribution

Research artifact only. Not registered in the LumaTrace production engine.

## Artifact (original pretrained, unmodified)

| Field | Value |
|---|---|
| File | `gopro.pkl` |
| Size | 53,531,557 bytes |
| SHA-256 | `565efc0c9691efd28ac07a10f6540321e7b1db1301e940ee1306f59c156fa876` |
| Format | PyTorch `{'model': state_dict}` float32 |
| Architecture | Official `Motion_deblurring` FSNet (`num_res=16`, `base_channel=32`) |
| Tensors | 1012 |
| Parameters | 13,278,965 (~13.28 M) |
| Task | **GoPro motion deblurring** — not defocus, not RSBlur, not dehaze |
| Input | float32 NCHW RGB in **[0, 1]** |
| Output | list of 3 tensors (1/4, 1/2, full resolution); consumer uses index **2**, then crop |
| Padding | Caller **reflect-pads** H/W to multiples of **8**, then crops (official `eval.py`) |

## Upstream

| Field | Value |
|---|---|
| Project | [c-yn/FSNet](https://github.com/c-yn/FSNet) |
| Paper | Cui, Ren, Cao, Knoll, *Image Restoration via Frequency Selection*, IEEE TPAMI 2023 |
| Repo commit pin | `07962e1c7929106b3e6b25be87c67e0a6e0c86cf` |
| Arch files | `Motion_deblurring/models/FSNet.py`, `layers.py` (copies in this folder and `scripts/fsnet/`) |
| Official checkpoint folder | https://drive.google.com/drive/folders/1bZb9L660t4jL2wAqr23iTg6eyAnCuUBt?usp=sharing |
| This file | Drive `models/gopro.pkl`, id `1UtkaS3uifxgwudXzvbtTSEsUZtJOmt2I` |
| Direct view URL | https://drive.google.com/file/d/1UtkaS3uifxgwudXzvbtTSEsUZtJOmt2I/view |

## License (code vs weights)

- Repository `LICENSE` is **MIT**, Copyright (c) 2023 Yuning Cui. Copy stored here as `LICENSE`.
- **No separate weights terms of use** were found on GitHub or in the Drive folder.
- The author published `gopro.pkl` in the official “Results Download” folder linked from the README. This is not legal advice. Research redistribution keeps MIT `LICENSE` + this NOTICE + paper citation.

## Missing: official defocus / DPDD weights

The paper/README reports DPDD single PSNR 26.22. That **does not** mean a checkpoint is published.

- GitHub tree has `Motion_deblurring`, `Dehazing`, `Desnowing` — **no Defocus directory**.
- Official Drive `models/` listing (2026-12-08): CSD, dense, **gopro**, haze4k, ITS, NH-HAZE, NHR, OTS, **rsblur**, Snow100K — **no dpdd / defocus pkl**.
- Drive `results/DPDD.zip` is a **visual-results** archive, not a `state_dict`.
- GitHub issue [#10](https://github.com/c-yn/FSNet/issues/10) (“code of defocus deblur”) has **zero comments**.

Do **not** substitute ConvIR `dpdd-large.pkl` or Restormer DPDD weights.

## Attribution

```
@article{cui2023image,
  title={Image Restoration Via Frequency Selection},
  author={Cui, Yuning and Ren, Wenqi and Cao, Xiaochun and Knoll, Alois},
  journal={IEEE Transactions on Pattern Analysis and Machine Intelligence},
  year={2023}
}
```

Copyright (c) 2023 Yuning Cui — MIT License (see `LICENSE`).
