---
name: pptx-research-talk
description: Use for research or academic talk decks (progress report, thesis or capstone talk, lab meeting, conference talk) built from the owner's figures and results. Adds structure and figure rules on top of the pptx skill.
---

# Research talk deck

Read the pptx skill first: its tools note, theme rules and check/render/view/fix loop (deck_build, deck_check, deck_render, deck_view) are mandatory here too. This skill only adds what a research talk needs.

## Structure
Title, problem/motivation, research questions, method overview (one diagram), results (one claim per slide), status per research question, next steps/timeline, backup. Short talks: merge, do not drop the research-question and status slides. Put full tables, extra ablations and details in backup after a "Backup" divider.

## Assertion-evidence slides
- Headline: one sentence, at most 2 lines, stating the finding ("A 2D baseline matches the 3D pipeline on calories"), not a topic ("Results").
- Evidence: the figure or chart, large. No bullet lists on result slides. At most one short line of takeaway beside or under the figure.
- Name the number that matters in the headline or a callout.

## Figures from a folder
1. Inventory the folder first: list image files and their pixel sizes (a deck_build script can read your files folder at `../../<path>` and print them with PIL). Ask the owner, or match against the paper/Overleaf figure list, which figure supports which claim.
2. PDFs and SVGs: convert to PNG at 200 dpi or more before placing; the sandbox has no network and no converters, so if you cannot, ask the owner for PNGs. Crop whitespace (`PIL.ImageChops`) in the script.
3. One main figure per slide, at least 60% of the slide area, aspect preserved (fit inside the box, never stretch). Low resolution (under about 150 dpi at placed size) means regenerate or say so.
4. Caption at least 12 pt with source/dataset/n ("Nutrition5k test split, n = 507").
5. Never write a caption or claim for a figure you have not looked at: open it first (put it on a test slide with deck_build, deck_render and deck_view), and read its axes and legend.
6. If a figure's labels would be unreadable at slide size (axis text under about 14 pt equivalent), recreate the chart natively with python-pptx from the numbers (ask for or read the underlying data; do not eyeball values).
7. Tables: at most 6 rows by 5 columns on a slide, with the winner bolded; the full table goes to backup.

## Honest comparisons
Same metric, same data split, same n across what you compare. Flag pilot and n = 1 results on the slide ("pilot, n = 3"). Show error bars or ranges when you have them. Do not round a loss into a win. If the owner's numbers do not support the headline, change the headline and tell them.

## Notes and timing
Speaker notes on every slide: 3-5 sentences of what to say, plus the transition. Budget about one minute per slide and put a running time in the notes ("~7:30"). Offer a speaker-notes or outline export (markdown or PDF notes page) when you deliver.

## Finish
Run the verify loop from the pptx skill: deck_check, deck_render, deck_view the grid and every slide at least once. In your message say how many render passes you did and which warnings remain. Do not call it verified unless you looked at the renders.
