#!/usr/bin/env python3
"""Build Panel Sans, the control panel's own cut of Geist, and the numerals of its clock.

    uv run --no-project --with fonttools==4.69.1 --with brotli==1.2.1 python scripts/build_panel_sans.py

Panel Sans is Geist with a straight l, a t of two plain bars and a 1 without a
foot, kept to Latin and to the weights the panel sets. This writes the font and
the NUMERALS table in looks.js. Geist is under the SIL Open Font License 1.1,
which stays in the name table of the font.
"""

import io
import pathlib
import re
import urllib.request

from fontTools import subset
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables.TupleVariation import TupleVariation
from fontTools.varLib import instancer

GEIST = "https://raw.githubusercontent.com/google/fonts/87a44ad3d4535f7b3a5a715a08e8944f144afd06/ofl/geist/Geist%5Bwght%5D.ttf"
APP = pathlib.Path(__file__).resolve().parent.parent / "apps" / "exposure-control"
LIGHT, HEAVY = 400, 600
CLOCK_WEIGHT = 500
CLOCK_TOP = 726
FEATURES = ["kern", "mark", "ccmp", "locl", "calt", "case"]
CHARACTERS = [*range(0x20, 0x7F), *range(0xA0, 0x180), *map(ord, "–—‘’“”•…€←↑→↓−×")]

# Each numeral as one stroke, by the numbers of its outline points: pieces in
# order, the left side of each before the slash and the right side after it.
# Neighbours follow the outline; other pairs are joined inside the shape.
STROKES = {
    "0": ["7 8/2 1", "8 9/1 0", "5 6/4 3", "6 7/3 2"],
    "1": ["3 4 5 6/2 1", "6 7/1 0"],
    "2": ["5 6/4 3", "6 7/3 2", "7 8/2 1", "8 9/1 0", "9 10/0 11"],
    "3": ["12 13/11 10", "13 14/10 9", "14 15 5/9 8", "5 6/8 7", "7 8/6 5", "8 16 17/5 4", "17 18/4 3", "0 1/3 2"],
    "4": ["0 1 12 13/10 9 6 5", "13/5 4", "13 11/4 3", "11/3 2", "11 12 6 7/2 1 9 8"],
    "5": ["10 11/9 8", "11 12/8 7", "12 13/7 6", "13 14/6 5", "14 15/5 4", "15 16/4 3", "0 1/3 2"],
    "6": ["4 5/3 2", "5 6 14/2 1", "14 15/1 0", "11 12/10 9", "12 13/9 8", "13 14/8 7"],
    "7": ["3 4/2 1", "4 5/1", "5 6/1 0"],
    "8": ["13 3 4/20 19", "4 5/19 18", "5 6/18 17", "6 7 13/17 16", "13 14/16 2 1", "14 15/1 0", "11 12/10 9", "12 13/9 8 16"],
    "9": ["5 6/12 11", "6 7/15 14", "7 8/14 13", "8 9/13 12 4", "9 10/4 3", "0 1/3 2"],
}


def at_weight(source, weight):
    return instancer.instantiateVariableFont(TTFont(io.BytesIO(source)), {"wght": weight})


def outline(font, name):
    """The points a glyph's outline passes through, and the curve from each to the next."""
    pen = DecomposingRecordingPen(font.getGlyphSet())
    font.getGlyphSet()[name].draw(pen)
    points, curves = [], {}
    for operator, args in pen.value:
        if operator == "lineTo":
            curves[len(points) - 1] = [points[-1], args[0]]
        elif operator == "qCurveTo":
            *controls, end = args
            curve = [points[-1]]
            for control, following in zip(controls, [*controls[1:], None]):
                curve += [control, middle(control, following) if following else end]
            curves[len(points) - 1] = curve
        if args:
            points.append(args[-1])
    return points, curves


def middle(a, b):
    return ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)


