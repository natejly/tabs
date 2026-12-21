# usage: crop.py <png> <x> <y> <w> <h> [scale]   crops in place (pixels, top-left origin); optional integer upscale for reading small details
import sys
from PIL import Image
f, x, y, w, h = sys.argv[1], *map(int, sys.argv[2:6])
k = int(sys.argv[6]) if len(sys.argv) > 6 else 1
im = Image.open(f).convert('RGBA').crop((x, y, x + w, y + h))
if k > 1: im = im.resize((w * k, h * k), Image.NEAREST)
im.save(f)
