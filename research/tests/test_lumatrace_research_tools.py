"""Unit tests for research/lumatrace_research_tools.py (synthetic fixtures only)."""
from __future__ import annotations

import csv
import json
import math
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import lumatrace_research_tools as lrt  # noqa: E402


def save_rgb(path: Path, arr: np.ndarray) -> None:
    Image.fromarray(arr, mode="RGB").save(path, format="PNG")


def save_rgba(path: Path, arr: np.ndarray) -> None:
    Image.fromarray(arr, mode="RGBA").save(path, format="PNG")


def solid(h: int, w: int, rgb: tuple[int, int, int]) -> np.ndarray:
    a = np.zeros((h, w, 3), dtype=np.uint8)
    a[...] = rgb
    return a


class TestMetrics(unittest.TestCase):
    def test_psnr_known_fixture(self) -> None:
        a = np.zeros((2, 2, 3), dtype=np.uint8)
        b = np.ones((2, 2, 3), dtype=np.uint8)
        psnr = lrt.psnr_db(a, b)
        expected = 10.0 * math.log10((255.0 * 255.0) / 1.0)
        self.assertAlmostEqual(psnr, expected, places=9)

    def test_psnr_identical_is_inf(self) -> None:
        a = solid(8, 8, (40, 80, 120))
        self.assertTrue(math.isinf(lrt.psnr_db(a, a)))

    def test_ssim_identical_is_one(self) -> None:
        rng = np.random.default_rng(0)
        a = rng.integers(0, 256, size=(32, 32, 3), dtype=np.uint8)
        s = lrt.ssim_index(a, a)
        self.assertGreater(s, 0.999)
        self.assertLessEqual(s, 1.0 + 1e-9)

    def test_ssim_grayscale(self) -> None:
        a = np.arange(64, dtype=np.uint8).reshape(8, 8)
        self.assertGreater(lrt.ssim_index(a, a), 0.999)

    def test_metrics_reject_shape_mismatch(self) -> None:
        a = solid(8, 8, (1, 2, 3))
        b = solid(8, 16, (1, 2, 3))
        with self.assertRaises(ValueError):
            lrt.psnr_db(a, b)
        with self.assertRaises(ValueError):
            lrt.ssim_index(a, b)

    def test_rms_contrast_uniform_is_zero(self) -> None:
        a = solid(16, 16, (40, 80, 120))
        self.assertAlmostEqual(lrt.rms_contrast(a) or 0.0, 0.0, places=12)

    def test_rms_contrast_matches_population_std(self) -> None:
        rng = np.random.default_rng(1)
        a = rng.integers(0, 256, size=(32, 32, 3), dtype=np.uint8)
        y = 0.299 * a[:, :, 0] + 0.587 * a[:, :, 1] + 0.114 * a[:, :, 2]
        expected = float(y.astype(np.float64).std(ddof=0) / 255.0)
        self.assertAlmostEqual(lrt.rms_contrast(a), expected, places=12)

    def test_tenengrad_uniform_is_zero(self) -> None:
        gray = np.full((32, 32, 3), 128, dtype=np.uint8)
        self.assertAlmostEqual(lrt.tenengrad_energy(gray) or 0.0, 0.0, places=12)

    def test_immerkaer_uniform_and_ramp_near_zero(self) -> None:
        gray = np.full((32, 32, 3), 128, dtype=np.uint8)
        self.assertAlmostEqual(lrt.immerkaer_sigma(gray) or 0.0, 0.0, places=12)
        ramp = np.zeros((32, 32, 3), dtype=np.uint8)
        for x in range(32):
            ramp[:, x, :] = min(255, x * 8)
        self.assertLess(lrt.immerkaer_sigma(ramp) or 0.0, 1e-9)

    def test_clipping_thresholds(self) -> None:
        black = solid(8, 8, (0, 0, 0))
        stats = lrt.clipping_stats(black)
        self.assertEqual(stats["near_black_pct"], 100.0)
        self.assertEqual(stats["near_white_pct"], 0.0)
        white = solid(8, 8, (255, 255, 255))
        stats_w = lrt.clipping_stats(white)
        self.assertEqual(stats_w["near_white_pct"], 100.0)
        self.assertEqual(stats_w["near_black_pct"], 0.0)