def two_bars(font):
    """The t as a stem that runs straight to the baseline and the bar across it."""
    points, _ = outline(font, "t")
    stem = [x for x, y in points if y > 600]
    top = max(y for _, y in points)
    bar = points[-4:]
    left, low, high = min(x for x, _ in bar), min(y for _, y in bar), max(y for _, y in bar)
    right = max(stem) + (min(stem) - left) * 1.12
    boxes = [(min(stem), 0, max(stem), top), (left, low, right, high)]
    corners = [corner for a, b, c, d in boxes for corner in ((a, b), (a, d), (c, d), (c, b))]
    return [(round(x), round(y)) for x, y in corners], round(right + left * 0.62)


def panel_sans(source):
    light, light_width = two_bars(at_weight(source, LIGHT))
    heavy, heavy_width = two_bars(at_weight(source, HEAVY))
    font = instancer.instantiateVariableFont(TTFont(io.BytesIO(source), recalcTimestamp=False), {"wght": (LIGHT, LIGHT, HEAVY)})
    for table in font["cmap"].tables:
        if ord("l") in table.cmap:
            table.cmap[ord("l")] = "l.ss03"
    pen = TTGlyphPen(None)
    for box in (light[:4], light[4:]):
        pen.moveTo(box[0])
        for corner in box[1:]:
            pen.lineTo(corner)
        pen.closePath()
    font["glyf"]["t"] = pen.glyph()
    font["hmtx"]["t"] = (light_width, min(x for x, _ in light))
    moves = [(b[0] - a[0], b[1] - a[1]) for a, b in zip(light, heavy)]
    kept = font["gvar"].variations
    font["gvar"].variations = {name: kept[name] if name in kept else [] for name in font.getGlyphOrder()}
    font["gvar"].variations["t"] = [TupleVariation({"wght": (0, 1, 1)}, [*moves, (0, 0), (heavy_width - light_width, 0), (0, 0), (0, 0)])]
    del font["HVAR"]  # Widths then follow each glyph's own points.
    options = subset.Options(layout_features=FEATURES, name_IDs=["*"], notdef_outline=True, hinting=False)
    options.drop_tables += ["meta"]
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=CHARACTERS)
    subsetter.subset(font)
    for record in font["name"].names:
        if record.nameID in (1, 3, 4, 6, 16):
            record.string = str(record).replace("Geist", "PanelSans" if record.nameID == 6 else "Panel Sans")
    font.flavor = "woff2"
    return font


def numerals(source):
    font = at_weight(source, CLOCK_WEIGHT)
    rows = []
    for digit, pieces in STROKES.items():
        name = font.getBestCmap()[ord(digit)]
        points, curves = outline(font, name)

        def side(text):
            path = [int(number) for number in text.split()]
            curve = [points[path[0]]]
            for a, b in zip(path, path[1:]):
                step = curves.get(a) if b == a + 1 else curves.get(b, [])[::-1] if b == a - 1 else None
                if not step or len(step) == 2:
                    step = [points[a], middle(points[a], points[b]), points[b]]
                curve += step[1:]
            if len(path) == 2 and len(curve) == 3 and curve[1] == middle(curve[0], curve[2]):
                del curve[1]
            return " ".join(f"{round(x)} {round(CLOCK_TOP - y)}" for x, y in curve)

        rows.append(f"    {digit}: [{font['hmtx'][name][0]}, '" + "|".join("/".join(map(side, piece.split("/"))) for piece in pieces) + "'],")
    return "\n".join(rows)


def main():
    with urllib.request.urlopen(GEIST, timeout=30) as response:
        source = response.read()
    font = APP / "panel-sans.woff2"
    panel_sans(source).save(font)
    looks = APP / "looks.js"
    table = f"const NUMERALS = {{\n{numerals(source)}\n  }};"
    text, found = re.subn(r"const NUMERALS = \{.*?\n  \};", lambda _: table, looks.read_text(), flags=re.DOTALL)
    if found != 1:
        raise SystemExit("looks.js has no NUMERALS table")
    looks.write_text(text)
    print(f"{font.name}: {font.stat().st_size} bytes, numerals: {len(table)} characters")


if __name__ == "__main__":
    main()
