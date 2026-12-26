# E4 pilot

One representative `soft1_5` input through all three verified Unsharp Mask configurations.

- Input: `Aerial_view_of_a_forest_road_(Unsplash)__soft1_5.png` → pristine `Aerial_view_of_a_forest_road_(Unsplash).png`
- Configs: `usm_a1_t2`, `usm_a2_t2`, `usm_a2_t0`
- Result: **3/3 ok**, 1 baseline ok, 0 failed
- Live UI dump: `readiness_ui.json` (Unsharp present, Laplacian absent)
- Exports 1024×1024 PNG; none identical to the degraded baseline
- All three configs increased PSNR vs the unprocessed `soft1_5` baseline on this image

The full 10-image matrix lives in the parent `E4/` directory, not here.
