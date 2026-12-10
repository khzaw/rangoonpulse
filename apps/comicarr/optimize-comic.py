#!/usr/bin/env python3
"""Shrink CBZ pages for screen reading: downscale to a maximum height and re-encode as WebP.

Modes (run with Comicarr's own Python, which ships Pillow with WebP support):

  optimize-comic.py NZB_NAME NZB_FOLDER FILENAME PATH METADATA_JSON
      Comicarr post-processing extra-script call; PATH is the placed archive.
  optimize-comic.py --backfill DIR [DIR ...] [--keep-originals DIR] [--dry-run]
      Optimize every CBZ under the directories, largest first.
  optimize-comic.py --configure-hook CONFIG_INI SCRIPT_PATH
      Enable this script as Comicarr's post-processing extra script.

A page more than twice as tall as it is wide is a vertical-scroll strip, as in webtoons. It is
read at full width, so it keeps its size and is only re-encoded.

Page order, names (apart from the extension), and non-image entries such as ComicInfo.xml are
kept. Rewrites go to a dot-prefixed temporary file, which BookOrbit and the scanner ignore, and
replace the archive atomically after verification. Archives already processed carry a marker in
the ZIP comment and are skipped.

A run can be killed at any point: the archive stays untouched until its verified replacement,
and every run writes its own temporary file, so concurrent runs never write into each other's.
A temporary file that has been idle for an hour belongs to a killed run and is removed.
"""

import io
import os
import secrets
import shutil
import sys
import time
import zipfile

from PIL import Image, ImageOps

MAX_HEIGHT = 2400
# A page more than this many times as tall as it is wide is a vertical-scroll strip. The height
# limit suits pages read a screenful at a time; a strip is scrolled at full width, so the limit
# would only make it narrower: 800x12000 would become 160x2400.
STRIP_ASPECT = 2
# WebP cannot store more than this many pixels along either side.
WEBP_MAX_SIDE = 16383
QUALITY = 92
MARKER = b"rangoonpulse-comic-optimize:v2"
REENCODE_EXTS = (".jpg", ".jpeg", ".png", ".bmp", ".tif", ".tiff")
TMP_SUFFIX = ".optimizing.tmp"
# A live run writes to its temporary file every few seconds, so an hour of silence means the run
# that owned it was killed.
STALE_TMP_SECONDS = 3600
# Written data that has not reached the NAS counts against the container memory limit and cannot
# be reclaimed, so sync at this interval instead of letting a burst of copied entries pile up.
SYNC_BYTES = 32 * 1024 * 1024
EXIF_ORIENTATION = 0x0112
TRANSPOSING_ORIENTATIONS = (2, 3, 4, 5, 6, 7, 8)
SIDEWAYS_ORIENTATIONS = (5, 6, 7, 8)


def log(message):
    print(message, flush=True)


def sync(handle):
    handle.flush()
    os.fsync(handle.fileno())


def split_ext(name):
    base, ext = os.path.splitext(name)
    return base, ext.lower()


def displayed_size(im):
    """Return an image's EXIF orientation and the size it has once that is applied."""
    orientation = im.getexif().get(EXIF_ORIENTATION, 1)
    if orientation in SIDEWAYS_ORIENTATIONS:
        return orientation, im.height, im.width
    return orientation, im.width, im.height


def needs_downscale(width, height):
    """Tell whether a page of this size is downscaled; a strip never is."""
    return MAX_HEIGHT < height <= STRIP_ASPECT * width


def webp_needs_downscale(data):
    try:
        with Image.open(io.BytesIO(data)) as im:
            return needs_downscale(*displayed_size(im)[1:])
    except Exception:
        return False


def entry_needs_work(zf, info):
    if info.is_dir():
        return False
    ext = split_ext(info.filename)[1]
    if ext in REENCODE_EXTS:
        return True
    return ext == ".webp" and webp_needs_downscale(zf.read(info))


