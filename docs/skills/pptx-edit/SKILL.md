---
name: pptx-edit
description: Use when asked to change, update, restyle, extend or fix an existing PowerPoint (.pptx/.potx) the owner gave you, or to build on their template. Edits a copy in place with python-pptx and checks before/after renders.
---

# Editing an existing deck

The owner's deck has a master, theme and layouts that already look the way they want. Work with them, not around them. Everything in the pptx skill's verify loop applies here too (read it): you must render and look before delivering.

## 0. Tools and safety
- No box_shell tool: ask the owner to turn on the Computer plugin for this Bot (Bot settings > Plugins) and stop; do not edit blind or use Claude Code sessions as a workaround.
- `soffice --version && python3 -c "import pptx"` must work in box_shell. If not, tell the owner to update the computer in Settings > Computer and stop.
- .pptx/.potx only. Refuse macro files (.pptm/.potm). render.py refuses decks with linked or remote media; embed images instead.
- Copy first: `cp original.pptx work.pptx`. Edit the copy. The original stays untouched until the owner approves.

## 1. Inventory before touching anything
Render the original (`python3 /usr/local/share/boathouse/pptx/render.py original.pptx before/`) and look at its grid.png with `box_view_image`. Baseline the lint: `python3 /usr/local/share/boathouse/pptx/check.py original.pptx > before.txt`. Only NEW errors matter later.

Print a map of the deck:
```python
from pptx import Presentation
prs = Presentation('work.pptx')
print(prs.slide_width / 914400, prs.slide_height / 914400)
for i, s in enumerate(prs.slides, 1):
    print(i, s.slide_layout.name)
    for sh in s.shapes:
        ph = f'ph idx={sh.placeholder_format.idx} {sh.placeholder_format.type}' if sh.is_placeholder else sh.shape_type
        print('   ', sh.shape_id, sh.name, ph, (sh.text_frame.text[:50] if sh.has_text_frame else ''))
print([l.name for l in prs.slide_layouts])
```
Also note theme fonts and colours (open `ppt/theme/theme1.xml` from the zip) so new content matches.

## 2. Make the change
- Replace text through placeholders and existing shapes. Keep formatting: set the text of the first run and delete the other runs, instead of `text_frame.clear()` or assigning `.text` (which drops run formatting).
- New slides come from the deck's own layouts: `prs.slides.add_slide(prs.slide_layouts[i])`. Never the Blank layout plus hand-placed boxes when a fitting layout exists. Fill every placeholder or delete the unused one (empty placeholders show "Click to add text").
- Delete a slide: drop its id from `prs.slides._sldIdLst` and the relationship (`prs.part.drop_rel(rId)`). Reorder by moving `sldId` elements in `_sldIdLst`. Do it carefully and reopen the file to confirm.
- Swap an image: keep the old picture's box and the new image's aspect. In a picture placeholder, crop to fill (`crop_left/right/top/bottom`). Elsewhere fit inside the box and centre. Never stretch.
- Do not touch slide masters, layouts or the theme unless the owner asks. Match existing fonts, sizes and colours rather than inventing new ones.
- Charts that exist: update their data with `chart.replace_data(CategoryChartData(...))` so formatting survives.
- Keep or add speaker notes if the deck uses them.

## 3. Verify
1. `check.py work.pptx > after.txt` and diff against before.txt. Fix every new error; do not "fix" problems that were already in the owner's deck unless asked (mention them instead).
2. `render.py work.pptx after/`; `box_view_image` before/grid.png and after/grid.png, then each slide you changed at full size. Compare: nothing else moved, no overflow or clipping, no empty placeholders, images not stretched, style consistent with the untouched slides.
3. Fix in your edit script and repeat. Keep the script (e.g. `~/decks/<slug>/edit.py`) that goes from the original to the result so the change is reproducible.

## 4. Deliver
Save under a new name (`deck-v2.pptx`), never overwrite the original. `deliver` it. Say which slides you changed, what you checked (render passes, before/after comparison), and warnings you left alone. Do not say "verified" unless you looked at the renders.
