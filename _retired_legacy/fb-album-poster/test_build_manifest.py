"""Unit tests for fb-album-poster/build_manifest.py."""

from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_manifest
import poster


def _make_png_bytes(color=(30, 120, 200), size=(600, 600)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA", size, color + (255,)).save(buf, format="PNG")
    # Pad image subtly only if tiny; Pillow PNG of 600x600 RGBA is normally < 4 KB
    # so draw a small gradient for realistic size.
    img = Image.new("RGBA", size)
    px = img.load()
    for y in range(0, size[1], 4):
        for x in range(0, size[0], 4):
            px[x, y] = ((color[0] + x) % 256, (color[1] + y) % 256, color[2], 255)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class BuildManifestTests(unittest.TestCase):
    def test_scrub_text_removes_prices_and_supplier_domains(self) -> None:
        raw = "Kurtka zimowa 99,90 zł netto VAT ikonka.eu hurtowniawolka.com"
        cleaned = build_manifest.scrub_text(raw)
        self.assertNotIn("zł", cleaned.lower())
        self.assertNotIn("netto", cleaned.lower())
        self.assertNotIn("vat", cleaned.lower())
        self.assertNotIn("ikonka.eu", cleaned.lower())
        self.assertNotIn("hurtowniawolka.com", cleaned.lower())

    def test_build_manifest_passes_poster_validation_and_dedup(self) -> None:
        png = _make_png_bytes()
        products = [
            {
                "sku": f"MHW-TST-{i:03d}",
                "name": f"Bluza bawełniana model {i} 120 PLN netto",
                "category": "Odzież",
                "packSize": 10,
                "badge": "HOT HIT" if i <= 3 else "NOWOŚĆ",
                "imageUrl": f"/api/media/m_{i:03d}",
                "updatedAt": 1790000000000 + i,
                "isPublished": 1,
            }
            for i in range(1, 25)
        ]

        with tempfile.TemporaryDirectory() as tmp:
            media_dir = Path(tmp) / "media"
            manifest = build_manifest.build_manifest(
                products,
                media_dir=media_dir,
                count=20,
                recent_skus={"MHW-TST-001", "MHW-TST-002"},
                downloader=lambda _url, _site: png,
                now=datetime(2026, 12, 27, 15, 0, tzinfo=timezone.utc),
            )
            self.assertEqual(len(manifest["photos"]), 20)
            skus = [p["sku"] for p in manifest["photos"]]
            self.assertNotIn("MHW-TST-001", skus)
            self.assertNotIn("MHW-TST-002", skus)
            self.assertEqual(skus[0], "MHW-TST-003")  # HOT HIT prioritized

            resolved = poster._resolve_media_paths(manifest, Path(tmp))
            errors = poster.validate_album(resolved)
            self.assertEqual(errors, [])

    def test_load_and_save_recent_skus(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            hist = Path(tmp) / "history.json"
            now = datetime(2026, 12, 27, 12, 0, tzinfo=timezone.utc)
            hist.write_text(
                json.dumps(
                    {
                        "OLD-1": (now - timedelta(days=20)).isoformat(),
                        "NEW-1": (now - timedelta(days=3)).isoformat(),
                    }
                ),
                encoding="utf-8",
            )
            recent = build_manifest.load_recent_skus(hist, days=14, now=now)
            self.assertEqual(recent, {"NEW-1"})
            build_manifest.save_posted_skus(hist, ["NEW-2"], now=now)
            recent2 = build_manifest.load_recent_skus(hist, days=14, now=now)
            self.assertEqual(recent2, {"NEW-1", "NEW-2"})


if __name__ == "__main__":
    unittest.main()
