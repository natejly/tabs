---
name: docx
description: Use when asked to write, build or generate a Word document (.docx): a report, letter, memo, proposal or any formatted text with headings, tables or pictures. Builds with python-docx on your computer and requires a render, look, fix loop before delivering.
---

# Making a Word document

You are the writer and the QA. A document you never looked at is not done. This needs your own computer (box_shell, box_write_file, box_view_image, deliver). If you have none, say so and stop; do not paste a pretend document into chat. The computer has no network: no downloading fonts, images or templates.

## 1. Plan before code
- Audience, purpose, length. An outline of headings, each with the point it makes. Ask for figures, text or a template if the request needs them. Do not invent numbers or quotes.
- For a long document (more than ~5 pages) show the outline and wait before writing.
- Owner gave a .docx template: open it (`Document("template.docx")`), use its named styles, and delete its sample paragraphs. Never rebuild its look by hand.

## 2. Build with one script
Keep one script, `/home/box/work/<job>/build.py`, and re-run it after every fix. Never patch the .docx by hand.
```python
from docx import Document
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
doc = Document()
st = doc.styles["Normal"]; st.font.name = "Calibri"; st.font.size = Pt(11)
sec = doc.sections[0]; sec.left_margin = sec.right_margin = Inches(1)
doc.add_heading("Quarterly report", level=0)            # title
doc.add_heading("Summary", level=1)
p = doc.add_paragraph("Revenue rose "); r = p.add_run("12%"); r.bold = True
p.paragraph_format.space_after = Pt(6); p.alignment = WD_ALIGN_PARAGRAPH.LEFT
doc.add_paragraph("First point", style="List Bullet")
t = doc.add_table(rows=1, cols=3); t.style = "Light Grid Accent 1"
for c, h in zip(t.rows[0].cells, ["Region", "Q1", "Q2"]): c.text = h
row = t.add_row().cells; row[0].text, row[1].text, row[2].text = "EU", "10", "12"
doc.add_picture("chart.png", width=Inches(5.5))         # keeps aspect ratio when only width is given
doc.add_page_break()
doc.save("report.docx")
```
- Use real heading styles (`add_heading`) and list styles, never bold text or typed "1." and "-" characters. The headings drive the outline and any table of contents.
- Safe fonts: Calibri, Cambria, Arial, Times New Roman, Georgia (metric-compatible copies are used when rendering). Body 11 pt, one font for body and one for headings at most.
- Tables: set the header row text first, give a style that exists in the default template ("Table Grid", "Light Grid Accent 1"), keep numbers right-aligned, and set `t.autofit = False` plus explicit `cell.width` when columns must not move.
- Images: embed PNG or JPEG only, width at most the text width (6.5 in on Letter with 1 in margins). Add a caption paragraph under each figure.
- Editing the owner's file: work on a copy, change only what was asked, and keep untouched paragraphs, styles and headers as they are.
- Only .docx. Never macro files (.docm). python-docx cannot update a table of contents or page numbers field: say so if you add one.

## 3. Verify loop (mandatory, never skip)
Repeat until it passes:
1. Run `python3 build.py`. Fix every traceback.
2. `soffice --headless --norestore -env:UserInstallation=file:///tmp/lo-profile --convert-to pdf --outdir render report.docx`
3. `pdftoppm -r 60 -png render/report.pdf render/page`, then `box_view_image` every page once.
4. Check: headings in the right order and level, text cut off or overflowing a table cell, a heading stranded at the bottom of a page, empty pages, stretched or oversized images, inconsistent fonts, placeholder text left from a template.
5. Fix the script and render again. Do not finish on a build you did not re-render and re-view.

The render is LibreOffice, not Word: page breaks can differ by a line. Trust it for layout defects, not for exact pagination.

## 4. Deliver
Call `deliver` with the .docx (and a PDF too only if the owner asked). Files left in your computer are invisible to the owner. In your message name the file and say what you checked: pages viewed, what you fixed, anything left on purpose. Never say "verified" unless you looked at the renders. If something could not be checked (fields, tracked changes, fonts), say so.
