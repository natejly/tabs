import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image  # noqa: E402
from pptx import Presentation  # noqa: E402
from pptx.dml.color import RGBColor  # noqa: E402
from pptx.enum.text import MSO_AUTO_SIZE  # noqa: E402
from pptx.util import Inches, Pt  # noqa: E402

import check  # noqa: E402
import render  # noqa: E402
from grid import make_grid  # noqa: E402

LOREM = "The quick brown fox jumps over the lazy dog while the committee reads the report aloud. " * 3


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def png(self, w=200, h=100, name="img.png"):
        p = os.path.join(self.tmp, name)
        Image.new("RGB", (w, h), (30, 120, 200)).save(p)
        return p

    def deck(self, build, name="d.pptx"):
        prs = Presentation()
        prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
        s = prs.slides.add_slide(prs.slide_layouts[6])
        build(prs, s)
        if not s.has_notes_slide:
            s.notes_slide.notes_text_frame.text = "notes"
        p = os.path.join(self.tmp, name)
        prs.save(p)
        return p

    def kinds(self, path, **kw):
        return {(r["level"], r["kind"]) for r in check.check(path, **kw)}

    def text(self, s, x, y, w, h, t, size=20, color=None):
        tb = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
        tb.text_frame.word_wrap = True
        tb.text_frame.auto_size = MSO_AUTO_SIZE.NONE
        r = tb.text_frame.paragraphs[0].add_run()
        r.text, r.font.size, r.font.name = t, Pt(size), "Arial"
        if color:
            r.font.color.rgb = RGBColor.from_string(color)
        return tb


class CheckTests(Base):
    def test_clean_deck_has_no_errors(self):
        def b(prs, s):
            self.text(s, 0.6, 0.5, 12, 1, "Revenue doubled after the redesign", 36, "1F2937")
            s.shapes.add_picture(self.png(), Inches(0.6), Inches(1.8), Inches(8), Inches(4))
            self.text(s, 9, 2, 3.7, 3, "Checkout conversion rose from 2% to 4% in March.", 20, "1F2937")
        res = check.check(self.deck(b))
        self.assertEqual([r for r in res if r["level"] == "error"], [])
        self.assertNotIn("notes", {r["kind"] for r in res})

    def test_off_slide(self):
        k = self.kinds(self.deck(lambda p, s: self.text(s, 12, 1, 3, 1, "Hello there", 24)))
        self.assertIn(("error", "off-slide"), k)

    def test_safe_margin(self):
        k = self.kinds(self.deck(lambda p, s: self.text(s, 0.1, 1, 4, 1, "Hello there", 24)))
        self.assertIn(("warn", "margin"), k)

    def test_overlap(self):
        def b(p, s):
            self.text(s, 1, 1, 6, 1, "First text box here", 24)
            self.text(s, 1.5, 1.1, 6, 1, "Second text box here", 24)
        self.assertIn(("error", "overlap"), self.kinds(self.deck(b)))

    def test_overflow(self):
        k = self.kinds(self.deck(lambda p, s: self.text(s, 1, 1, 3, 0.6, LOREM, 24)))
        self.assertIn(("error", "overflow"), k)

    def test_small_text(self):
        self.assertIn(("warn", "small-text"), self.kinds(self.deck(lambda p, s: self.text(s, 1, 1, 6, 1, "Tiny print", 8))))

    def test_contrast(self):
        k = self.kinds(self.deck(lambda p, s: self.text(s, 1, 1, 6, 1, "Light grey on white", 20, "CCCCCC")))
        self.assertIn(("error", "contrast"), k)

    def test_contrast_uses_shape_fill(self):
        def b(p, s):
            r = s.shapes.add_shape(1, Inches(1), Inches(1), Inches(6), Inches(1))
            r.fill.solid()
            r.fill.fore_color.rgb = RGBColor(0x11, 0x18, 0x27)
            r.text_frame.text = "White on navy"
            f = r.text_frame.paragraphs[0].runs[0].font
            f.size, f.color.rgb = Pt(24), RGBColor(255, 255, 255)
        self.assertNotIn(("error", "contrast"), self.kinds(self.deck(b)))

    def test_stretched_picture(self):
        k = self.kinds(self.deck(lambda p, s: s.shapes.add_picture(self.png(), Inches(1), Inches(1), Inches(4), Inches(4))))
        self.assertIn(("error", "stretched"), k)

    def test_empty_placeholder(self):
        prs = Presentation()
        prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
        prs.slides.add_slide(prs.slide_layouts[0]).shapes.title.text = "Only a title"
        p = os.path.join(self.tmp, "ph.pptx")
        prs.save(p)
        self.assertIn(("error", "empty-placeholder"), self.kinds(p))

    def test_sparse_and_density(self):
        def a(p, s):  # slide 1 is exempt (title slides are sparse); the defect goes on slide 2
            s2 = p.slides.add_slide(p.slide_layouts[6])
            self.text(s2, 0.6, 0.6, 4, 1.5, "Three short points about the quarter and what we plan to do next year for the team and all of our customers", 18)
        self.assertIn(("warn", "sparse"), self.kinds(self.deck(a, "a.pptx")))

        def b(p, s):
            tb = self.text(s, 0.6, 0.6, 12, 6, "x " * 40, 14)
            for i in range(8):
                tb.text_frame.add_paragraph().text = "bullet number %d with a few words" % i
        self.assertIn(("warn", "dense"), self.kinds(self.deck(b, "b.pptx")))

    def test_missing_notes(self):
        prs = Presentation()
        prs.slides.add_slide(prs.slide_layouts[6])
        p = os.path.join(self.tmp, "n.pptx")
        prs.save(p)
        self.assertIn(("info", "notes"), self.kinds(p))

    def test_exit_code(self):
        p = self.deck(lambda pr, s: self.text(s, 12, 1, 3, 1, "Hello there", 24))
        self.assertEqual(check.main([p]), 1)