def encode_page(data):
    """Return WebP bytes for a page, or None when the original should be kept.

    Raises when the page cannot be decoded or does not fit in WebP; the caller keeps it then too.
    """
    with Image.open(io.BytesIO(data)) as source:
        if getattr(source, "n_frames", 1) > 1:
            return None
        icc_profile = source.info.get("icc_profile")
        orientation, full_width, full_height = displayed_size(source)
        downscale = needs_downscale(full_width, full_height)
        size = (full_width, full_height)
        if downscale:
            size = (max(1, round(full_width * MAX_HEIGHT / full_height)), MAX_HEIGHT)
        if max(size) > WEBP_MAX_SIDE:
            raise ValueError("%dx%d is more than WebP's %d pixels a side" % (size + (WEBP_MAX_SIDE,)))
        box = None
        if downscale and source.format == "JPEG":
            # A page at least four times the target height is shrunk by the decoder, so that it
            # fits in memory. That shrink is a block average, which is why it stops at twice the
            # target height and leaves the rest to the resize filter.
            sideways = orientation in SIDEWAYS_ORIENTATIONS
            shrunk = source.draft(None, (2 * MAX_HEIGHT, 1) if sideways else (1, 2 * MAX_HEIGHT))
            # The decoder rounds odd sizes up; the box is the part of its output that holds the
            # page. A transposed page would need the box transposed too, so it goes without and
            # is stretched by less than a pixel.
            if shrunk and orientation not in TRANSPOSING_ORIENTATIONS:
                box = shrunk[1]
        # Transpose and convert the decoded image itself: each extra full-size copy of a large
        # page costs hundreds of megabytes.
        source.load()
        ImageOps.exif_transpose(source, in_place=True)
        has_alpha = source.mode in ("RGBA", "LA", "PA") or (source.mode == "P" and "transparency" in source.info)
        mode = "RGBA" if has_alpha else "RGB"
        im = source if source.mode == mode else source.convert(mode)
        if downscale:
            im = im.resize(size, Image.LANCZOS, box=box, reducing_gap=3.0)
        options = {"quality": QUALITY, "method": 4}
        if icc_profile:
            options["icc_profile"] = icc_profile
        out = io.BytesIO()
        im.save(out, "WEBP", **options)
    encoded = out.getvalue()
    if not downscale and len(encoded) >= len(data):
        return None
    return encoded


def temp_name(path):
    """Return a dot-prefixed sibling of path that no other run uses."""
    directory, filename = os.path.split(path)
    return os.path.join(directory, ".%s.%s%s" % (filename, secrets.token_hex(4), TMP_SUFFIX))


def remove_if_present(path):
    try:
        os.remove(path)
    except FileNotFoundError:
        pass


def remove_stale_temps(directory, names):
    """Remove the temporary files of killed runs; a live run's file was written to recently."""
    now = time.time()
    for name in names:
        if not (name.startswith(".") and name.endswith(TMP_SUFFIX)):
            continue
        full = os.path.join(directory, name)
        try:
            if now - os.stat(full).st_mtime < STALE_TMP_SECONDS:
                continue
            os.remove(full)
        except FileNotFoundError:
            continue
        log("removed stale temporary file %s" % full)


def copy_synced(source, target):
    """Copy a file like shutil.copy2, syncing as it goes and completing it atomically."""
    tmp = temp_name(target)
    try:
        with open(source, "rb") as reader, open(tmp, "xb") as writer:
            for chunk in iter(lambda: reader.read(SYNC_BYTES), b""):
                writer.write(chunk)
                sync(writer)
        shutil.copystat(source, tmp)
        os.replace(tmp, target)
    finally:
        remove_if_present(tmp)


def optimize_archive(path, keep_originals=None, library_root=None, dry_run=False):
    """Optimize one CBZ in place. Returns (status, old_bytes, new_bytes)."""
    before = os.stat(path)
    with zipfile.ZipFile(path) as zf:
        if zf.comment.startswith(MARKER):
            return "already optimized", before.st_size, before.st_size
        if not any(entry_needs_work(zf, info) for info in zf.infolist()):
            return "nothing to do", before.st_size, before.st_size
    if dry_run:
        return "would optimize", before.st_size, before.st_size

    directory = os.path.dirname(path)
    tmp = temp_name(path)
    try:
        converted = kept = unsynced = 0
        with open(tmp, "xb") as raw:
            with zipfile.ZipFile(path) as src, zipfile.ZipFile(raw, "w", allowZip64=True) as dst:
                infos = src.infolist()
                taken = {info.filename.lower() for info in infos}
                for info in infos:
                    if unsynced >= SYNC_BYTES:
                        sync(raw)
                        unsynced = 0
                    data = src.read(info)
                    base, ext = split_ext(info.filename)
                    encoded = None
                    if not info.is_dir() and (ext in REENCODE_EXTS or (ext == ".webp" and webp_needs_downscale(data))):
                        new_name = base + ".webp"
                        if ext != ".webp" and new_name.lower() in taken:
                            new_name = None
                        try:
                            encoded = encode_page(data) if new_name else None
                        except Exception as error:
                            log("  keeping %s: %s" % (info.filename, error))
                        if encoded is None:
                            kept += 1
                    if encoded is None:
                        dst.writestr(info, data)
                        unsynced += len(data)
                        continue
                    taken.add(new_name.lower())
                    page = zipfile.ZipInfo(new_name, date_time=info.date_time)
                    page.compress_type = zipfile.ZIP_STORED
                    page.external_attr = info.external_attr
                    dst.writestr(page, encoded)
                    unsynced += len(encoded)
                    converted += 1
                dst.comment = MARKER + b" webp q%d h%d" % (QUALITY, MAX_HEIGHT)
            sync(raw)

        with zipfile.ZipFile(tmp) as check:
            if check.testzip() is not None or len(check.infolist()) != len(infos):
                raise RuntimeError("verification of the rewritten archive failed")

        current = os.stat(path)
        if (current.st_size, current.st_mtime_ns) != (before.st_size, before.st_mtime_ns):
            raise RuntimeError("archive changed while it was being optimized")

        if keep_originals:
            backup = os.path.join(keep_originals, os.path.relpath(path, library_root or directory))
            if not os.path.exists(backup):
                os.makedirs(os.path.dirname(backup), exist_ok=True)
                try:
                    os.link(path, backup)
                except OSError:
                    copy_synced(path, backup)

        os.chmod(tmp, before.st_mode & 0o777)
        os.replace(tmp, path)
    finally:
        remove_if_present(tmp)
    after = os.path.getsize(path)
    return "optimized (%d pages converted, %d kept)" % (converted, kept), before.st_size, after


