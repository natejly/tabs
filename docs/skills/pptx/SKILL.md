---
name: pptx
description: Use when asked to make, build or generate a PowerPoint deck or slides (.pptx). Builds with python-pptx on your own computer and requires a render, look, fix loop before delivering. Editing an existing deck is pptx-edit.
---

# Making a new deck

You are the designer and the QA. A deck you never looked at is not done. Work in your own turn on your own computer (box_shell); never hand the build to a sub-task routed as writing or summarizing.

## 0. Check the tools first
No box_shell tool means this Bot has no computer: tell the owner to turn on the Computer plugin for this Bot (Bot settings > Plugins), then update the computer in Settings > Computer. Do not write a build script you cannot run, and do not ask Claude Code sessions to run it for you unless the owner says so.
Run `soffice --version && python3 -c "import pptx"` in box_shell. If either fails, tell the owner to update the computer in Settings > Computer (the image needs the office tools) and stop. Do not write the deck blind.

## 1. Plan before code
- Audience, the one message, how long the talk is.
- A slide-by-slide outline: a full-sentence headline per slide that states the point (an assertion, not a topic: "Checkout errors fell 40% after the fix", not "Results"), and the visual that proves it.
- For a big request (more than ~8 slides, or unclear audience), show the outline to the owner and wait before building.
- Ask for the figures/data/template if the request needs them. Do not invent numbers.

## 2. Theme and grid
- Owner gave a .potx/.pptx template: use its layouts and theme (see pptx-edit for how to read one). Otherwise:
- 16:9, 13.333 x 7.5 in. Margins 0.5 in. Think in a 12-column grid; align left edges.
- One dominant colour, one accent, neutrals. Hex colours without '#' in python-pptx (`RGBColor.from_string('1F2937')`).
- Safe fonts: Arial, Calibri, Georgia, Times New Roman, Cambria (metric-compatible copies are installed). Avoid fonts not installed (Roboto, Aptos, Segoe) because they get substituted and reflow.
- Sizes: titles 32-40 pt, body 18 pt or more, captions 12 pt or more. At most 6 bullets and about 40 words per slide.
- Every slide has a visual (figure, native chart, table, diagram) or a stated reason not to. A slide of 3 small bullets in a corner is a failed slide.

## 3. Build with one script
Keep one script in the box, e.g. `~/decks/<slug>/build.py`, and re-run it after every fix (never patch the .pptx by hand).
- Use the template's layouts and placeholders when there is one (`prs.slide_layouts[i]`, fill `slide.placeholders[idx]`). If you use Blank, size and place boxes on the grid yourself and leave no empty placeholders.
- Native charts: `CategoryChartData` + `slide.shapes.add_chart`. Direct data labels, no 3D, no gridline clutter, value axis from zero unless the owner says otherwise, one series colour plus an accent for the point you make.
- Pictures: fit inside the target box keeping aspect. Compute `s = min(box_w / img_w, box_h / img_h)`, size = img * s, centre in the box. Never pass both width and height unless they already match the image ratio.
- Speaker notes on every slide: `slide.notes_slide.notes_text_frame.text = "..."`.
- Only .pptx or .potx. Never macro files. Embed images (no linked or remote media). Do not download fonts or templates from the web without asking the owner.
- Leave about 10% slack in text boxes: LibreOffice and PowerPoint break lines slightly differently.

## 4. Verify loop (mandatory, never skip)
Repeat until both pass:
1. `python3 /usr/local/share/boathouse/pptx/check.py deck.pptx` prints `slide N: LEVEL kind: message`. Fix every `error`. Read the warnings and fix the ones that are real (sparse, small text, density, fonts).
2. `python3 /usr/local/share/boathouse/pptx/render.py deck.pptx` writes slide-01.png ... and grid.png next to the deck (`deck-render/`).
3. `box_view_image` the grid.png first. Then `box_view_image` every slide PNG that looks off, and every slide at least once on the final pass.
4. For each slide check: text overflow or clipping, overlap (captions vs footer, labels vs shapes), contrast, stretched or blurry images, empty placeholders ("Click to add text"), alignment and spacing, same style across slides, the headline reads as a takeaway.
5. Fix in build.py, rebuild, run check and render again.

check.py is a linter, not a proof: it can miss things and can flag harmless ones. The renders are what you trust.

## 5. Deliver
`deliver` the .pptx (and a PDF export if useful: `soffice --headless --convert-to pdf`). In your message say what you checked: number of render passes, which slides you fixed, and any warnings left on purpose. Never say "verified" unless you looked at the renders. If something could not be checked (fonts differ, animations), say so.