class RenderGuardTests(Base):
    def test_rejects_macro_extension(self):
        p = os.path.join(self.tmp, "x.pptm")
        shutil.copy(self.deck(lambda pr, s: None), p)
        self.assertIn("macro", render.unsafe(p))
        self.assertEqual(render.main([p]), 2)

    def test_rejects_vba_project(self):
        src = self.deck(lambda pr, s: None)
        p = os.path.join(self.tmp, "vba.pptx")
        shutil.copy(src, p)
        with zipfile.ZipFile(p, "a") as z:
            z.writestr("ppt/vbaProject.bin", b"x")
        self.assertIn("VBA", render.unsafe(p))

    def test_rejects_external_image_relationship(self):
        src = self.deck(lambda pr, s: None)
        p = os.path.join(self.tmp, "ext.pptx")
        with zipfile.ZipFile(src) as zi, zipfile.ZipFile(p, "w") as zo:
            for i in zi.infolist():
                data = zi.read(i.filename)
                if i.filename == "ppt/slides/_rels/slide1.xml.rels":
                    data = data.replace(b"</Relationships>", b'<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="http://evil.example/x.png" TargetMode="External"/></Relationships>')
                zo.writestr(i, data)
        self.assertIn("external", render.unsafe(p))
        self.assertEqual(render.main([p]), 2)

    def test_allows_external_hyperlink(self):
        src = self.deck(lambda pr, s: None)
        p = os.path.join(self.tmp, "link.pptx")
        with zipfile.ZipFile(src) as zi, zipfile.ZipFile(p, "w") as zo:
            for i in zi.infolist():
                data = zi.read(i.filename)
                if i.filename == "ppt/slides/_rels/slide1.xml.rels":
                    data = data.replace(b"</Relationships>", b'<Relationship Id="rId98" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com" TargetMode="External"/></Relationships>')
                zo.writestr(i, data)
        self.assertIsNone(render.unsafe(p))

    def test_clean_deck_passes_guard(self):
        self.assertIsNone(render.unsafe(self.deck(lambda pr, s: None)))


class GridTests(Base):
    def test_make_grid(self):
        paths = [self.png(160, 90, "s%d.png" % i) for i in range(5)]
        out = make_grid(paths, os.path.join(self.tmp, "g.png"), 3)
        im = Image.open(out)
        self.assertGreater(im.width, 3 * 400)
        self.assertGreater(im.height, 2 * 200)


@unittest.skipUnless(shutil.which("soffice") or os.path.exists("/opt/homebrew/bin/soffice"), "soffice not installed")
class RenderEndToEnd(Base):
    def test_render(self):
        if not shutil.which("soffice"):
            os.environ["PATH"] += os.pathsep + "/opt/homebrew/bin"
        if not shutil.which("pdftoppm"):
            self.skipTest("pdftoppm not installed")
        p = self.deck(lambda pr, s: self.text(s, 1, 1, 8, 1, "Hello render", 32, "111111"))
        out = os.path.join(self.tmp, "out")
        self.assertEqual(render.main([p, out]), 0)
        self.assertTrue(os.path.exists(os.path.join(out, "slide-01.png")))
        self.assertTrue(os.path.exists(os.path.join(out, "grid.png")))


if __name__ == "__main__":
    unittest.main()
