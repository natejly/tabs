# P92 Draw on attached images (full)

Rows built: composer-chat-32.
- New ImageAnnotator dialog (shared Dialog, SegmentedControl, Button, Tooltip): Draw (D), Arrow (A), Text (T) tools, six colours (theme, red, orange, green, white, black), Undo (Cmd+Z), Clear, Done/Cancel. Marks are painted into the picture and re-encoded through prepareImage (same size caps as any attachment).
- Composer: clicking an attached image chip opens the annotator; Done replaces the image in place.
- Image viewer (claude-code Lightbox): a Draw button opens the annotator on the open picture; Done adds the marked copy to the Bot's composer and closes the viewer.
- Pure drawing logic in shared/imageMarks.ts, unit test src/test/imageMarks.test.ts.
- The P62 annotation overlay is a DOM overlay on web pages, not a reusable image canvas, so the editor is new and shares only the idea.
Left out: none.
Settings added: none.
QA later: attach a PNG and a JPEG, click the chip, draw/arrow/label in each colour, undo, Done, send, check the Bot sees the marks; open a transcript picture, Draw, Done, check it lands in the composer; Esc in the text label cancels only the label; check glass on/off.
Typecheck: desktop only the pre-existing ModelSelect.tsx error.
Merged during the owner's QA skip (2026-12-19); QA pending before install.