class TestDegradations(unittest.TestCase):
    def test_brightness_minus_30_and_50(self) -> None:
        rgb = np.full((4, 4, 3), 200, dtype=np.float64)
        d30 = lrt.degrade_brightness(rgb, 30)
        d50 = lrt.degrade_brightness(rgb, 50)
        np.testing.assert_allclose(d30, 140.0)
        np.testing.assert_allclose(d50, 100.0)

    def test_gaussian_noise_changes_pixels_and_uses_sigma(self) -> None:
        rgb = np.full((32, 32, 3), 128.0)
        a = lrt.degrade_gaussian_noise(rgb, 10, np.random.default_rng(1))
        b = lrt.degrade_gaussian_noise(rgb, 25, np.random.default_rng(1))
        self.assertGreater(np.std(b), np.std(a))
        self.assertFalse(np.allclose(a, rgb))

    def test_salt_pepper_density_approximately(self) -> None:
        rgb = np.full((80, 80, 3), 128, dtype=np.float64)
        out = lrt.degrade_salt_pepper(rgb, 5, np.random.default_rng(7))
        extreme = np.all((out == 0) | (out == 255), axis=2)
        frac = float(np.mean(extreme))
        self.assertGreater(frac, 0.02)
        self.assertLess(frac, 0.09)

    def test_motion_and_defocus_and_gaussian_blur_spread_impulse(self) -> None:
        img = np.zeros((31, 31), dtype=np.float64)
        img[15, 15] = 255
        motion = lrt.degrade_motion(img, 15, 0)
        defocus = lrt.degrade_defocus(img, 3)
        soft = lrt.degrade_gaussian_blur(img, 1.5)
        self.assertGreater(np.count_nonzero(motion > 1), 5)
        self.assertGreater(np.count_nonzero(defocus > 1), 5)
        self.assertGreater(np.count_nonzero(soft > 1), 5)
        self.assertLess(motion[15, 15], 255)
        self.assertEqual(motion.shape, img.shape)
        self.assertEqual(defocus.shape, img.shape)
        self.assertEqual(soft.shape, img.shape)

    def test_downscale_dimensions_and_bicubic_label(self) -> None:
        rgb = np.arange(16 * 16 * 3, dtype=np.uint8).reshape(16, 16, 3).astype(np.float64)
        small, alpha = lrt.degrade_downscale(rgb, 4, None)
        self.assertEqual(small.shape[0], 4)
        self.assertEqual(small.shape[1], 4)
        self.assertIsNone(alpha)

    def test_originals_not_mutated_in_place(self) -> None:
        rgb = np.full((8, 8, 3), 90.0)
        snap = rgb.copy()
        lrt.degrade_brightness(rgb, 30)
        lrt.degrade_gaussian_blur(rgb, 1.5)
        np.testing.assert_array_equal(rgb, snap)


