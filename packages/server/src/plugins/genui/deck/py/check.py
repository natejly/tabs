#!/usr/bin/env python3
"""Lint a .pptx for layout defects: check.py DECK [--json] [--min-pt N]
Prints `slide N: LEVEL kind: message (shape)`; exit 1 if any error. Text fit is an estimate (Pillow metrics), so keep ~10% slack."""
import argparse
import json
import os
import shutil
import subprocess
import sys

from lxml import etree
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE, PP_PLACEHOLDER
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from pptx.util import Emu

NS = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main", "p": "http://schemas.openxmlformats.org/presentationml/2006/main"}
EMU_IN = 914400
SAFE = 0.4  # inches
FOOTERS = {PP_PLACEHOLDER.SLIDE_NUMBER, PP_PLACEHOLDER.FOOTER, PP_PLACEHOLDER.DATE}
TITLES = {PP_PLACEHOLDER.TITLE, PP_PLACEHOLDER.CENTER_TITLE, PP_PLACEHOLDER.VERTICAL_TITLE}
FALLBACK_FONTS = ["/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
                  "/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Helvetica.ttc", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]
METRIC = {"carlito", "caladea", "liberation sans", "liberation serif", "liberation mono", "arimo", "tinos", "cousine"}


def xp(el, path):
    return etree._Element.xpath(el, path, namespaces=NS)


class Rect:
    def __init__(self, l, t, r, b):
        self.l, self.t, self.r, self.b = l, t, r, b

    @property
    def area(self):
        return max(0, self.r - self.l) * max(0, self.b - self.t)

    def inter(self, o):
        return Rect(max(self.l, o.l), max(self.t, o.t), min(self.r, o.r), min(self.b, o.b)).area

    def contains(self, o, tol=0.02):
        return self.l - tol <= o.l and self.t - tol <= o.t and self.r + tol >= o.r and self.b + tol >= o.b


# ---------- fonts ----------
_fc, _fonts, _files = {}, {}, {}


def font_file(name, bold, italic):
    key = (name, bold, italic)
    if key not in _files:
        path = None
        if shutil.which("fc-match"):
            pat = "%s:%s:%s" % (name, "bold" if bold else "", "italic" if italic else "")
            try:
                got = subprocess.run(["fc-match", "-f", "%{family}|%{file}", pat], capture_output=True, text=True, timeout=10).stdout.split("|", 1)
                # only trust a real match or a metric-compatible alias; any other substitute (often very wide) would cause false overflows
                if len(got) == 2 and (name.lower() in got[0].lower() or got[0].split(",")[0].lower() in METRIC):
                    path = got[1].strip()
            except Exception:
                pass
        if not path or not os.path.exists(path):
            path = next((p for p in FALLBACK_FONTS if os.path.exists(p)), None)
        _files[key] = path
    return _files[key]


def text_width(text, name, bold, italic, size_pt):
    """Width in inches of text at size_pt."""
    path = font_file(name, bold, italic)
    f = None
    if path:
        if path not in _fonts:
            try:
                from PIL import ImageFont
                _fonts[path] = ImageFont.truetype(path, 100)
            except Exception:
                _fonts[path] = None
        f = _fonts[path]
    em = f.getlength(text) / 100 if f else 0.55 * len(text)
    return em * size_pt / 72


def installed_families():
    if not shutil.which("fc-list"):
        return None
    out = subprocess.run(["fc-list", ":", "family"], capture_output=True, text=True).stdout
    return {n.strip().lower() for line in out.splitlines() for n in line.split(",")}


# ---------- theme / inherited properties ----------
def theme_fonts(prs):
    try:
        theme = prs.slide_masters[0].part.part_related_by(RT.THEME)
        root = etree.fromstring(theme.blob)
        g = lambda k: (xp(root, "//a:%sFont/a:latin/@typeface" % k) or ["Calibri"])[0]
        return {"+mj-lt": g("major"), "+mn-lt": g("minor")}
    except Exception:
        return {"+mj-lt": "Calibri", "+mn-lt": "Calibri"}


def layout_ph(shape):
    try:
        for ph in shape.part.slide_layout.placeholders:
            if ph.placeholder_format.idx == shape.placeholder_format.idx:
                return ph
    except Exception:
        pass
    return None