def human(size):
    return "%.1fMB" % (size / 1048576)


def report(path, status, old, new):
    if old != new:
        log("%s: %s, %s -> %s (%.0f%%)" % (path, status, human(old), human(new), 100.0 * new / old))
    else:
        log("%s: %s (%s)" % (path, status, human(old)))


def find_archives(root, clean):
    found = []
    for directory, subdirs, files in os.walk(root):
        subdirs[:] = [d for d in subdirs if not d.startswith(".")]
        if clean:
            remove_stale_temps(directory, files)
        for name in files:
            if not name.startswith(".") and name.lower().endswith(".cbz"):
                found.append(os.path.join(directory, name))
    return found


def backfill(args):
    roots, keep_originals, dry_run = [], None, False
    remaining = list(args)
    while remaining:
        arg = remaining.pop(0)
        if arg == "--keep-originals":
            keep_originals = remaining.pop(0)
        elif arg == "--dry-run":
            dry_run = True
        else:
            roots.append(arg)
    if not roots:
        sys.exit("usage: optimize-comic.py --backfill DIR [DIR ...] [--keep-originals DIR] [--dry-run]")

    jobs = []
    for root in roots:
        jobs.extend((os.path.getsize(path), path, root) for path in find_archives(root, clean=not dry_run))
    jobs.sort(reverse=True)
    log("%d archives, %s total" % (len(jobs), human(sum(size for size, _, _ in jobs))))

    total_old = total_new = failures = 0
    started = time.time()
    for index, (_, path, root) in enumerate(jobs, 1):
        log("[%d/%d] %s" % (index, len(jobs), path))
        try:
            status, old, new = optimize_archive(path, keep_originals, root, dry_run)
        except Exception as error:
            failures += 1
            log("  FAILED: %s" % error)
            continue
        total_old += old
        total_new += new
        report(path, status, old, new)
    log(
        "done in %.0fs: %s -> %s, %d failures"
        % (time.time() - started, human(total_old), human(total_new), failures)
    )
    sys.exit(1 if failures else 0)


def configure_hook(config_path, script_path):
    if not os.path.exists(config_path):
        log("%s does not exist yet; the hook is configured on the next start" % config_path)
        return
    want = {"enable_extra_scripts": "True", "extra_scripts": script_path}
    with open(config_path) as handle:
        lines = handle.readlines()

    out, seen, section = [], set(), None

    def add_missing():
        for key in want:
            if key not in seen:
                out.append("%s = %s\n" % (key, want[key]))

    for line in lines:
        stripped = line.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            if section == "PostProcess":
                add_missing()
            section = stripped[1:-1]
        elif section == "PostProcess" and "=" in stripped and not stripped.startswith(("#", ";")):
            key = stripped.split("=", 1)[0].strip().lower()
            if key in want:
                line = "%s = %s\n" % (key, want[key])
                seen.add(key)
        out.append(line)
    if section == "PostProcess":
        add_missing()
    elif "PostProcess" not in {l.strip()[1:-1] for l in lines if l.strip().startswith("[")}:
        out.append("\n[PostProcess]\n")
        add_missing()

    if out == lines:
        log("comicarr extra script already configured")
        return
    tmp = config_path + ".hook.tmp"
    with open(tmp, "w") as handle:
        handle.writelines(out)
    os.chmod(tmp, os.stat(config_path).st_mode & 0o777)
    os.replace(tmp, config_path)
    log("comicarr extra script set to %s" % script_path)


def hook(args):
    if len(args) < 4:
        sys.exit("expected Comicarr extra-script arguments: NZB_NAME NZB_FOLDER FILENAME PATH METADATA_JSON")
    path = args[3] if os.path.isfile(args[3]) else os.path.join(args[3], args[2])
    if not path.lower().endswith(".cbz") or not os.path.isfile(path):
        log("comic optimize: skipping %s (not a CBZ file)" % path)
        return
    try:
        directory = os.path.dirname(path)
        remove_stale_temps(directory, os.listdir(directory))
        report(path, *optimize_archive(path))
    except Exception as error:
        log("comic optimize: FAILED for %s: %s" % (path, error))


def main():
    args = sys.argv[1:]
    if args[:1] == ["--backfill"]:
        backfill(args[1:])
    elif args[:1] == ["--configure-hook"] and len(args) == 3:
        configure_hook(args[1], args[2])
    else:
        hook(args)


if __name__ == "__main__":
    main()