class TestCliPipeline(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="lrt-"))
        self.raw = self.tmp / "raw"
        self.deg = self.tmp / "degraded"
        self.rest = self.tmp / "restored"
        self.metrics = self.tmp / "metrics"
        self.man = self.tmp / "manifests"
        self.raw.mkdir()
        rgb = np.zeros((32, 32, 3), dtype=np.uint8)
        rgb[:, :16] = (200, 40, 40)
        rgb[:, 16:] = (40, 40, 200)
        rgb[8:24, 8:24] = (20, 180, 80)
        save_rgb(self.raw / "img01.png", rgb)
        rgba = np.zeros((32, 32, 4), dtype=np.uint8)
        rgba[:, :, :3] = rgb
        rgba[:, :, 3] = 255
        rgba[:4, :4, 3] = 0
        save_rgba(self.raw / "img02.png", rgba)

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_degrade_deterministic_and_preserves_sources(self) -> None:
        src_bytes = (self.raw / "img01.png").read_bytes()
        argv = [
            "degrade",
            "--src",
            str(self.raw),
            "--out",
            str(self.deg),
            "--seed",
            "123",
            "--manifest-dir",
            str(self.man),
        ]
        self.assertEqual(lrt.main(argv), 0)
        self.assertEqual((self.raw / "img01.png").read_bytes(), src_bytes)
        first = (self.deg / "img01__noise_g15.png").read_bytes()
        shutil.rmtree(self.deg)
        self.deg.mkdir()
        self.assertEqual(lrt.main(argv), 0)
        second = (self.deg / "img01__noise_g15.png").read_bytes()
        self.assertEqual(first, second)
        man = json.loads((self.man / "degrade_manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(man["seed"], 123)
        self.assertGreater(man["counts"]["degraded"], 10)
        self.assertTrue((self.deg / "img01.png").is_file())
        self.assertEqual((self.deg / "img01.png").read_bytes(), (self.raw / "img01.png").read_bytes())
        # dimensions: non-lr same as source; lr4 is 8×8
        with Image.open(self.deg / "img01__motion15.png") as im:
            self.assertEqual(im.size, (32, 32))
        with Image.open(self.deg / "img01__lr4.png") as im:
            self.assertEqual(im.size, (8, 8))
        with Image.open(self.deg / "img01__lr2.png") as im:
            self.assertEqual(im.size, (16, 16))
        with Image.open(self.deg / "img02__dark30.png") as im:
            self.assertEqual(im.mode, "RGBA")
            alpha = np.array(im)[:, :, 3]
            self.assertEqual(int(alpha[0, 0]), 0)
            self.assertEqual(int(alpha[10, 10]), 255)

    def test_compare_matching_missing_and_incompatible(self) -> None:
        self.assertEqual(
            lrt.main(
                [
                    "degrade",
                    "--src",
                    str(self.raw),
                    "--out",
                    str(self.deg),
                    "--types",
                    "dark,lr",
                    "--seed",
                    "1",
                    "--manifest-dir",
                    str(self.man),
                ]
            ),
            0,
        )
        self.rest.mkdir()
        shutil.copy(self.deg / "img01__dark30.png", self.rest / "img01__dark30.png")
        csv_path = self.metrics / "cmp.csv"
        self.metrics.mkdir()
        self.assertEqual(
            lrt.main(
                [
                    "compare",
                    "--ref",
                    str(self.deg),
                    "--restored",
                    str(self.rest),
                    "--out",
                    str(csv_path),
                ]
            ),
            0,
        )
        with csv_path.open(encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))
        dark = next(r for r in rows if r["restored_file"] == "img01__dark30.png")
        self.assertEqual(dark["status"], "ok")
        self.assertEqual(dark["reference_file"], "img01.png")
        self.assertGreater(float(dark["ssim"]), 0)
        # missing reference
        shutil.copy(self.deg / "img01__dark50.png", self.rest / "orphan__dark50.png")
        self.assertEqual(
            lrt.main(
                [
                    "compare",
                    "--ref",
                    str(self.deg),
                    "--restored",
                    str(self.rest),
                    "--out",
                    str(csv_path),
                ]
            ),
            0,
        )
        with csv_path.open(encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))
        orphan = next(r for r in rows if r["restored_file"] == "orphan__dark50.png")
        self.assertEqual(orphan["status"], "missing_reference")
        # incompatible dimensions: restore lr4 against HR
        shutil.copy(self.deg / "img01__lr4.png", self.rest / "img01__lr4.png")
        self.assertEqual(
            lrt.main(
                [
                    "compare",
                    "--ref",
                    str(self.deg),
                    "--restored",
                    str(self.rest),
                    "--out",
                    str(csv_path),
                ]
            ),
            0,
        )
        with csv_path.open(encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))
        lr = next(r for r in rows if r["restored_file"] == "img01__lr4.png")
        self.assertEqual(lr["status"], "incompatible_dimensions")

    def test_ref_suffix_hr_and_bicubic_dimensions(self) -> None:
        self.assertEqual(
            lrt.main(
                [
                    "degrade",
                    "--src",
                    str(self.raw),
                    "--out",
                    str(self.deg),
                    "--types",
                    "lr",
                    "--lr",
                    "4",
                    "--seed",
                    "2",
                    "--manifest-dir",
                    str(self.man),
                ]
            ),
            0,
        )
        hr_dir = self.tmp / "hr"
        hr_dir.mkdir()
        shutil.copy(self.deg / "img01.png", hr_dir / "img01__hr.png")
        self.rest.mkdir()
        self.assertEqual(
            lrt.main(
                [
                    "bicubic",
                    "--src",
                    str(self.deg),
                    "--out",
                    str(self.rest),
                    "--scale",
                    "4",
                    "--tag",
                    "lr4",
                ]
            ),
            0,
        )
        out = self.rest / "img01__lr4__bicubic.png"
        self.assertTrue(out.is_file())
        with Image.open(out) as im:
            self.assertEqual(im.size, (32, 32))
        csv_path = self.metrics / "sr.csv"
        self.metrics.mkdir()
        self.assertEqual(
            lrt.main(
                [
                    "compare",
                    "--ref",
                    str(hr_dir),
                    "--restored",
                    str(self.rest),
                    "--out",
                    str(csv_path),
                    "--ref-suffix",
                    "__hr",
                ]
            ),
            0,
        )
        with csv_path.open(encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))
        self.assertEqual(rows[0]["status"], "ok")
        self.assertEqual(rows[0]["reference_file"], "img01__hr.png")
        self.assertEqual(int(rows[0]["width"]), 32)

    def test_summary_mean_std_n(self) -> None:
        self.metrics.mkdir()
        csv_in = self.metrics / "in.csv"
        with csv_in.open("w", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=["degradation", "status", "psnr_db", "ssim"])
            w.writeheader()
            w.writerow({"degradation": "dark30", "status": "ok", "psnr_db": "20", "ssim": "0.5"})
            w.writerow({"degradation": "dark30", "status": "ok", "psnr_db": "30", "ssim": "0.7"})
            w.writerow({"degradation": "lr4", "status": "ok", "psnr_db": "40", "ssim": "0.8"})
        csv_out = self.metrics / "sum.csv"
        self.assertEqual(
            lrt.main(["summary", "--csv", str(csv_in), "--out", str(csv_out), "--group-by", "degradation"]),
            0,
        )
        with csv_out.open(encoding="utf-8") as fh:
            rows = {r["degradation"]: r for r in csv.DictReader(fh)}
        self.assertEqual(rows["dark30"]["n"], "2")
        self.assertIn("25.0000 ± 7.0711 (n=2)", rows["dark30"]["psnr_db_report"])
        self.assertEqual(rows["lr4"]["n"], "1")
        self.assertIn("(n=1)", rows["lr4"]["psnr_db_report"])


