# Third-party notices

## Astryx (Meta Platforms, Inc.)

Parts of `packages/desktop/src/renderer/src/ui/` port behaviour and accessibility logic from
[Astryx](https://github.com/meta/astryx) (`@astryxdesign/core`), taken at commit
`484f7afb` (shallow clone, 2026-11-17). Each ported file names its source paths in a header comment.
No StyleX, no Astryx package dependency: the logic is rewritten for React 18 and styled with
Boathouse's own CSS and tokens.

```
MIT License

Copyright (c) 2026 Meta Platforms, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## sileo

Toasts (`packages/desktop/src/renderer/src/lib/toast.tsx`) use the [sileo](https://github.com/hiaaryan/sileo)
npm package, MIT licensed (`sileo@0.1.6`; the package ships no separate LICENSE file). It depends on `motion`
(Framer Motion, MIT).

## Office viewers and editor

The Office file viewer (`packages/desktop/src/renderer/src/plugins/office/`) renders and edits docx, xlsx and pptx fully offline:

- `xlsx` (SheetJS Community Edition 0.20.3, from the SheetJS CDN tarball vendored in `packages/server/vendor`), Apache-2.0.
- `docx-preview` 0.4.1, Apache-2.0.
- `pptx-preview` 1.0.7, ISC (pulls `echarts` Apache-2.0, `lodash` MIT, `uuid` MIT).
- `fast-formula-parser` 1.0.19, MIT (spreadsheet recalculation).
- `jszip` 3.10.2, used under its MIT option (dual MIT or GPL-3.0-or-later).
- `@xmldom/xmldom`, MIT.

LibreOffice, when installed on the machine, is only run as an external program to convert files to PDF; nothing of it is bundled.

## Preview (markdown editor)

The "Preview" markdown editor (`packages/desktop/src/renderer/src/plugins/docs/inplace/` and `lib/mdInplace/`) is built on these MIT-licensed packages:

- Tiptap 3 (`@tiptap/core`, `@tiptap/react`, `@tiptap/starter-kit`, `@tiptap/suggestion` and the `@tiptap/extension-*` packages for tasks, tables, images, code blocks, placeholder and drag handle), MIT, Copyright (c) 2025 Tiptap GmbH.
- ProseMirror (`prosemirror-*`, shipped through `@tiptap/pm`), MIT, Copyright (C) 2015-2017 by Marijn Haverbeke and others.
- `@floating-ui/dom` (pulled in by Tiptap's menus and drag handle), MIT.
- `lowlight` 3.3.0 and `highlight.js` 11.11.2 (code block highlighting; per-language imports), MIT and BSD-3-Clause respectively.
- `remark-stringify` and `mdast-util-to-markdown` (markdown output), MIT, Copyright (c) Titus Wormer.

## T3 Code (T3 Tools Inc.)

`packages/server/src/plugins/pulls/credits.ts` follows the agent-credit patterns of T3 Code's `mergeMessage.ts`
(recognised agent co-author emails and the generated-by pattern). The colours of the Orchid, Grove, Ocean, Ember and Iris themes in
`packages/protocol/src/themes.ts` are converted from T3 Code's `themePalettes.ts` (oklch to sRGB, then nudged for contrast), and the Onyx theme's from its default stylesheet; the rest is written for Tabs. In `packages/desktop/src/renderer/src/plugins/claude-code/tab/`, `Details.tsx` follows its `ThreadDetailsPanel` (structure and styling), `WorkRows.tsx` and `timeline.ts` its work log, `QuestionRow.tsx` and `asks.ts` its answered-question row, `BotPrompt.tsx` its folded agent prompt, `OutputBox.tsx` and `outputSize.ts` its command output panel, and `streamBlocks.ts` its `markdownStreamBlocks`. `packages/server/src/plugins/files/unlock.ts` follows the document decryption of its previews. The custom theme editor, theme-file import/export and the custom-CSS blocklist in `packages/protocol/src/customThemes.ts` follow T3 Code's `themeFile.ts`, `vscodeThemeImport.ts` and `themeCss.ts` (the CSS string and comment tokenizer expressions are adapted from `themeCss.ts`). The on-device Apple speech helper in `packages/desktop/native/apple-speech` and its three calls (available, prepare, transcribe) follow T3 Code's `native/apple-speech` helper and `AppleSpeech.ts` (the engine there is adapted from `@react-native-ai/apple`, MIT, Callstack); the code is written for Tabs.

The interface translations for German, French, Japanese, Korean, Polish, Brazilian Portuguese, Russian, Swedish and Simplified Chinese in `packages/desktop/src/shared/locales/*.json` are seeded from T3 Code's web app catalogs (`apps/web/src/i18n/translations/`, commit 338f08bc9efa54238c9198f1d43aeb2794aa3940): 837 plain strings per language, used only where T3's English source text is identical to the Tabs text. The licence below applies to them.

```
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Freefall (Freefall contributors)

The `screenagent` plugin (`packages/server/src/plugins/screenagent/`) follows [Freefall](https://github.com/walidboulanouar/freefall),
read at commit `67d375713405aab12cea4bc5eadab121d822af71` (version 0.3.0, shallow clone, 2026-12-21). `grammar.ts` implements its
line-command grammar (`src/freefall/commands.py`) again in TypeScript, `prompt.ts` adapts the planner prompt and per-turn context of
`src/freefall/brain/prompt.py` (several sentences are taken as written), and `loop.ts` follows the turn rules of
`src/freefall/brain/loop.py`. No Freefall code, binary or model is bundled or run; the voice, overlay, pointer-lane and safety-gate
parts are not used. See `docs/screen-agent.md`.

```
MIT License

Copyright (c) 2026 Freefall contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
