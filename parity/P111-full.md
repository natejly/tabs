# P111 Rich-text Markdown composer (full pass)

Branch feat/parity-p111 (no earlier PR existed). Row composer-chat-28: built.

## Built
- composer-chat-28: live Markdown in both composers (Bot chat and coding session).
  - One CodeMirror editor over the exact Markdown (the agent receives what is in the box, no serialization step). components/composer/RichField.tsx, mdLiveView.tsx; ComposerField.tsx chooses plain textarea or rich editor.
  - Styled live: headings, bold, italic, strikethrough, inline code, links, quotes, bullets (bullet glyph), task boxes (clickable checkbox), rules, fenced code with highlighting (lowlight, same grammars as the docs editor). Markers are hidden and revealed when the caret enters the styled text (atomic ranges keep the caret off hidden marks).
  - Triggers: `- `, `1. `, `- [ ] `, `> `, `# `, `---` are plain Markdown and render styled as typed; three backticks + Enter closes the fence and puts the caret inside.
  - Shift+Enter (and Enter when the send shortcut makes it a newline) continues or exits lists and quotes, keeps indentation in code blocks, else a plain line break. Tab / Shift+Tab nest or lift list items, indent code by two spaces. Typing * _ ` ~ over a selection wraps it.
  - Code-fence language picker: the shared Combobox, shown while the caret is in the block, rewrites the opening fence.
  - Composer font family and prompt text size: already present (promptFontFamily, promptFontSize); the editor uses --prompt-font and --prompt-fs.
  - Pure logic in lib/mdLive.ts (closeFence, softEnter, tabKey, inFence, withLang) with test/mdLive.test.ts.
- Switch: Settings > Chat > "Rich text composer" (richComposer). Server zod + protocol default + registry row.

## Left out
None.

## Settings added
- richComposer: boolean, default false. Off is the unchanged plain textarea (still covered by its tests and e2e selectors). Default is a one-line change in packages/protocol/src/index.ts; it stays off until QA has run the composer e2e (backlog: "default decided in the PR with the e2e results"; no e2e was run under the light rule).

## Checks
- Typecheck protocol, server, desktop: only errors already on origin/build (server cli-chat/client.test.ts, desktop ModelSelect.tsx).
- Unit: mdLive 5/5, mdShortcuts, display-settings, protocol registry (counts bumped, 4 build-already-off-by-one noted), server settings. composerUi "no dictate" test already failed on build.

## QA should check
- Turn the switch on: typing, Enter sends, Shift+Enter in lists/quotes/fences, Tab, slash and mention pickers (@, /, skills), dictation insert, paste of files / large text / API key, ArrowUp recall, Esc, undo, IME, the 180 px scroll, Liquid Glass capsule, light and dark, placeholder.
- Pickers use the caret offset; confirm it tracks inside hidden markers (atomic ranges).
- The e2e specs that select `textarea[aria-label="Message"]` need the switch off or a rich-aware selector ([role=textbox][aria-label="Message"]).
- Then decide the default.