class TestCropEligibility(unittest.TestCase):
    def test_crop_is_eligible_requires_both_sides_strictly_larger(self) -> None:
        self.assertFalse(lrt.crop_is_eligible(1024, 1024, 1024))
        self.assertFalse(lrt.crop_is_eligible(1023, 2000, 1024))
        self.assertFalse(lrt.crop_is_eligible(2000, 1023, 1024))
        self.assertFalse(lrt.crop_is_eligible(120, 67, 1024))
        self.assertTrue(lrt.crop_is_eligible(1025, 1025, 1024))
        self.assertTrue(lrt.crop_is_eligible(1920, 1080, 1024))

    def test_center_crop_rejects_equal_or_smaller_without_upscale(self) -> None:
        with self.assertRaises(ValueError):
            lrt.center_crop(solid(1024, 1024, (10, 20, 30)), 1024)
        with self.assertRaises(ValueError):
            lrt.center_crop(solid(67, 120, (10, 20, 30)), 1024)
        cropped = lrt.center_crop(solid(1080, 1920, (10, 20, 30)), 1024)
        self.assertEqual(cropped.shape[:2], (1024, 1024))


class TestCropSkipCli(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="lrt-crop-"))
        self.src = self.tmp / "src"
        self.out = self.tmp / "out"
        self.man = self.tmp / "manifests"
        self.src.mkdir()
        self.out.mkdir()
        self.man.mkdir()

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _run(self, src: Path | None = None) -> tuple[int, str]:
        buf = StringIO()
        with redirect_stdout(buf):
            code = lrt.main(
                [
                    "degrade",
                    "--src",
                    str(src or self.src),
                    "--out",
                    str(self.out),
                    "--crop",
                    "1024",
                    "--types",
                    "dark",
                    "--seed",
                    "1",
                    "--manifest-dir",
                    str(self.man),
                ]
            )
        return code, buf.getvalue()

    def _out_stems(self) -> set[str]:
        return {p.stem.split("__", 1)[0] for p in self.out.iterdir() if p.is_file()}

    def test_smaller_than_1024_is_skipped(self) -> None:
        save_rgb(self.src / "photo01.jpg", solid(67, 120, (200, 40, 40)))
        src_bytes = (self.src / "photo01.jpg").read_bytes()
        code, log = self._run()
        self.assertEqual(code, 0)
        self.assertIn("[SKIP] photo01.jpg — 120x67 (minimum required: larger than 1024x1024)", log)
        self.assertIn("Processed: 0", log)
        self.assertIn("Skipped: 1", log)
        self.assertIn("Failed: 0", log)
        self.assertEqual(list(self.out.iterdir()), [])
        self.assertEqual((self.src / "photo01.jpg").read_bytes(), src_bytes)
        man = json.loads((self.man / "degrade_manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(man["counts"]["processed"], 0)
        self.assertEqual(man["counts"]["skipped"], 1)
        self.assertEqual(man["counts"]["failed"], 0)
        self.assertEqual(man["counts"]["degraded"], 0)

    def test_exactly_1024_is_skipped(self) -> None:
        save_rgb(self.src / "exact.png", solid(1024, 1024, (40, 80, 120)))
        code, log = self._run()
        self.assertEqual(code, 0)
        self.assertIn("[SKIP] exact.png — 1024x1024 (minimum required: larger than 1024x1024)", log)
        self.assertIn("Processed: 0", log)
        self.assertIn("Skipped: 1", log)
        self.assertFalse((self.out / "exact.png").exists())
        self.assertFalse((self.out / "exact__dark30.png").exists())

    def test_larger_than_1024_is_cropped(self) -> None:
        save_rgb(self.src / "photo02.jpg", solid(1080, 1920, (20, 180, 80)))
        src_bytes = (self.src / "photo02.jpg").read_bytes()
        code, log = self._run()
        self.assertEqual(code, 0)
        self.assertIn("[OK] photo02.jpg — 1920x1080 → 1024x1024", log)
        self.assertIn("Processed: 1", log)
        self.assertIn("Skipped: 0", log)
        self.assertIn("Failed: 0", log)
        self.assertEqual((self.src / "photo02.jpg").read_bytes(), src_bytes)
        with Image.open(self.out / "photo02.png") as im:
            self.assertEqual(im.size, (1024, 1024))
        with Image.open(self.out / "photo02__dark30.png") as im:
            self.assertEqual(im.size, (1024, 1024))
        self.assertTrue((self.out / "photo02__dark50.png").is_file())

    def test_mixed_folder_skips_invalid_and_processes_valid(self) -> None:
        save_rgb(self.src / "photo01.jpg", solid(67, 120, (200, 40, 40)))
        save_rgb(self.src / "photo02.jpg", solid(1080, 1920, (20, 180, 80)))
        save_rgb(self.src / "photo03.jpg", solid(1280, 1280, (40, 40, 200)))
        save_rgb(self.src / "exact.png", solid(1024, 1024, (90, 90, 90)))
        code, log = self._run()
        self.assertEqual(code, 0)
        self.assertIn("[SKIP] photo01.jpg — 120x67 (minimum required: larger than 1024x1024)", log)
        self.assertIn("[SKIP] exact.png — 1024x1024 (minimum required: larger than 1024x1024)", log)
        self.assertIn("[OK] photo02.jpg — 1920x1080 → 1024x1024", log)
        self.assertIn("[OK] photo03.jpg — 1280x1280 → 1024x1024", log)
        self.assertIn("Processed: 2", log)
        self.assertIn("Skipped: 2", log)
        self.assertIn("Failed: 0", log)
        stems = self._out_stems()
        self.assertIn("photo02", stems)
        self.assertIn("photo03", stems)
        self.assertNotIn("photo01", stems)
        self.assertNotIn("exact", stems)
        self.assertFalse((self.out / "photo01.png").exists())
        self.assertFalse((self.out / "photo01__dark30.png").exists())
        self.assertFalse((self.out / "exact.png").exists())

    def test_folder_where_all_images_must_be_skipped(self) -> None:
        save_rgb(self.src / "tiny.png", solid(32, 32, (1, 2, 3)))
        save_rgb(self.src / "narrow.png", solid(2000, 500, (4, 5, 6)))
        save_rgb(self.src / "exact.png", solid(1024, 1024, (7, 8, 9)))
        code, log = self._run()
        self.assertEqual(code, 0)
        self.assertIn("[SKIP] tiny.png — 32x32 (minimum required: larger than 1024x1024)", log)
        self.assertIn("[SKIP] narrow.png — 500x2000 (minimum required: larger than 1024x1024)", log)
        self.assertIn("[SKIP] exact.png — 1024x1024 (minimum required: larger than 1024x1024)", log)
        self.assertIn("Processed: 0", log)
        self.assertIn("Skipped: 3", log)
        self.assertIn("Failed: 0", log)
        self.assertEqual(list(self.out.iterdir()), [])
        man = json.loads((self.man / "degrade_manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(man["counts"]["processed"], 0)
        self.assertEqual(man["counts"]["skipped"], 3)
        self.assertEqual(man["source_images"], [])
        self.assertEqual(man["degradations"], [])


class TestMatching(unittest.TestCase):
    def test_parse_tags(self) -> None:
        p = Path("img01__soft1_5.png")
        info = lrt.parse_restored_name(p)
        self.assertEqual(info["base"], "img01")
        self.assertEqual(info["tag"], "soft1_5")
        info2 = lrt.parse_restored_name(Path("img01__lr4__bicubic.png"))
        self.assertEqual(info2["base"], "img01")
        self.assertEqual(info2["tag"], "lr4")
        self.assertEqual(info2["extra"], "bicubic")


if __name__ == "__main__":
    unittest.main()
