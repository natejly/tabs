#!/usr/bin/env python3
"""Labeled thumbnail montage of slide PNGs: grid.py PNG... [-o grid.png] [--cols 3]"""
import argparse
import sys

from PIL import Image, ImageDraw


def make_grid(paths, out, cols=3, thumb_w=480):
    """Tile the images (numbered 1..n in a corner) into one PNG at `out`; returns `out`."""
    ims = [Image.open(p).convert("RGB") for p in paths]
    if not ims:
        raise ValueError("no images")
    thumbs = [im.resize((thumb_w, max(1, round(thumb_w * im.height / im.width))), Image.LANCZOS) for im in ims]
    th = max(t.height for t in thumbs)
    gap = 12
    cols = max(1, min(cols, len(thumbs)))
    rows = -(-len(thumbs) // cols)
    sheet = Image.new("RGB", (cols * (thumb_w + gap) + gap, rows * (th + gap) + gap), (90, 90, 90))
    d = ImageDraw.Draw(sheet)
    for i, t in enumerate(thumbs):
        x, y = gap + (i % cols) * (thumb_w + gap), gap + (i // cols) * (th + gap)
        sheet.paste(t, (x, y))
        d.rectangle([x, y, x + 34, y + 24], fill=(0, 0, 0))
        d.text((x + 8, y + 6), str(i + 1), fill=(255, 255, 255))
    sheet.save(out)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("pngs", nargs="+")
    ap.add_argument("-o", "--out", default="grid.png")
    ap.add_argument("--cols", type=int, default=3)
    a = ap.parse_args(argv)
    print(make_grid(a.pngs, a.out, a.cols))


if __name__ == "__main__":
    sys.exit(main())