def inherited_size(shape, lvl):
    """Font size (pt) from lstStyle / layout placeholder / master text styles, else None."""
    tag = "lvl%dpPr" % (lvl + 1)
    paths = ["a:lstStyle/a:%s/a:defRPr/@sz" % tag]
    for el in [shape._element.txBody] + ([layout_ph(shape)._element.txBody] if shape.is_placeholder and layout_ph(shape) is not None else []):
        if el is None:
            continue
        r = xp(el, paths[0])
        if r:
            return int(r[0]) / 100
    if shape.is_placeholder:
        t = shape.placeholder_format.type
        style = "titleStyle" if t in TITLES else ("otherStyle" if t in FOOTERS else "bodyStyle")
        try:
            m = shape.part.slide_layout.slide_master._element
            r = xp(m, "p:txStyles/p:%s/a:%s/a:defRPr/@sz" % (style, tag))
            if r:
                return int(r[0]) / 100
        except Exception:
            pass
    return None


def rgb_of(font):
    try:
        if font.color is not None and font.color.type is not None and font.color.rgb is not None:
            return str(font.color.rgb)
    except (AttributeError, TypeError):
        pass
    return None


def lum(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    c = [x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def ratio(a, b):
    x, y = sorted((lum(a), lum(b)), reverse=True)
    return (x + 0.05) / (y + 0.05)


def solid_fill(shape):
    """('rgb', hex) / ('theme', None) / None for a shape's own solid fill."""
    try:
        f = shape.fill
        if f.type != 1:  # MSO_FILL.SOLID
            return None
        try:
            return ("rgb", str(f.fore_color.rgb))
        except (AttributeError, TypeError):
            return ("theme", None)
    except Exception:
        return None


def bg_fill(part_el):
    r = xp(part_el, "p:cSld/p:bg/p:bgPr/a:solidFill/a:srgbClr/@val")
    if r:
        return ("rgb", r[0])
    s = xp(part_el, "p:cSld/p:bg//a:schemeClr/@val")
    if s:  # the usual theme backgrounds; anything else is unresolvable
        return ("rgb", {"bg1": "FFFFFF", "lt1": "FFFFFF", "tx1": "000000", "dk1": "000000"}[s[0]]) if s[0] in ("bg1", "lt1", "tx1", "dk1") else ("theme", None)
    return ("theme", None) if xp(part_el, "p:cSld/p:bg") else None


# ---------- text measuring ----------
def measure(shape, prs_fonts, width_in):
    """-> (height_in, max_line_in, words, [(para, size)]) for the shape's text laid out at width_in."""
    tf = shape.text_frame
    scale = 1.0
    na = xp(tf._txBody, "a:bodyPr/a:normAutofit/@fontScale")
    if na:
        scale = int(na[0]) / 100000
    is_title = shape.is_placeholder and shape.placeholder_format.type in TITLES
    total, maxw, runs_info = 0.0, 0.0, []
    for para in tf.paragraphs:
        lvl = para.level
        base = inherited_size(shape, lvl) or 18
        psz = para.font.size.pt if para.font.size else base
        marl = para._p.pPr.get("marL") if para._p.pPr is not None else None
        avail = width_in - (int(marl) / EMU_IN if marl else 0)
        toks = []  # (text, name, bold, italic, size)
        for r in para.runs:
            f = r.font
            name = f.name or ("+mj-lt" if is_title else "+mn-lt")
            name = prs_fonts.get(name, name)
            size = (f.size.pt if f.size else psz) * scale
            runs_info.append((r.text, size))
            for w in r.text.replace("\n", " ").replace("\x0b", " ").split(" "):
                toks.append((w + " ", name, bool(f.bold), bool(f.italic), size))
        size_max = max([t[4] for t in toks] or [psz * scale])
        ls = para.line_spacing
        mult = ls if isinstance(ls, float) else 1.0
        lh = (ls.pt / 72) if (ls is not None and not isinstance(ls, float)) else size_max * 1.2 * mult / 72
        lines, cur = 1, 0.0
        for text, name, b, i, size in toks:
            w = text_width(text, name, b, i, size)
            if cur and cur + text_width(text.rstrip(), name, b, i, size) > avail:
                lines, cur = lines + 1, 0.0
            cur += w
            maxw = max(maxw, min(cur, avail) if shape.text_frame.word_wrap is not False else cur)
        if not toks:
            lines = 1
        sb = para.space_before.pt / 72 if para.space_before is not None and not isinstance(para.space_before, float) else 0
        sa = para.space_after.pt / 72 if para.space_after is not None and not isinstance(para.space_after, float) else 0
        total += lines * lh + sb + sa
    words = len(tf.text.split())
    return total, maxw, words, runs_info


# ---------- the lint ----------
def check(path, min_pt=12.0):
    prs = Presentation(path)
    W, H = prs.slide_width / EMU_IN, prs.slide_height / EMU_IN
    scale = W / 13.333
    min_small, min_body = min_pt * scale, 14 * scale
    fonts_theme = theme_fonts(prs)
    out = []
    used_fonts = set()
    theme_noted = False

    def add(n, level, kind, msg, shape=None):
        out.append({"slide": n, "level": level, "kind": kind, "message": msg, "shape": shape.name if shape is not None else None})

    for n, slide in enumerate(prs.slides, 1):
        items, smalls, margins = [], [], []  # items: dicts in z-order
        for sh in slide.shapes:
            if sh.left is None or sh.top is None or sh.width is None or sh.height is None:
                continue
            r = Rect(sh.left / EMU_IN, sh.top / EMU_IN, (sh.left + sh.width) / EMU_IN, (sh.top + sh.height) / EMU_IN)
            ph = sh.placeholder_format.type if sh.is_placeholder else None
            is_pic = sh.shape_type == MSO_SHAPE_TYPE.PICTURE or hasattr(sh, "image")
            visual = is_pic or getattr(sh, "has_chart", False) or getattr(sh, "has_table", False)
            text = sh.has_text_frame and bool(sh.text_frame.text.strip())
            items.append({"sh": sh, "r": r, "ph": ph, "pic": is_pic, "visual": visual, "text": text, "fill": solid_fill(sh) if not visual else None})

            # g. empty placeholders
            if sh.is_placeholder and ph not in FOOTERS and not visual and sh.has_text_frame and not text:
                add(n, "error", "empty-placeholder", 'empty placeholder shows "Click to add text" in PowerPoint', sh)
            # f. image aspect
            if is_pic:
                try:
                    pw, ph_px = sh.image.size
                    cw = pw * (1 - sh.crop_left - sh.crop_right)
                    ch = ph_px * (1 - sh.crop_top - sh.crop_bottom)
                    if cw > 0 and ch > 0 and abs((sh.width / sh.height) / (cw / ch) - 1) > 0.02:
                        add(n, "error", "stretched", "picture shown at %.2f:1 but the image is %.2f:1 (set one dimension and scale, or crop)" % (sh.width / sh.height, cw / ch), sh)
                except Exception:
                    pass
            # a. bounds
            tol = 0.05
            if r.l < -tol or r.t < -tol or r.r > W + tol or r.b > H + tol:
                add(n, "error", "off-slide", "extends beyond the slide (%.2f,%.2f)-(%.2f,%.2f) in, slide is %.2f x %.2f" % (r.l, r.t, r.r, r.b, W, H), sh)
            elif text and ph not in FOOTERS and (r.l < SAFE or r.t < SAFE or r.r > W - SAFE or r.b > H - SAFE):
                margins.append(sh)

        text_items = [i for i in items if i["text"]]
        extents = []  # (item, est height, max line width)
        body_small = False
        words_body, bullets = 0, 0
        for it in text_items:
            sh = it["sh"]
            tf = sh.text_frame
            width = it["r"].r - it["r"].l - (tf.margin_left + tf.margin_right) / EMU_IN
            boxh = it["r"].b - it["r"].t - (tf.margin_top + tf.margin_bottom) / EMU_IN
            est, maxw, words, runs = measure(sh, fonts_theme, max(width, 0.1))
            it["est"], it["words"] = est, words
            # the text's real footprint (for overlap): boxes are often wider/taller than their text
            R, ml, mt = it["r"], tf.margin_left / EMU_IN, tf.margin_top / EMU_IN
            tw, th = min(maxw + ml + tf.margin_right / EMU_IN, R.r - R.l) if tf.word_wrap is not False else maxw + ml + tf.margin_right / EMU_IN, est + mt + tf.margin_bottom / EMU_IN
            al = tf.paragraphs[0].alignment
            l = R.l + ((R.r - R.l - tw) / 2 if al == PP_ALIGN.CENTER else (R.r - R.l - tw) if al == PP_ALIGN.RIGHT else 0)
            va = tf.vertical_anchor
            t = R.t + (((R.b - R.t) - th) / 2 if va == MSO_ANCHOR.MIDDLE else (R.b - R.t) - th if va == MSO_ANCHOR.BOTTOM else 0) if th < R.b - R.t else R.t
            it["tight"] = Rect(l, t, l + tw, t + th)
            extents.append((it, est + (tf.margin_top + tf.margin_bottom) / EMU_IN, maxw))
            if it["ph"] not in FOOTERS:  # c0. auto-fit: renderers disagree on shrink/grow
                if xp(tf._txBody, "a:bodyPr/a:normAutofit"):
                    add(n, "warn", "autofit", "text box shrinks text on overflow (normAutofit); set auto_size NONE / fit:'none' and size the box", sh)
                elif xp(tf._txBody, "a:bodyPr/a:spAutoFit"):
                    add(n, "warn", "autofit", "box resizes to fit text (spAutoFit); PowerPoint and LibreOffice grow it differently; set auto_size NONE and size the box", sh)
            # c. overflow
            if tf.auto_size == MSO_AUTO_SIZE.SHAPE_TO_FIT_TEXT:
                if it["r"].t + est + (tf.margin_top + tf.margin_bottom) / EMU_IN > H * 1.0:
                    add(n, "error", "overflow", "text (~%.1f in tall) runs past the slide bottom" % est, sh)
            elif est > boxh * 1.10 and est - boxh > 0.15:  # about one small line of slack is not a defect
                add(n, "error", "overflow", "text needs ~%.2f in but the box has %.2f in (%d%% too tall)" % (est, boxh, round(100 * (est / boxh - 1)) if boxh > 0 else 999), sh)
            if tf.word_wrap is False and it["r"].l + maxw + tf.margin_left / EMU_IN > W:
                add(n, "error", "off-slide", "unwrapped text line runs past the right edge", sh)
            # d. small text
            ph = it["ph"]
            for rn in tf.paragraphs:
                for r in rn.runs:
                    sz = (r.font.size.pt if r.font.size else (rn.font.size.pt if rn.font.size else inherited_size(sh, rn.level) or 18))
                    name = r.font.name
                    if name:
                        used_fonts.add(fonts_theme.get(name, name))
                    if sz < min_small - 0.05 and r.text.strip():
                        smalls.append((sz, r.text.strip()[:30], sh))
                        break
                    if sz < min_body - 0.05 and ph not in FOOTERS and len(rn.text.split()) >= 8:
                        body_small = True
            if ph not in TITLES and ph not in FOOTERS:
                words_body += words
                bullets = max(bullets, sum(1 for p in tf.paragraphs if len(p.text.split()) >= 2))
            # e. contrast
            for rn in tf.paragraphs:
                for r in rn.runs:
                    if not r.text.strip():
                        continue
                    fg = rgb_of(r.font) or rgb_of(rn.font)
                    if not fg:
                        continue
                    bg, known = None, True
                    own = it["fill"]
                    if own:
                        bg = own
                    else:
                        below = [j for j in items[:items.index(it)] if j["fill"] and j["r"].contains(it["r"], 0.3)]
                        pics = [j for j in items[:items.index(it)] if j["pic"] and j["r"].inter(it["r"]) > 0.5 * it["r"].area]
                        if pics:
                            known = False
                        elif below:
                            bg = below[-1]["fill"]
                        else:
                            bg = bg_fill(slide._element) or bg_fill(slide.slide_layout._element) or bg_fill(slide.slide_layout.slide_master._element)
                            bg = bg or ("rgb", "FFFFFF")
                    if not known or bg is None or bg[0] != "rgb":
                        if bg is not None and bg[0] == "theme" and not theme_noted:
                            add(0, "info", "contrast", "some backgrounds use theme colours; contrast on them was not checked")
                            theme_noted = True
                        continue
                    sz = r.font.size.pt if r.font.size else (inherited_size(sh, rn.level) or 18)
                    need = 3.0 if (sz >= 18 * scale or (sz >= 14 * scale and r.font.bold)) else 4.5
                    cr = ratio(fg, bg[1])
                    if cr < need:
                        add(n, "error", "contrast", "text #%s on #%s has contrast %.1f:1 (needs %.1f)" % (fg, bg[1], cr, need), sh)
                        break
                else:
                    continue
                break
        if smalls:
            add(n, "warn", "small-text", "%d runs under %.0fpt, e.g. %.0fpt %r" % (len(smalls), min_small, smalls[0][0], smalls[0][1]), smalls[0][2])
        if margins:
            add(n, "warn", "margin", "%d shape(s) inside the %.1f in safe margin: %s" % (len(margins), SAFE, ", ".join(m.name for m in margins[:4])))
        if body_small:
            add(n, "warn", "small-body", "body text under %.0fpt" % min_body)

        # b. overlap
        vis = [i for i in items if (i["text"] or i["visual"]) and i["ph"] not in FOOTERS]
        for a in range(len(vis)):
            for b in range(a + 1, len(vis)):
                x, y = vis[a], vis[b]
                if not (x["text"] or y["text"]) or (x["pic"] and x["r"].area > 0.9 * W * H) or (y["pic"] and y["r"].area > 0.9 * W * H):
                    continue
                xr, yr = x.get("tight", x["r"]), y.get("tight", y["r"])
                ia = xr.inter(yr)
                small = min(xr.area, yr.area)
                if small <= 0 or ia < 0.02 * small:
                    continue
                if (x["fill"] and x["r"].contains(y["r"])) or (y["fill"] and y["r"].contains(x["r"])):
                    continue
                add(n, "error", "overlap", "overlaps '%s' (%.0f%% of the smaller shape)" % (y["sh"].name, 100 * ia / small), x["sh"])

        # h. sparse
        has_visual = any(i["visual"] for i in items)
        total_words = sum(i["words"] for i in text_items)
        if not has_visual and n > 1 and total_words > 15 and extents:
            cover = sum(min(ext_w, i["r"].r - i["r"].l) * h for i, h, ext_w in extents) / (W * H)
            if cover < 0.20:
                add(n, "warn", "sparse", "mostly empty (text covers ~%d%% of the slide): use a visual or a different layout" % round(cover * 100))
        # i. density
        if words_body > 70:
            add(n, "warn", "dense", "%d words of body text (aim for under 70)" % words_body)
        if bullets > 6:
            add(n, "warn", "dense", "%d bullets in one box (aim for 6 or fewer)" % bullets)
        # k. notes
        if not (slide.has_notes_slide and slide.notes_slide.notes_text_frame.text.strip()):
            add(n, "info", "notes", "no speaker notes")

    # j. fonts
    inst = installed_families()
    if inst is not None:
        for f in sorted(used_fonts | set(fonts_theme.values())):
            if f and f.lower() not in inst and not f.startswith("+"):
                add(0, "warn", "font", "font '%s' is not installed: it will be substituted (prefer Arial/Calibri-compatible fonts)" % f)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("deck")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--min-pt", type=float, default=12.0)
    a = ap.parse_args(argv)
    res = check(a.deck, a.min_pt)
    errs = sum(1 for r in res if r["level"] == "error")
    if a.json:
        print(json.dumps(res, indent=1))
    else:
        for r in res:
            who = "slide %d" % r["slide"] if r["slide"] else "deck"
            print("%s: %s %s: %s%s" % (who, r["level"].upper(), r["kind"], r["message"], " (%s)" % r["shape"] if r["shape"] else ""))
        c = lambda l: sum(1 for r in res if r["level"] == l)
        print("%d errors, %d warnings, %d notes" % (errs, c("warn"), c("info")))
    return 1 if errs else 0


if __name__ == "__main__":
    sys.exit(main())
