"""Tests for optimize-comic.py, the Comicarr page optimizer.

They need Pillow with WebP support, as the Comicarr image ships it; docs/comicarr.md says how
to run them. Every page is drawn in memory, so the repository holds no image fixtures.
"""

import configparser
import hashlib
import importlib.util
import io
import os
import random
import signal
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from PIL import Image, ImageDraw, JpegImagePlugin

SCRIPT = Path(__file__).resolve().parents[1] / "optimize-comic.py"
ORIENTATION = 0x0112
T = Image.Transpose
# How an upright page is stored for each EXIF orientation: the inverse of what a viewer applies.
STORED_AS = {
    1: None,
    2: T.FLIP_LEFT_RIGHT,
    3: T.ROTATE_180,
    4: T.FLIP_TOP_BOTTOM,
    5: T.TRANSPOSE,
    6: T.ROTATE_90,
    7: T.TRANSVERSE,
    8: T.ROTATE_270,
}
# Largest difference() between a page and its converted copy; a flipped or rotated page is far above.
LOOKS_ALIKE = 4.0
OLD = 1_700_000_000


def load_script(name="optimize_comic"):
    spec = importlib.util.spec_from_file_location(name, SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


optimizer = load_script()


def page(width, height, seed=1):
    """A deterministic page of flat panels, line art and a patch of noise, like a scanned comic."""
    rng = random.Random(seed)
    im = Image.new("RGB", (width, height), (245, 243, 238))
    draw = ImageDraw.Draw(im)
    for _ in range(12):
        x0, y0 = rng.randrange(width), rng.randrange(height)
        x1 = min(width, x0 + rng.randrange(1, max(2, width // 2)))
        y1 = min(height, y0 + rng.randrange(1, max(2, height // 2)))
        colour = tuple(rng.randrange(256) for _ in range(3))
        draw.rectangle([x0, y0, x1, y1], fill=colour, outline=(10, 10, 10), width=max(1, width // 400))
    for _ in range(60):
        x0, y0 = rng.randrange(width), rng.randrange(height)
        end = (x0 + rng.randrange(-300, 300), y0 + rng.randrange(-300, 300))
        draw.line([(x0, y0), end], fill=(20, 20, 20), width=rng.randrange(1, 6))
    side = (min(width, 256), min(height, 256))
    noise = Image.frombytes("L", side, rng.randbytes(side[0] * side[1])).convert("RGB")
    im.paste(noise, (rng.randrange(max(1, width - 256)), rng.randrange(max(1, height - 256))))
    return im


def noise(width, height, seed=1):
    return Image.frombytes("RGB", (width, height), random.Random(seed).randbytes(width * height * 3))


def encoded(im, fmt, **options):
    out = io.BytesIO()
    im.save(out, fmt, **options)
    return out.getvalue()


def orientation_tag(value):
    exif = Image.Exif()
    exif[ORIENTATION] = value
    return exif


def jpeg(im, orientation=None, **options):
    """A high-quality JPEG, so that the WebP made from it is the smaller of the two."""
    options.setdefault("quality", 95)
    if im.mode == "RGB":
        options.setdefault("subsampling", 0)
    if orientation:
        options["exif"] = orientation_tag(orientation)
    return encoded(im, "JPEG", **options)


def png(im, **options):
    """An uncompressed PNG, so that the WebP made from it is the smaller of the two."""
    options.setdefault("compress_level", 0)
    return encoded(im, "PNG", **options)


def webp(im, **options):
    options.setdefault("quality", 95)
    options.setdefault("method", 0)
    return encoded(im, "WEBP", **options)


def opened(data):
    im = Image.open(io.BytesIO(data))
    im.load()
    return im


def difference(a, b):
    """Mean absolute difference of two images shrunk to one small size, on a 0-255 scale."""
    size = (24, 24)
    left = a.convert("RGB").resize(size, Image.Resampling.BOX).tobytes()
    right = b.convert("RGB").resize(size, Image.Resampling.BOX).tobytes()
    return sum(abs(x - y) for x, y in zip(left, right)) / len(left)


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def temps(directory):
    return sorted(name for name in os.listdir(directory) if name.endswith(optimizer.TMP_SUFFIX))


def write_archive(path, entries, mode=0o664):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with zipfile.ZipFile(path, "w") as zf:
        for name, data in entries:
            zf.writestr(name, data)
    os.chmod(path, mode)
    os.utime(path, (OLD, OLD))
    return path


def small_pages(count, seed=10):
    """Archive entries for pages that need no downscale."""
    return [("p%03d.jpg" % index, jpeg(page(300, 450, seed + index))) for index in range(1, count + 1)]


class OptimizerTestCase(unittest.TestCase):
    def setUp(self):
        self.messages = []
        self.patch(optimizer, "log", self.messages.append)
        directory = tempfile.TemporaryDirectory(prefix="comic-optimizer-")
        self.addCleanup(directory.cleanup)
        self.root = directory.name

    def patch(self, target, name, value):
        patcher = mock.patch.object(target, name, value)
        patcher.start()
        self.addCleanup(patcher.stop)

    def converted(self, data):
        result = optimizer.encode_page(data)
        self.assertIsNotNone(result, "the page was kept: its WebP was not smaller than the source")
        im = opened(result)
        self.assertEqual(im.format, "WEBP")
        return im

    def assertLooksLike(self, im, expected):
        self.assertLess(difference(im, expected), LOOKS_ALIKE)

    def assertMarked(self, path):
        with zipfile.ZipFile(path) as zf:
            self.assertTrue(zf.comment.startswith(optimizer.MARKER))
            self.assertIsNone(zf.testzip())


class PageSizeTests(OptimizerTestCase):
    def test_tall_page_is_downscaled_to_the_height_limit(self):
        source = page(1800, 2700)
        out = self.converted(jpeg(source))
        self.assertEqual((out.size, out.mode), ((1600, 2400), "RGB"))
        self.assertLooksLike(out, source)

    def test_page_within_the_limit_keeps_its_size(self):
        for size in ((800, 1200), (1200, 2400), (2500, 1000)):
            with self.subTest(size=size):
                source = page(*size)
                out = self.converted(jpeg(source))
                self.assertEqual(out.size, size)
                self.assertLooksLike(out, source)

    def test_strip_keeps_its_size(self):
        for encode, size in ((jpeg, (400, 2600)), (png, (360, 3000))):
            with self.subTest(encode=encode.__name__):
                source = page(*size)
                out = self.converted(encode(source))
                self.assertEqual(out.size, size)
                self.assertLooksLike(out, source)

    def test_a_page_more_than_twice_as_tall_as_wide_is_a_strip(self):
        cases = {
            (1250, 2500): True,
            (1249, 2500): False,
            (1201, 2401): True,
            (1200, 2401): False,
            (1200, 2400): False,
            (3000, 4500): True,
            (800, 12000): False,
            (4000, 2000): False,
        }
        for (width, height), downscaled in cases.items():
            with self.subTest(width=width, height=height):
                self.assertEqual(optimizer.needs_downscale(width, height), downscaled)
        self.assertEqual(self.converted(jpeg(page(1250, 2500))).size, (1200, 2400))
        self.assertEqual(self.converted(jpeg(page(1249, 2500))).size, (1249, 2500))

    def test_page_is_kept_when_its_webp_is_not_smaller(self):
        flat = Image.new("P", (600, 900))
        self.assertIsNone(optimizer.encode_page(png(flat, compress_level=9)))
        rough = jpeg(noise(300, 450), quality=15)
        self.assertIsNone(optimizer.encode_page(rough))
        self.assertIsNone(optimizer.encode_page(jpeg(noise(450, 300), quality=15, orientation=6)))

    def test_side_longer_than_webp_allows_is_refused(self):
        longest = noise(16, optimizer.WEBP_MAX_SIDE)
        self.assertEqual(self.converted(png(longest)).size, longest.size)
        with self.assertRaisesRegex(ValueError, "16x16384 is more than WebP's 16383 pixels a side"):
            optimizer.encode_page(png(noise(16, 16384)))
        with self.assertRaisesRegex(ValueError, "16384x16 is more than"):
            optimizer.encode_page(png(noise(16384, 16)))

    def test_side_limit_applies_to_the_size_that_is_stored(self):
        # Lower limits keep these pages small.
        self.patch(optimizer, "MAX_HEIGHT", 240)
        self.patch(optimizer, "WEBP_MAX_SIDE", 1638)
        # Longer than the limit as it is, but stored as 141x240.
        self.assertEqual(self.converted(jpeg(page(1000, 1700))).size, (141, 240))
        # Downscaled to 1920x240, which is still too wide.
        with self.assertRaisesRegex(ValueError, "1920x240 is more than WebP's 1638 pixels a side"):
            optimizer.encode_page(jpeg(page(2000, 250)))

    def test_unreadable_page_raises(self):
        with self.assertRaises(Exception):
            optimizer.encode_page(b"not an image")
        data = jpeg(page(300, 450))
        with self.assertRaises(Exception):
            optimizer.encode_page(data[: len(data) // 2])

    def test_animated_page_is_kept(self):
        frames = [page(120, 180, seed) for seed in (1, 2)]
        animation = encoded(frames[0], "PNG", save_all=True, append_images=frames[1:], duration=100)
        self.assertEqual(opened(animation).n_frames, 2)
        self.assertIsNone(optimizer.encode_page(animation))


class PageContentTests(OptimizerTestCase):
    def test_exif_orientation_is_applied(self):
        upright = page(240, 360, seed=3)
        for flipped in (T.FLIP_LEFT_RIGHT, T.FLIP_TOP_BOTTOM, T.ROTATE_180, T.ROTATE_90):
            self.assertGreater(difference(upright, upright.transpose(flipped)), 3 * LOOKS_ALIKE)
        for orientation, stored_as in STORED_AS.items():
            with self.subTest(orientation=orientation):
                stored = upright if stored_as is None else upright.transpose(stored_as)
                out = self.converted(jpeg(stored, orientation=orientation))
                self.assertEqual(out.size, upright.size)
                self.assertLooksLike(out, upright)
                self.assertEqual(out.getexif().get(ORIENTATION, 1), 1)

    def test_page_stored_sideways_is_downscaled_by_its_displayed_height(self):
        upright = page(1300, 2600)
        for orientation in (5, 6, 7, 8):
            with self.subTest(orientation=orientation):
                stored = upright.transpose(STORED_AS[orientation])
                self.assertEqual(stored.size, (2600, 1300))
                out = self.converted(jpeg(stored, orientation=orientation))
                self.assertEqual(out.size, (1200, 2400))
                self.assertLooksLike(out, upright)

    def test_strip_stored_sideways_keeps_its_size(self):
        upright = page(400, 2600)
        for orientation in (5, 6, 7, 8):
            with self.subTest(orientation=orientation):
                out = self.converted(jpeg(upright.transpose(STORED_AS[orientation]), orientation=orientation))
                self.assertEqual(out.size, (400, 2600))
                self.assertLooksLike(out, upright)
        # Stored as a strip but displayed as a banner, which is not tall.
        banner = self.converted(jpeg(upright, orientation=6))
        self.assertEqual(banner.size, (2600, 400))

    def test_transparency_is_kept(self):
        source = page(300, 450).convert("RGBA")
        source.putalpha(Image.linear_gradient("L").resize(source.size))
        palette = page(300, 450).convert("P", palette=Image.Palette.ADAPTIVE, colors=64)
        cases = {
            "RGBA": png(source),
            "LA": png(source.convert("LA")),
            "P with transparency": png(palette, transparency=3),
        }
        for name, data in cases.items():
            with self.subTest(mode=name):
                self.assertEqual(self.converted(data).mode, "RGBA")
        alpha = self.converted(cases["RGBA"]).getchannel("A").getextrema()
        self.assertLess(alpha[0], 10)
        self.assertGreater(alpha[1], 245)

    def test_opaque_modes_become_rgb(self):
        source = page(300, 450)
        cases = {
            "L": jpeg(source.convert("L")),
            "CMYK": jpeg(source.convert("CMYK")),
            "P": png(source.convert("P", palette=Image.Palette.ADAPTIVE, colors=256)),
            "BMP": encoded(source, "BMP"),
            "TIFF": encoded(source, "TIFF"),
        }
        for name, data in cases.items():
            with self.subTest(source=name):
                out = self.converted(data)
                self.assertEqual((out.size, out.mode), (source.size, "RGB"))
        self.assertLooksLike(self.converted(cases["CMYK"]), source)

    def test_colour_profile_is_kept(self):
        from PIL import ImageCms

        profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        out = self.converted(jpeg(page(300, 450), icc_profile=profile))
        self.assertEqual(out.info.get("icc_profile"), profile)
        self.assertIsNone(self.converted(jpeg(page(300, 450))).info.get("icc_profile"))


class DecoderShrinkTests(OptimizerTestCase):
    """A JPEG at least four times the target height is shrunk by the decoder before the resize.

    The height limit is lowered here so that such pages stay small.
    """

    LIMIT = 240

    def setUp(self):
        super().setUp()
        self.patch(optimizer, "MAX_HEIGHT", self.LIMIT)
        self.decoded = []
        real = JpegImagePlugin.JpegImageFile.draft

        def draft(image, mode, size):
            result = real(image, mode, size)
            self.decoded.append(image.size)
            return result

        self.patch(JpegImagePlugin.JpegImageFile, "draft", draft)

    def test_decoder_stops_at_twice_the_target_height(self):
        for height, decoded_height in ((960, 480), (1200, 600), (1900, 950), (1920, 480)):
            with self.subTest(height=height):
                self.decoded.clear()
                source = page(height // 2 + 1, height)
                out = self.converted(jpeg(source))
                self.assertEqual(out.size, (round(source.width * self.LIMIT / height), self.LIMIT))
                self.assertLooksLike(out, source)
                self.assertEqual([size[1] for size in self.decoded], [decoded_height])

    def test_smaller_page_is_decoded_at_full_size(self):
        source = page(400, 800)
        out = self.converted(jpeg(source))
        self.assertEqual(out.size, (120, 240))
        self.assertEqual(self.decoded, [(400, 800)])

    def test_odd_sizes_are_not_stretched(self):
        source = page(483, 963)
        out = self.converted(jpeg(source))
        self.assertEqual(out.size, (120, 240))
        self.assertEqual(self.decoded, [(242, 482)])
        self.assertLooksLike(out, source)

    def test_rotated_pages(self):
        upright = page(483, 963)
        for orientation in (3, 5, 6, 7, 8):
            with self.subTest(orientation=orientation):
                self.decoded.clear()
                out = self.converted(jpeg(upright.transpose(STORED_AS[orientation]), orientation=orientation))
                self.assertEqual(out.size, (120, 240))
                self.assertLooksLike(out, upright)
                self.assertEqual([min(size) for size in self.decoded], [242])

    def test_strip_is_never_shrunk(self):
        source = page(100, 1200)
        out = self.converted(jpeg(source))
        self.assertEqual(out.size, (100, 1200))
        self.assertEqual(self.decoded, [])


class WebpPageTests(OptimizerTestCase):
    def test_only_a_tall_webp_page_needs_work(self):
        self.assertFalse(optimizer.webp_needs_downscale(webp(page(600, 900))))
        self.assertFalse(optimizer.webp_needs_downscale(webp(page(1600, 2400))))
        self.assertTrue(optimizer.webp_needs_downscale(webp(page(1300, 2600))))
        self.assertFalse(optimizer.webp_needs_downscale(webp(page(400, 2600))))
        self.assertFalse(optimizer.webp_needs_downscale(b"not an image"))

    def test_sideways_webp_page_is_judged_by_its_displayed_size(self):
        tall_when_displayed = webp(page(1300, 2600).transpose(STORED_AS[6]), exif=orientation_tag(6))
        self.assertTrue(optimizer.webp_needs_downscale(tall_when_displayed))
        wide_when_displayed = webp(page(1300, 2600), exif=orientation_tag(6))
        self.assertFalse(optimizer.webp_needs_downscale(wide_when_displayed))


class ArchiveTests(OptimizerTestCase):
    def archive(self, entries, name="Series/issue.cbz"):
        return write_archive(os.path.join(self.root, name), entries)

    def test_archive_is_rewritten_in_place(self):
        info = zipfile.ZipInfo("ComicInfo.xml", date_time=(2024, 5, 6, 7, 8, 10))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o100644 << 16
        cover = zipfile.ZipInfo("Book/p001.jpg", date_time=(2023, 1, 2, 3, 4, 6))
        cover.external_attr = 0o100640 << 16
        metadata = b"<?xml version='1.0'?><ComicInfo><Series>Test</Series></ComicInfo>" * 20
        entries = [
            (zipfile.ZipInfo("Book/"), b""),
            (cover, jpeg(page(300, 450, 1))),
            ("Book/p002.png", png(page(300, 450, 2))),
            ("Book/P003.JPG", jpeg(page(1300, 2600, 3))),
            ("Book/p004.webp", webp(page(300, 450, 4))),
            ("Book/notes.txt", b"scanned by nobody"),
            (info, metadata),
        ]
        path = self.archive(entries)

        status, old_size, new_size = optimizer.optimize_archive(path)

        self.assertEqual(status, "optimized (3 pages converted, 0 kept)")
        self.assertEqual(new_size, os.path.getsize(path))
        self.assertLess(new_size, old_size)
        self.assertEqual(os.stat(path).st_mode & 0o777, 0o664)
        self.assertEqual(temps(os.path.dirname(path)), [])
        with zipfile.ZipFile(path) as zf:
            self.assertEqual(
                zf.namelist(),
                ["Book/", "Book/p001.webp", "Book/p002.webp", "Book/P003.webp", "Book/p004.webp",
                 "Book/notes.txt", "ComicInfo.xml"],
            )
            self.assertTrue(zf.comment.startswith(optimizer.MARKER))
            self.assertIn(b"q%d h%d" % (optimizer.QUALITY, optimizer.MAX_HEIGHT), zf.comment)
            self.assertIsNone(zf.testzip())
            self.assertEqual(opened(zf.read("Book/p001.webp")).size, (300, 450))
            self.assertEqual(opened(zf.read("Book/P003.webp")).size, (1200, 2400))
            self.assertEqual(zf.read("Book/p004.webp"), entries[4][1])
            self.assertEqual(zf.read("Book/notes.txt"), b"scanned by nobody")
            self.assertEqual(zf.read("ComicInfo.xml"), metadata)
            kept = zf.getinfo("ComicInfo.xml")
            self.assertEqual((kept.date_time, kept.compress_type, kept.external_attr),
                             (info.date_time, zipfile.ZIP_DEFLATED, info.external_attr))
            first = zf.getinfo("Book/p001.webp")
            self.assertEqual((first.date_time, first.compress_type, first.external_attr),
                             (cover.date_time, zipfile.ZIP_STORED, cover.external_attr))

    def test_marked_archive_is_skipped(self):
        path = self.archive(small_pages(2))
        optimizer.optimize_archive(path)
        before = sha(path)
        self.assertEqual(optimizer.optimize_archive(path), ("already optimized",) + (os.path.getsize(path),) * 2)
        self.assertEqual(sha(path), before)

    def test_archive_with_nothing_to_convert_is_left_alone(self):
        path = self.archive([
            ("p001.webp", webp(page(300, 450, 1))),
            ("p002.webp", webp(page(400, 2600, 2))),
            ("ComicInfo.xml", b"<ComicInfo/>"),
        ])
        before = sha(path)
        self.assertEqual(optimizer.optimize_archive(path)[0], "nothing to do")
        self.assertEqual(sha(path), before)
        self.assertEqual(os.stat(path).st_mtime, OLD)

    def test_dry_run_changes_nothing(self):
        path = self.archive(small_pages(2))
        before = sha(path)
        self.assertEqual(optimizer.optimize_archive(path, dry_run=True)[0], "would optimize")
        self.assertEqual(sha(path), before)
        self.assertEqual(temps(os.path.dirname(path)), [])

    def test_pages_that_cannot_be_converted_keep_their_entries(self):
        kept = [
            ("broken.jpg", b"not an image"),
            ("too-long.png", png(noise(16, 16384))),
            ("flat.png", png(Image.new("P", (600, 900)), compress_level=9)),
            ("clash.jpg", jpeg(page(300, 450, 5))),
            ("clash.webp", webp(page(300, 450, 6))),
            ("twin.png", png(page(300, 450, 7))),
        ]
        converted = [("p001.jpg", jpeg(page(300, 450, 1))), ("twin.jpg", jpeg(page(300, 450, 8)))]
        path = self.archive(converted + kept)

        self.assertEqual(optimizer.optimize_archive(path)[0], "optimized (2 pages converted, 5 kept)")

        with zipfile.ZipFile(path) as zf:
            self.assertEqual(zf.namelist(), ["p001.webp", "twin.webp"] + [name for name, _ in kept])
            for name, data in kept:
                self.assertEqual(zf.read(name), data, name)
        self.assertEqual(len(self.messages), 2)
        self.assertRegex(self.messages[0], r"^  keeping broken\.jpg: ")
        self.assertEqual(self.messages[1], "  keeping too-long.png: 16x16384 is more than WebP's 16383 pixels a side")

    def test_every_page_format_is_converted(self):
        source = page(240, 360)
        entries = [
            ("a.jpg", jpeg(source)),
            ("b.jpeg", jpeg(source)),
            ("c.png", png(source)),
            ("d.bmp", encoded(source, "BMP")),
            ("e.tif", encoded(source, "TIFF")),
            ("f.TIFF", encoded(source, "TIFF")),
            ("g.gif", encoded(source, "GIF")),
        ]
        path = self.archive(entries)
        self.assertEqual(optimizer.optimize_archive(path)[0], "optimized (6 pages converted, 0 kept)")
        with zipfile.ZipFile(path) as zf:
            self.assertEqual(zf.namelist(), ["a.webp", "b.webp", "c.webp", "d.webp", "e.webp", "f.webp", "g.gif"])
            self.assertEqual(zf.read("g.gif"), entries[-1][1])
            for name in zf.namelist()[:-1]:
                self.assertEqual((opened(zf.read(name)).format, opened(zf.read(name)).size), ("WEBP", (240, 360)))

    def test_tall_webp_page_is_downscaled_under_its_own_name(self):
        path = self.archive([("p001.webp", webp(page(1300, 2600))), ("p002.webp", webp(page(300, 450)))])
        self.assertEqual(optimizer.optimize_archive(path)[0], "optimized (1 pages converted, 0 kept)")
        with zipfile.ZipFile(path) as zf:
            self.assertEqual(zf.namelist(), ["p001.webp", "p002.webp"])
            self.assertEqual(opened(zf.read("p001.webp")).size, (1200, 2400))

    def test_strips_in_an_archive_keep_their_size(self):
        strip = webp(page(400, 2600, 3))
        path = self.archive([
            ("001.jpg", jpeg(page(400, 2600, 1))),
            ("002.png", png(page(360, 3000, 2))),
            ("003.webp", strip),
        ])
        self.assertEqual(optimizer.optimize_archive(path)[0], "optimized (2 pages converted, 0 kept)")
        with zipfile.ZipFile(path) as zf:
            self.assertEqual(zf.namelist(), ["001.webp", "002.webp", "003.webp"])
            self.assertEqual(opened(zf.read("001.webp")).size, (400, 2600))
            self.assertEqual(opened(zf.read("002.webp")).size, (360, 3000))
            self.assertEqual(zf.read("003.webp"), strip)


class InterruptedRunTests(OptimizerTestCase):
    def archive(self, pages=5):
        return write_archive(os.path.join(self.root, "Series", "issue.cbz"), small_pages(pages))

    def test_temporary_file_is_hidden_and_unique(self):
        path = os.path.join(self.root, "Series", "issue.cbz")
        first, second = optimizer.temp_name(path), optimizer.temp_name(path)
        self.assertNotEqual(first, second)
        for name in (first, second):
            self.assertEqual(os.path.dirname(name), os.path.dirname(path))
            self.assertRegex(os.path.basename(name), r"^\.issue\.cbz\.[0-9a-f]{8}\.optimizing\.tmp$")

    def test_writes_are_synced_at_intervals_and_before_the_replace(self):
        path = self.archive(pages=6)
        events = []
        real_fsync, real_replace = os.fsync, os.replace
        self.patch(optimizer, "SYNC_BYTES", 1)
        self.patch(os, "fsync", lambda fd: (events.append("fsync"), real_fsync(fd))[1])
        self.patch(os, "replace", lambda src, dst: (events.append("replace"), real_replace(src, dst))[1])

        optimizer.optimize_archive(path)

        self.assertGreaterEqual(events.count("fsync"), 6)
        self.assertEqual(events[-2:], ["fsync", "replace"])
        self.assertEqual(events.count("replace"), 1)

    def test_killed_run_leaves_the_archive_intact_and_a_rerun_finishes(self):
        path = self.archive()
        directory = os.path.dirname(path)
        before = sha(path)
        die_on_the_third_page = (
            "import importlib.util, os, signal, sys\n"
            "spec = importlib.util.spec_from_file_location('optimize_comic', sys.argv[1])\n"
            "module = importlib.util.module_from_spec(spec)\n"
            "spec.loader.exec_module(module)\n"
            "encode, calls = module.encode_page, []\n"
            "def encode_then_die(data):\n"
            "    calls.append(1)\n"
            "    if len(calls) == 3:\n"
            "        os.kill(os.getpid(), signal.SIGKILL)\n"
            "    return encode(data)\n"
            "module.encode_page = encode_then_die\n"
            "module.optimize_archive(sys.argv[2])\n"
        )
        killed = subprocess.run([sys.executable, "-B", "-c", die_on_the_third_page, str(SCRIPT), path],
                                capture_output=True, timeout=120)
        self.assertEqual(killed.returncode, -signal.SIGKILL, killed.stderr)
        self.assertEqual(sha(path), before)
        leftover = temps(directory)
        self.assertEqual(len(leftover), 1)

        self.assertEqual(optimizer.optimize_archive(path)[0], "optimized (5 pages converted, 0 kept)")
        self.assertMarked(path)
        self.assertEqual(temps(directory), leftover)

        long_ago = time.time() - optimizer.STALE_TMP_SECONDS - 60
        os.utime(os.path.join(directory, leftover[0]), (long_ago, long_ago))
        self.assertEqual(optimizer.find_archives(self.root, clean=True), [path])
        self.assertEqual(temps(directory), [])
        self.assertIn("removed stale temporary file %s" % os.path.join(directory, leftover[0]), self.messages)

    def test_only_idle_temporary_files_are_removed(self):
        path = self.archive(pages=1)
        directory = os.path.dirname(path)
        now = time.time()
        files = {
            ".issue.cbz.aaaa1111.optimizing.tmp": now,
            ".issue.cbz.bbbb2222.optimizing.tmp": now - 30 * 60,
            ".issue.cbz.cccc3333.optimizing.tmp": now - 61 * 60,
            ".keep-me.txt": now - 2 * 86400,
            "issue.cbz.optimizing.tmp": now - 2 * 86400,
        }
        for name, written in files.items():
            Path(directory, name).write_bytes(b"partial")
            os.utime(os.path.join(directory, name), (written, written))

        self.assertEqual(optimizer.find_archives(self.root, clean=False), [path])
        self.assertEqual(sorted(os.listdir(directory)), sorted(["issue.cbz", *files]))

        self.assertEqual(optimizer.find_archives(self.root, clean=True), [path])
        del files[".issue.cbz.cccc3333.optimizing.tmp"]
        self.assertEqual(sorted(os.listdir(directory)), sorted(["issue.cbz", *files]))

    def test_overlapping_run_does_not_replace_a_finished_one(self):
        path = self.archive()
        directory = os.path.dirname(path)
        other = load_script("optimize_comic_other_run")
        other.log = lambda message: None
        encode, seen = optimizer.encode_page, []

        def encode_after_the_other_run(data):
            if not seen:
                seen.append(temps(directory))
                seen.append(other.optimize_archive(path)[0])
            return encode(data)

        self.patch(optimizer, "encode_page", encode_after_the_other_run)
        with self.assertRaisesRegex(RuntimeError, "archive changed while it was being optimized"):
            optimizer.optimize_archive(path)

        self.assertEqual(len(seen[0]), 1)
        self.assertEqual(seen[1], "optimized (5 pages converted, 0 kept)")
        self.assertEqual(temps(directory), [])
        self.assertMarked(path)
        self.assertEqual(optimizer.optimize_archive(path)[0], "already optimized")

    def test_archive_changed_during_the_run_is_left_alone(self):
        path = self.archive()
        encode = optimizer.encode_page

        def touch_then_encode(data):
            os.utime(path, None)
            return encode(data)

        self.patch(optimizer, "encode_page", touch_then_encode)
        before = sha(path)
        with self.assertRaisesRegex(RuntimeError, "archive changed while it was being optimized"):
            optimizer.optimize_archive(path)
        self.assertEqual(sha(path), before)
        self.assertEqual(temps(os.path.dirname(path)), [])

    def test_failed_verification_keeps_the_original(self):
        path = self.archive()
        before = sha(path)
        self.patch(zipfile.ZipFile, "testzip", lambda zf: "p001.webp")
        with self.assertRaisesRegex(RuntimeError, "verification of the rewritten archive failed"):
            optimizer.optimize_archive(path)
        self.assertEqual(sha(path), before)
        self.assertEqual(temps(os.path.dirname(path)), [])

    def test_failed_replace_keeps_the_original(self):
        path = self.archive()
        before = sha(path)

        def refuse(src, dst):
            raise OSError(5, "Input/output error")

        self.patch(os, "replace", refuse)
        with self.assertRaises(OSError):
            optimizer.optimize_archive(path)
        self.assertEqual(sha(path), before)
        self.assertEqual(temps(os.path.dirname(path)), [])


class KeepOriginalsTests(OptimizerTestCase):
    def setUp(self):
        super().setUp()
        self.library = os.path.join(self.root, "comics")
        self.keep = os.path.join(self.library, ".originals")

    def archive(self, name):
        return write_archive(os.path.join(self.library, "Series", name), small_pages(2))

    def test_original_is_hard_linked_under_its_library_path(self):
        path = self.archive("issue.cbz")
        before = sha(path)
        optimizer.optimize_archive(path, self.keep, self.library)
        backup = os.path.join(self.keep, "Series", "issue.cbz")
        self.assertEqual(sha(backup), before)
        self.assertNotEqual(sha(path), before)
        self.assertMarked(path)

    def test_original_is_copied_where_hard_links_are_refused(self):
        path = self.archive("issue.cbz")
        before = sha(path)

        def refuse(src, dst):
            raise OSError(18, "Invalid cross-device link")

        self.patch(os, "link", refuse)
        optimizer.optimize_archive(path, self.keep, self.library)
        backup = os.path.join(self.keep, "Series", "issue.cbz")
        self.assertEqual(sha(backup), before)
        self.assertEqual(os.stat(backup).st_mtime, OLD)
        self.assertEqual(os.stat(backup).st_mode & 0o777, 0o664)
        self.assertEqual(temps(os.path.dirname(backup)), [])
        self.assertMarked(path)

    def test_existing_backup_is_not_overwritten(self):
        path = self.archive("issue.cbz")
        backup = os.path.join(self.keep, "Series", "issue.cbz")
        os.makedirs(os.path.dirname(backup))
        Path(backup).write_bytes(b"an earlier original")
        optimizer.optimize_archive(path, self.keep, self.library)
        self.assertEqual(Path(backup).read_bytes(), b"an earlier original")
        self.assertMarked(path)


class BackfillTests(OptimizerTestCase):
    def backfill(self, *args):
        with self.assertRaises(SystemExit) as stopped:
            optimizer.backfill(list(args))
        return stopped.exception.code

    def test_every_archive_is_processed_largest_first(self):
        library = os.path.join(self.root, "comics")
        small = write_archive(os.path.join(library, "A", "small.cbz"), small_pages(1))
        large = write_archive(os.path.join(library, "B", "deep", "LARGE.CBZ"), small_pages(4))
        hidden_dir = write_archive(os.path.join(library, ".originals", "A", "small.cbz"), small_pages(1))
        hidden_file = write_archive(os.path.join(library, "A", ".hidden.cbz"), small_pages(1))
        Path(library, "A", "cover.jpg").write_bytes(jpeg(page(300, 450)))
        untouched = {path: sha(path) for path in (hidden_dir, hidden_file)}

        self.assertEqual(self.backfill(library), 0)

        self.assertMarked(small)
        self.assertMarked(large)
        for path, digest in untouched.items():
            self.assertEqual(sha(path), digest)
        self.assertRegex(self.messages[0], r"^2 archives, ")
        self.assertEqual([m for m in self.messages if m.startswith("[")], ["[1/2] " + large, "[2/2] " + small])
        self.assertRegex(self.messages[-1], r"^done in \d+s: .*, 0 failures$")

    def test_failure_is_reported_and_the_rest_still_run(self):
        library = os.path.join(self.root, "comics")
        good = write_archive(os.path.join(library, "good.cbz"), small_pages(1))
        broken = os.path.join(library, "broken.cbz")
        not_a_zip = b"this is not a zip archive" * 40000
        Path(broken).write_bytes(not_a_zip)
        self.assertGreater(len(not_a_zip), os.path.getsize(good))

        self.assertEqual(self.backfill(library), 1)

        self.assertEqual([m for m in self.messages if m.startswith("[")], ["[1/2] " + broken, "[2/2] " + good])
        self.assertMarked(good)
        self.assertEqual(sum(m.startswith("  FAILED: ") for m in self.messages), 1)
        self.assertRegex(self.messages[-1], r", 1 failures$")
        self.assertEqual(Path(broken).read_bytes(), not_a_zip)

    def test_dry_run_changes_and_removes_nothing(self):
        library = os.path.join(self.root, "comics")
        path = write_archive(os.path.join(library, "issue.cbz"), small_pages(1))
        leftover = os.path.join(library, ".issue.cbz.cccc3333.optimizing.tmp")
        Path(leftover).write_bytes(b"partial")
        os.utime(leftover, (OLD, OLD))
        before = sha(path)

        self.assertEqual(self.backfill(library, "--dry-run"), 0)

        self.assertEqual(sha(path), before)
        self.assertTrue(os.path.exists(leftover))
        self.assertTrue(any(m.startswith(path + ": would optimize") for m in self.messages), self.messages)

        self.assertEqual(self.backfill(library), 0)
        self.assertFalse(os.path.exists(leftover))
        self.assertMarked(path)

    def test_originals_are_kept_relative_to_each_directory(self):
        comics, manga = os.path.join(self.root, "comics"), os.path.join(self.root, "manga")
        first = write_archive(os.path.join(comics, "Series", "issue.cbz"), small_pages(1, seed=1))
        second = write_archive(os.path.join(manga, "Title", "volume.cbz"), small_pages(1, seed=2))
        digests = (sha(first), sha(second))
        keep = os.path.join(comics, ".originals")

        self.assertEqual(self.backfill(comics, manga, "--keep-originals", keep), 0)

        self.assertEqual(sha(os.path.join(keep, "Series", "issue.cbz")), digests[0])
        self.assertEqual(sha(os.path.join(keep, "Title", "volume.cbz")), digests[1])

    def test_directory_is_required(self):
        self.assertRegex(self.backfill("--dry-run"), r"^usage: optimize-comic\.py --backfill ")


class HookTests(OptimizerTestCase):
    def arguments(self, path, filename="issue.cbz"):
        return ["Some.Release-GROUP", "/downloads/complete/Some.Release-GROUP", filename, path, "{}"]

    def test_imported_archive_is_optimized(self):
        for given in ("file", "directory"):
            with self.subTest(path=given):
                directory = os.path.join(self.root, given, "Series")
                path = write_archive(os.path.join(directory, "issue.cbz"), small_pages(2))
                leftover = os.path.join(directory, ".other.cbz.dddd4444.optimizing.tmp")
                Path(leftover).write_bytes(b"partial")
                os.utime(leftover, (OLD, OLD))
                self.messages.clear()

                optimizer.hook(self.arguments(path if given == "file" else directory))

                self.assertMarked(path)
                self.assertFalse(os.path.exists(leftover))
                self.assertRegex(self.messages[-1], r"issue\.cbz: optimized \(2 pages converted, 0 kept\), ")

    def test_other_files_are_skipped(self):
        other = os.path.join(self.root, "issue.cbr")
        Path(other).write_bytes(b"Rar!")
        optimizer.hook(self.arguments(other, "issue.cbr"))
        optimizer.hook(self.arguments(os.path.join(self.root, "missing.cbz"), "missing.cbz"))
        self.assertEqual(len(self.messages), 2)
        for message in self.messages:
            self.assertRegex(message, r"^comic optimize: skipping .* \(not a CBZ file\)$")
        self.assertEqual(Path(other).read_bytes(), b"Rar!")

    def test_failure_is_logged_and_never_raised(self):
        broken = os.path.join(self.root, "issue.cbz")
        Path(broken).write_bytes(b"this is not a zip archive")
        optimizer.hook(self.arguments(broken))
        self.assertEqual(len(self.messages), 1)
        self.assertRegex(self.messages[0], r"^comic optimize: FAILED for .*issue\.cbz: ")
        self.assertEqual(Path(broken).read_bytes(), b"this is not a zip archive")

    def test_missing_arguments_exit_with_a_message(self):
        with self.assertRaises(SystemExit) as stopped:
            optimizer.hook(["only", "three", "arguments"])
        self.assertRegex(stopped.exception.code, r"^expected Comicarr extra-script arguments")


class ConfigureHookTests(OptimizerTestCase):
    SCRIPT_PATH = "/scripts/optimize-comic.py"

    def configure(self, text, mode=0o640):
        path = os.path.join(self.root, "config.ini")
        Path(path).write_text(text)
        os.chmod(path, mode)
        optimizer.configure_hook(path, self.SCRIPT_PATH)
        return path

    def read(self, path):
        parser = configparser.ConfigParser(interpolation=None)
        parser.read(path)
        return parser

    def assertConfigured(self, path):
        section = self.read(path)["PostProcess"]
        self.assertEqual(section["enable_extra_scripts"], "True")
        self.assertEqual(section["extra_scripts"], self.SCRIPT_PATH)

    def test_keys_are_set_in_the_postprocess_section_only(self):
        path = self.configure(
            "[General]\ncomic_dir = /comics\nextra_scripts = /not/this/one\n\n"
            "[PostProcess]\npost_processing = True\nEnable_Extra_Scripts = False\n"
            "# extra_scripts = /commented/out\n\n"
            "[Torrents]\nenable_torrents = False\n"
        )
        self.assertConfigured(path)
        config = self.read(path)
        self.assertEqual(config["General"]["extra_scripts"], "/not/this/one")
        self.assertEqual(config["General"]["comic_dir"], "/comics")
        self.assertEqual(config["PostProcess"]["post_processing"], "True")
        self.assertEqual(config["Torrents"]["enable_torrents"], "False")
        self.assertIn("# extra_scripts = /commented/out\n", Path(path).read_text())
        self.assertEqual(os.stat(path).st_mode & 0o777, 0o640)
        self.assertEqual(self.messages, ["comicarr extra script set to " + self.SCRIPT_PATH])

    def test_section_is_added_when_missing(self):
        self.assertConfigured(self.configure("[General]\ncomic_dir = /comics\n"))

    def test_keys_are_added_to_a_section_at_the_end_of_the_file(self):
        config = "[General]\ncomic_dir = /comics\n\n[PostProcess]\npost_processing = True\n"
        self.assertConfigured(self.configure(config))

    def test_configured_file_is_not_rewritten(self):
        path = self.configure("[PostProcess]\nenable_extra_scripts = False\n")
        os.utime(path, (OLD, OLD))
        before = Path(path).read_bytes()
        self.messages.clear()

        optimizer.configure_hook(path, self.SCRIPT_PATH)

        self.assertEqual(Path(path).read_bytes(), before)
        self.assertEqual(os.stat(path).st_mtime, OLD)
        self.assertEqual(self.messages, ["comicarr extra script already configured"])

    def test_missing_config_is_left_for_the_next_start(self):
        path = os.path.join(self.root, "config.ini")
        optimizer.configure_hook(path, self.SCRIPT_PATH)
        self.assertFalse(os.path.exists(path))
        self.assertEqual(len(self.messages), 1)
        self.assertIn("does not exist yet", self.messages[0])


class CommandLineTests(OptimizerTestCase):
    def run_script(self, *args):
        return subprocess.run([sys.executable, "-B", str(SCRIPT), *args], capture_output=True, text=True, timeout=120)

    def test_backfill(self):
        path = write_archive(os.path.join(self.root, "comics", "issue.cbz"), small_pages(1))
        before = sha(path)
        dry = self.run_script("--backfill", os.path.join(self.root, "comics"), "--dry-run")
        self.assertEqual((dry.returncode, dry.stderr), (0, ""))
        self.assertIn("issue.cbz: would optimize", dry.stdout)
        self.assertEqual(sha(path), before)

        done = self.run_script("--backfill", os.path.join(self.root, "comics"))
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        self.assertIn("optimized (1 pages converted, 0 kept)", done.stdout)
        self.assertMarked(path)

        Path(self.root, "comics", "broken.cbz").write_bytes(b"this is not a zip archive")
        failed = self.run_script("--backfill", os.path.join(self.root, "comics"))
        self.assertEqual(failed.returncode, 1)
        self.assertIn("already optimized", failed.stdout)
        self.assertIn("FAILED", failed.stdout)

    def test_import_hook(self):
        path = write_archive(os.path.join(self.root, "comics", "Series", "issue.cbz"), small_pages(1))
        done = self.run_script("Some.Release-GROUP", "/downloads/complete/x", "issue.cbz", path, "{}")
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        self.assertIn("optimized (1 pages converted, 0 kept)", done.stdout)
        self.assertMarked(path)

    def test_configure_hook(self):
        config = os.path.join(self.root, "config.ini")
        Path(config).write_text("[PostProcess]\nenable_extra_scripts = False\n")
        done = self.run_script("--configure-hook", config, "/scripts/optimize-comic.py")
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        self.assertIn("extra_scripts = /scripts/optimize-comic.py\n", Path(config).read_text())


class DeploymentTests(unittest.TestCase):
    def test_settings_are_the_documented_ones(self):
        # docs/comicarr.md states these, and archives converted with them are never redone.
        self.assertEqual((optimizer.MAX_HEIGHT, optimizer.QUALITY, optimizer.STRIP_ASPECT), (2400, 92, 2))

    def test_script_survives_flux_substitution(self):
        # Flux post-build substitution rewrites "${...}" in the ConfigMap that ships the script.
        self.assertNotIn("${", SCRIPT.read_text())


if __name__ == "__main__":
    unittest.main()
