#!/usr/bin/env python3
"""Render a deck to slide PNGs + grid.png: render.py DECK [OUTDIR] [--dpi 80] [--soffice PATH] [--pdftoppm PATH]
Vendored from docker/box-display/pptx for the app-managed deck runtime (tools by absolute path).
Refuses macro-capable decks and decks with external (non-hyperlink) relationships, then converts with LibreOffice."""
import argparse
import glob
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from grid import make_grid  # noqa: E402

MACRO_EXT = (".pptm", ".potm", ".ppsm", ".ppam")
REL = re.compile(rb"<Relationship\b[^>]*>")


def unsafe(deck):
    """Why this deck must not be opened by LibreOffice, or None."""
    if deck.lower().endswith(MACRO_EXT):
        return "macro-enabled file type"
    try:
        z = zipfile.ZipFile(deck)
    except (zipfile.BadZipFile, OSError):
        return "not a readable .pptx (zip) file"
    with z:
        names = z.namelist()
        if any(n.lower().endswith("vbaproject.bin") for n in names):
            return "contains a VBA macro project (vbaProject.bin)"
        for n in names:
            if not n.endswith(".rels"):
                continue
            for m in REL.findall(z.read(n)):
                if b'TargetMode="External"' in m and not re.search(rb'Type="[^"]*/hyperlink"', m):
                    t = re.search(rb'Target="([^"]*)"', m)
                    return "external link in %s (%s): linked images/media would be fetched; embed them instead" % (
                        n, t.group(1).decode("utf8", "replace") if t else "?")
    return None


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("deck")
    ap.add_argument("outdir", nargs="?")
    ap.add_argument("--dpi", type=int, default=80)
    ap.add_argument("--soffice", default="soffice")
    ap.add_argument("--pdftoppm", default="pdftoppm")
    a = ap.parse_args(argv)
    deck = os.path.abspath(a.deck)
    why = unsafe(deck)
    if why:
        print("refusing to render %s: %s" % (deck, why), file=sys.stderr)
        return 2
    stem = os.path.splitext(os.path.basename(deck))[0]
    out = os.path.abspath(a.outdir or os.path.join(os.path.dirname(deck), stem + "-render"))
    os.makedirs(out, exist_ok=True)
    for old in glob.glob(os.path.join(out, "slide-*.png")):
        os.remove(old)
    with tempfile.TemporaryDirectory(prefix="render-") as tmp:
        src = os.path.join(tmp, "deck.pptx")
        shutil.copyfile(deck, src)
        try:
            r = subprocess.run(
                [a.soffice, "--headless", "--norestore", "-env:UserInstallation=file://" + os.path.join(tmp, "profile"),
                 "--convert-to", "pdf", "--outdir", tmp, src],
                capture_output=True, text=True, timeout=180)
        except (subprocess.TimeoutExpired, FileNotFoundError) as e:
            print("soffice failed: %s" % e, file=sys.stderr)
            return 1
        pdf = os.path.join(tmp, "deck.pdf")
        if r.returncode != 0 or not os.path.exists(pdf):
            print("soffice failed:\n%s%s" % (r.stdout, r.stderr), file=sys.stderr)
            return 1
        r = subprocess.run([a.pdftoppm, "-r", str(a.dpi), "-png", pdf, os.path.join(out, "slide")], capture_output=True, text=True)
        if r.returncode != 0:
            print("pdftoppm failed: " + r.stderr, file=sys.stderr)
            return 1
    # pdftoppm pads the number to the page count's width: normalise to two digits.
    fixed = []
    for p in glob.glob(os.path.join(out, "slide-*.png")):
        q = os.path.join(out, "slide-%02d.png" % int(re.search(r"slide-(\d+)\.png$", p).group(1)))
        if q != p:
            os.replace(p, q)
        fixed.append(q)
    fixed.sort()
    if not fixed:
        print("no slides rendered", file=sys.stderr)
        return 1
    for p in fixed:
        print(p)
    print(make_grid(fixed, os.path.join(out, "grid.png"), 3))
    return 0


if __name__ == "__main__":
    sys.exit(main())
