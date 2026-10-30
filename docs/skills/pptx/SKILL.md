---
name: pptx
description: Use when asked to make, build or generate a PowerPoint deck or slides (.pptx). Builds with deck_build (python-pptx or pptxgenjs) and requires a check, render, view, fix loop before delivering. Editing an existing deck is pptx-edit.
---

# Making a new deck

You are the designer and the QA. A deck you never looked at is not done. Work in your own turn with the deck_* tools (deck_build, deck_check, deck_render, deck_view); they run in a private no-network sandbox and need no computer. Never hand the build to a sub-task routed as writing or summarizing.

## 0. Tools
Use only the deck_* tools, whether or not you have a computer. If deck_render says LibreOffice or Poppler is missing, tell the owner what it says and stop; do not ship an unrendered deck. The sandbox has no network: no downloading fonts, images or templates inside the script.

## 1. Plan before code
- Audience, the one message, how long the talk is.
- A slide-by-slide outline: a full-sentence headline per slide that states the point (an assertion, not a topic: "Checkout errors fell 40% after the fix", not "Results"), and the visual that proves it.
- For a big request (more than ~8 slides, or unclear audience), show the outline to the owner and wait before building.
- Ask for the figures/data/template if the request needs them. Do not invent numbers.

## 2. Theme and grid
- Owner gave a .potx/.pptx template: use its layouts and theme (see pptx-edit for how to read one). Otherwise:
- 16:9, 13.333 x 7.5 in. Margins 0.5 in. Think in a 12-column grid; align left edges.
- One dominant colour, one accent, neutrals. Hex colours without '#' in python-pptx (`RGBColor.from_string('1F2937')`).
- Safe fonts: Arial, Calibri, Georgia, Times New Roman, Cambria (metric-compatible copies are used when rendering). Avoid fonts not installed (Roboto, Aptos, Segoe) because they get substituted and reflow.
- Sizes: titles 32-40 pt, body 18 pt or more, captions 12 pt or more. At most 6 bullets and about 40 words per slide.
- Every slide has a visual (figure, native chart, table, diagram) or a stated reason not to. A slide of 3 small bullets in a corner is a failed slide.

## 3. Build with one script
Keep one script and re-run it after every fix with `deck_build` (script, lang `python` for python-pptx or `js` for pptxgenjs CommonJS, and the same `job` name each time so the deck stays in `decks/<job>/`). Save into the current directory (`prs.save("deck.pptx")`). Never patch the .pptx by hand. The script cannot read the web or other paths than your files folder (see pptx-edit to open an existing file).
- Use the template's layouts and placeholders when there is one (`prs.slide_layouts[i]`, fill `slide.placeholders[idx]`). If you use Blank, size and place boxes on the grid yourself and leave no empty placeholders.
- Native charts: `CategoryChartData` + `slide.shapes.add_chart`. Direct data labels, no 3D, no gridline clutter, value axis from zero unless the owner says otherwise, one series colour plus an accent for the point you make.
- Pictures: fit inside the target box keeping aspect. Compute `s = min(box_w / img_w, box_h / img_h)`, size = img * s, centre in the box. Never pass both width and height unless they already match the image ratio.
- Speaker notes on every slide: `slide.notes_slide.notes_text_frame.text = "..."`.
- Only .pptx or .potx. Never macro files. Embed images (no linked or remote media). Do not download fonts or templates from the web without asking the owner.
- Leave about 10% slack in text boxes: LibreOffice and PowerPoint break lines slightly differently.
- Turn off auto-fit on every text box and give it explicit x/y/w/h. python-pptx: `tf.auto_size = MSO_AUTO_SIZE.NONE; tf.word_wrap = True` (`from pptx.enum.text import MSO_AUTO_SIZE`; `add_textbox` defaults to grow-to-fit with no wrap). pptxgenjs: `fit: 'none'`, never `fit: 'shrink'`/`'resize'`, `shrinkText` or `autoFit`. If text doesn't fit, cut words, split the slide or enlarge the box; PowerPoint shrinks on overflow and LibreOffice doesn't, so renders lie.

## 4. Verify loop (mandatory, never skip)
Repeat until it passes:
1. `deck_check` on `decks/<job>/deck.pptx` returns JSON `{ok, errors, warnings, issues:[{slide, level, kind, message, shape}]}`. Fix every error. Read the warnings and fix the real ones (sparse, small text, density, fonts, `autofit` boxes).
2. `deck_render` on the same file writes one PNG per slide plus a contact grid (the last page it lists), under `decks/<job>/render-deck/`.
3. `deck_view` the contact grid first, then every slide PNG, at least once each on the final pass.
4. For each slide check: text overflow or clipping, overlap (captions vs footer, labels vs shapes), contrast, stretched or blurry images, empty placeholders ("Click to add text"), alignment and spacing, same style across slides, the headline reads as a takeaway.
5. Fix the script, `deck_build` again, then `deck_check` and `deck_render` again and re-view. Do not finish on a build you did not re-check and re-render.

deck_check is a linter, not a proof: it can miss things and can flag harmless ones. The renders are what you trust. Never deliver a deck with deck_check errors or slides you did not view.

## 5. Deliver
The deck is already in your files at `decks/<job>/<name>.pptx`, where the owner opens or downloads it; name that file in your reply. In your message say what you checked: number of render passes, which slides you fixed, and any warnings left on purpose. Never say "verified" unless you looked at the renders. If something could not be checked (fonts differ, animations), say so.
