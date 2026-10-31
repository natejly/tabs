---
name: pptx-edit
description: Use when asked to change, update, restyle, extend or fix an existing PowerPoint (.pptx/.potx) the owner gave you, or to build on their template. Edits a copy with deck_build (python-pptx) and checks before/after renders.
---

# Editing an existing deck

The owner's deck has a master, theme and layouts that already look the way they want. Work with them, not around them. Everything in the pptx skill's verify loop applies here too (read it): you must check, render and look before delivering.

## 0. Tools and safety
- Use the deck_* tools only (deck_build, deck_check, deck_render, deck_view), with or without a computer. The sandbox has no network.
- .pptx/.potx only. Refuse macro files (.pptm/.potm). Embed images; linked or remote media is refused.
- deck_check, deck_render and deck_view only accept files under `decks/<job>/`, so the original must be copied there first. A deck_build script runs with its current directory at `decks/<job>/` and can read your whole files folder, so the original is at `../../<its path in your files>` (e.g. `../../uploads/Q3.pptx`). It can only write into the current directory.
- Never overwrite the original: open it from `../../...` and `prs.save("work.pptx")` into the job folder.

## 1. Inventory before touching anything
First build a copy and look at it: `deck_build` a script that does `Presentation('../../<path>').save('original.pptx')` (use job `<slug>`), then `deck_render` it and `deck_view` its contact grid, and `deck_check` it. Keep that check result as the baseline: only NEW errors matter later.

Print a map of the deck (the script's stdout comes back with the build result):
```python
from pptx import Presentation
prs = Presentation('../../<path>')
print(prs.slide_width / 914400, prs.slide_height / 914400)
for i, s in enumerate(prs.slides, 1):
    print(i, s.slide_layout.name)
    for sh in s.shapes:
        ph = f'ph idx={sh.placeholder_format.idx} {sh.placeholder_format.type}' if sh.is_placeholder else sh.shape_type
        print('   ', sh.shape_id, sh.name, ph, (sh.text_frame.text[:50] if sh.has_text_frame else ''))
print([l.name for l in prs.slide_layouts])
prs.save('original.pptx')
```
Also note theme fonts and colours (open `ppt/theme/theme1.xml` with `zipfile`) so new content matches.

## 2. Make the change
- Replace text through placeholders and existing shapes. Keep formatting: set the text of the first run and delete the other runs, instead of `text_frame.clear()` or assigning `.text` (which drops run formatting).
- New text boxes follow the pptx skill's rule: `auto_size = MSO_AUTO_SIZE.NONE`, `word_wrap = True`, explicit size. Never rely on shrink-on-overflow.
- New slides come from the deck's own layouts: `prs.slides.add_slide(prs.slide_layouts[i])`. Never the Blank layout plus hand-placed boxes when a fitting layout exists. Fill every placeholder or delete the unused one (empty placeholders show "Click to add text").
- Delete a slide: drop its id from `prs.slides._sldIdLst` and the relationship (`prs.part.drop_rel(rId)`). Reorder by moving `sldId` elements in `_sldIdLst`. Do it carefully and reopen the file to confirm.
- Swap an image: keep the old picture's box and the new image's aspect. In a picture placeholder, crop to fill (`crop_left/right/top/bottom`). Elsewhere fit inside the box and centre. Never stretch. New images must already be in your files folder (read them from `../../...`); the sandbox cannot download them.
- Do not touch slide masters, layouts or the theme unless the owner asks. Match existing fonts, sizes and colours rather than inventing new ones.
- Charts that exist: update their data with `chart.replace_data(CategoryChartData(...))` so formatting survives.
- Keep or add speaker notes if the deck uses them.

## 3. Verify
1. `deck_check` the result and compare with the baseline. Fix every new error; do not "fix" problems that were already in the owner's deck unless asked (mention them instead).
2. `deck_render` it; `deck_view` the before and after contact grids, then each slide you changed at full size. Compare: nothing else moved, no overflow or clipping, no empty placeholders, images not stretched, style consistent with the untouched slides.
3. Fix the edit script, `deck_build` again, then re-check, re-render and re-view. Keep the script (it is saved as build.py in the job folder) so the change is reproducible. Never deliver with deck_check errors or slides you did not view.

## 4. Deliver
Save under a new name (`deck-v2.pptx`), never overwrite the original. It is already in your files at `decks/<job>/<name>.pptx`, where the owner opens or downloads it; name that file in your reply. Say which slides you changed, what you checked (render passes, before/after comparison), and warnings you left alone. Do not say "verified" unless you looked at the renders.
