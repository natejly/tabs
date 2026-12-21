# Tab completion for Tabs: design (2026-12-20)

P = /Users/natejly/Desktop/personal-agent. R = packages/desktop/src/renderer/src, S = packages/server/src, D = packages/desktop/src, PR = packages/protocol/src.
Inputs: audit P/audit-1219/design/tab-1220/1-today.md (code facts, read at 68a506a21) and 2-research.md (outside facts), app/CLAUDE.md, docs/ui/REFERENCE.md, DECISIONS.md, general-purpose.md.
Nothing was built or run. A fact I did not confirm is marked UNVERIFIED, and it is the first task of the package that relies on it ("confirm first" in each package).

## 1. The request and the reading

Owner, 2026-12-20: "can we also add the tab auto complete function for like the next line please".

Reading (decided by the main session, kept here):
- Faded ghost text that predicts the rest of the current line and, when likely, the next line or lines. It is Copilot-style or Cursor Tab-style inline completion, not the omnibox completion and not a menu.
- Tab accepts all of it. Esc dismisses it. One word is accepted with ⌘→ on the Mac (Ctrl→ elsewhere).
- Tab keeps its old job whenever no ghost text is showing.
- No ghost text during an IME composition, with a picker open, or with a selection.

Why ⌘→ for one word. VS Code uses Cmd/Ctrl+Right for "accept next word", JetBrains uses Ctrl+Right, fish uses Alt+Right, Warp uses Ctrl+Right on the Mac (2-research.md section 1). The key costs nothing in a field: ghost text only shows with the caret at the end of a line, where ⌘→ ("go to line end") would do nothing anyway, and it is not one of the app's window chords (`APP_CHORDS` has no ⌘→; `WEB_CHORDS.webforward` is ⌘→ but only for an owner's Browser tab, never from a text field). ⌘→ is also in `RESERVED_COCOA`, so it can never be rebound away from this meaning.

One more reading to confirm (not blocking): T3's "Suggested next prompt" is a different thing (the EMPTY composer after a turn shows a predicted next message, Tab or Right accepts, Esc dismisses). T3 has no mid-text completion (1-today.md section 7.1). DECISIONS.md says "match T3 fully", so release 1.5 adds it as TAB-7 on the same pipeline. It is not "next line", so it is not allowed to delay release 1.

What the owner gets on day one (plain statement, details in 2.7, 8 and 12): the feature is on by default, but it only shows ghost text once a usable fast model exists. A local runtime (Ollama, llama.cpp) works at once; an owner on the Claude plan alone sees a one-time hint and picks a model; the ChatGPT login is offered only if its latency passes a spike.

## 2. Decisions this design takes (calls the brief fixed, plus the ones the research forced)

1. Release 1 surfaces: the markdown editor (CodeMirror), the code-file editor, the Bot composer (plain textarea and rich CodeMirror), the coding-tab composer and the new-coding-session box. Terminal history suggestions are release 2. Terminal model suggestions are an option after that. Notes (Tiptap), the repo-file textarea (`tab/Files.tsx`), email body and every other textarea are later (same hook, one host call each).
2. "The editable CodeMirror editors (code and markdown)": only markdown is CodeMirror today (`FileEditor.tsx`, and `RichField.tsx` for the rich composer). The code-file editor (`CodeSurface.tsx` `CodeEditor`) is a textarea over a highlight underlay, and the repo-file editor is a bare textarea (1-today.md 1.2). This design does not migrate the code editor to CodeMirror. It draws the ghost inside the existing highlight underlay, which already mirrors the textarea's metrics exactly. Confirm first in TAB-5.
3. Next line, defined: the model is asked to continue from the caret. The result is kept as (a) the rest of the current line, plus (b) up to N further lines when the model produced them and they are not a blank line or a cut-off fragment. N is 2 in editors and 1 in composers. If the current line is already complete, the first character of the result is a newline, which is the next-line case. Typing Enter on a ghost that starts with a newline keeps the rest of the ghost (see reuse in 4.2).
4. The Tab split. A visible ghost wins Tab, in every host, because the owner can see it. Tab's old job comes back the moment the ghost is gone: Esc, a keystroke that does not match it, a caret move, blur. Shift+Tab is never touched (pinned by a hardening test, 1-today.md 2.3). Terminals never use Tab (section 5.6).
5. Plugin first. The feature is one server plugin and one desktop plugin, both with the id `inline-complete` (not `complete`: that word is generic and the `coreimports` ratchet flags core comparisons to plugin ids, so a later status string `'complete'` in core would fail). Core gets only three small generic hooks, each in its own commit and package: a field-extension contract for text hosts (TAB-1), a one-shot completion capability on the model clients plus a silent-budget-sources set (TAB-2), and an abort signal on the desktop request helper (TAB-1). No feature code in `loop.ts`, `http.ts`, `db.ts`, `prompt.ts`, `snapshot.ts`.
6. Settings rows live in the plugin's settings contribution, but a plugin section only shows where a page hosts a `Placed` place, and a row with a `setting=` id needs a registry entry (checked at f1961cda9: `Settings.tsx:149` hosts only `place="browser"`; `ChatSettings` (`Settings.tsx:308`) hosts none; `settingRow.tsx:43`: "A row with no registry entry never shows"; search and deep links read `settings-registry.ts`, and a one-home test enforces it). So TAB-6 makes two small core edits, in their own commit: one `Placed place="chat"` line in `ChatSettings` (`R/pages/Settings.tsx`) and a registry entry per row in `PR/settings-registry.ts` (checked: it lives in the protocol package; `PR/settings-registry.test.ts` is the one-home test and `D/e2e/pr/settings-registry.spec.ts` with `settings-registry.snapshot.json` pins the list, so TAB-6 updates the snapshot too). It does not touch `protocol/src/index.ts` or `S/settings.ts`. Because NM-A2, NM-D1 and the other Settings owners touch these files in flight, TAB-6 starts after they merge (section 11). The section sits on the Chat page and is searchable through those registry entries.
7. Day one, said plainly. With the defaults in section 8, an owner on the Claude plan with no Ollama or llama.cpp sees no ghost text until they choose a model: the plan client and the Cursor and Grok clients are disabled for completions, and Auto picks only a local runtime. The paths that work on day one are (a) a local runtime the owner already runs, (b) an "Other server" endpoint (after MA-2 merges), and (c) the ChatGPT login if its small-model latency passes the spike in TAB-2 (section 8). An owner with none of these sees only the quiet hint with its one-click choice (when a fast model exists), so the feature ships on, but a plan-only owner meets the hint first, not ghost text. This is a stated product limit, not a bug, and it is the first thing the owner is asked about in section 12.

## 3. UX spec, per surface

### 3.0 The ghost, everywhere
- Look: the ghost is the text after the caret, in the system secondary label colour (`--label-2`, falling back to `--text-3`, which is 4.5:1 in the shipped themes; confirm the contrast of the chosen token on every theme in TAB-4). Under Increase Contrast it uses `--text-2`. Same font, size, weight and line height as the typed text. Never an opacity (REFERENCE.md: "Never dim text with opacity"). No border, no chip, no background, no animation. It appears and disappears at once; keyboard-driven changes never animate in this app and Reduce Motion changes nothing here.
- No layout shift. The ghost is after the caret, so nothing before it moves. In the composers the box never grows because of ghost text: the ghost is clipped to the box's current height (it is drawn in an overlay), and accept then grows the box exactly as typing does. In the editors the rest-of-line part never reflows the typed text; extra ghost lines are block widgets that push only the lines below the caret down, only while shown, at most 3 lines (this is VS Code's behaviour; the e2e specs assert that the caret line's top and everything above it do not move).
- Accept all: Tab. Accept one word: ⌘→ (Ctrl→ on Windows and Linux). Dismiss: Esc. The same suggestion is not shown again for the same text before the caret; the next typed character or caret move that changes the context allows a new request. Manual trigger: ⌥\ (Alt+\), which asks now and ignores the debounce and the minimum-length rule. A word is a run of letters and digits, or a run of other non-space characters, plus the whitespace that follows it, using `Intl.Segmenter` with a fallback regexp so CJK text accepts a segment at a time.
- Accepted text is inserted as plain text, as one undo step. Cmd+Z removes the whole accepted text and leaves the ghost gone. In a textarea the insert goes through `execCommand('insertText')` (the way `R/lib/textReplace.ts` does, so undo keeps working); in CodeMirror it is one transaction with user event `input.complete`. Whether undo restores a single step in Electron's textarea is UNVERIFIED and is tested in TAB-5.
- The ghost is only text. It is never rendered as HTML or Markdown. Control characters and ANSI escapes are stripped on the server and again on the client. Accepting never submits, sends, runs or saves anything.
- Native predictive text: fields that show our ghost carry `writingsuggestions="false"`, `autocorrect="off"` and `spellcheck` unchanged, so the OS does not draw a second ghost (Chromium 124+ attribute, 2-research.md section 1). Fields where completion is switched off keep the system behaviour. Whether macOS still draws its own ghost in Electron fields is UNVERIFIED; TAB-5 includes a manual check on macOS Sonoma or later with the system feature on.
- Accessibility: the ghost node is `aria-hidden`. The field gets `aria-describedby` pointing at a visually hidden live region (`role="status"`, `aria-live="polite"`). When a NEW suggestion first appears and the owner has paused typing for 600 ms, the region reads "Suggestion: <first 80 characters>. Press Tab to accept, Escape to dismiss." The wording uses the accept key the owner chose. Trimming a suggestion as the owner types matching characters does not announce again. Dismiss and accept announce nothing (the field text change is read by VoiceOver as it always is). Tab is captured only while a ghost is visible and Esc releases it at once, so there is no keyboard trap. A setting "Read suggestions aloud with a screen reader" is on by default and only matters when `app.isAccessibilitySupportEnabled()` is true.
- Guards that hide the ghost and stop requests, in every host:
  - an IME composition is active (`compositionstart` to `compositionend`; the overlay is a sibling element and is hidden by a class toggle, and CodeMirror dispatches nothing while `view.composing`);
  - the selection is not collapsed;
  - the caret is not at the end of a line (the next character must be a line break, the end of the text, or only closing brackets and whitespace in an editor);
  - in a plain textarea (the composers, the code editor's underlay, later the repo-file box) with more text below the caret: the ghost is only the first line of the result, never a newline and never more than fits on the caret's visual line (it is cut at the last word that fits the remaining width, measured in the mirror), so it can never overlap or push the real lines below. A multi-line or next-line ghost in a textarea shows only when the caret is at the end of the whole text. CodeMirror hosts keep the block-widget rule above (they reflow real lines, so they can show more);
  - a picker or popup is open (the composer's `/`, `$`, `:`, `@`, `#` pickers; CodeMirror `completionStatus(state)` is non-null; the notes slash list);
  - the field is disabled, read-only, or dictation is inserting text;
  - the field is a secret field or not an opted-in surface (section 7);
  - a surface switch is off, the model is missing, a cap is reached, or the model is marked too slow (section 6);
  - the text before the caret on the line is only whitespace, unless a ghost is already showing (so Tab indents normally at the start of a line, and the next-line ghost kept across an Enter still shows);
  - in a composer, the draft is empty or shorter than 12 characters, or the line is a slash command (`^/\w*$`). An empty box shows nothing, so the Tab-from-an-empty-composer jump to an approval card (`ApprovalCardView.tsx`) cannot conflict. TAB-7 handles the empty box on its own terms.

### 3.1 Markdown editor (`R/plugins/docs/FileEditor.tsx`, CodeMirror, Bot files and notes in source view)
- Trigger: after an edit, with the caret at a line end, the line has non-space text before the caret, and the debounce has elapsed. The same applies after Enter on a line that had text (a next-line ghost). The first 200 characters of a document and a markdown front-matter block still get ghost text; fenced code blocks follow the code rules.
- Keys (all in one `Prec.highest` keymap that returns false when no ghost shows): Tab accept all, ⌘→ accept word, Esc dismiss, Alt+\ trigger. With no ghost: Tab and Shift-Tab keep the list indent of `mdKeys` (`cm.ts`), and Esc keeps exiting the editor (FileEditor line ~150). With a ghost showing in a list item: Tab accepts, and the owner indents with Esc then Tab, or Shift-Tab to outdent (Zed's rule).
- States: idle, pending (a request is in flight; nothing is drawn, no spinner), shown, dismissed (until the context changes), paused (cap or slow model; a one-line status in Settings and one toast per day), off.
- Accessibility: as 3.0. The editor's content element gets the describedby region and `writingsuggestions=false`.

### 3.2 Code-file editor (`R/plugins/docs/CodeSurface.tsx` `CodeEditor`, textarea over a highlight underlay)
- The ghost span is rendered inside the underlay at the caret offset, so wrap, tab stops and scroll already match. Tab today inserts two spaces (`CodeSurface.tsx` ~112-120); with a ghost showing, Tab accepts instead; otherwise unchanged. Esc dismisses, and with no ghost does what it does today.
- Language comes from the file extension. The path goes to the server so secret paths and the owner's exclusion globs are applied there. A multi-line ghost needs the underlay to grow; since the underlay and textarea share one scroll box with `wrap="off"`, extra lines are clipped to the visible height and the rest is accepted with the Tab (confirm in TAB-5; fall back to showing only the rest of the current line if the underlay cannot grow without a shift).

### 3.3 Bot composer (`R/components/Composer.tsx` through `ComposerField`; plain textarea and the rich CodeMirror mode)
- Trigger: draft of 12 or more characters, caret at the end of a line, 250 ms after the last keystroke (hosted) or 120 ms (local). Enter sends in this composer, so a next-line ghost can only appear after Shift+Enter (soft Enter) and is at most one extra line.
- Key order in `onKeyDown` (checked at `Composer.tsx` 699-727: dictate shortcut, mode cycle, stash keys and plan key run first and are not ghost keys; then the picker branch; then Enter/ArrowUp/Esc). The ghost branch goes in at one place, right after the picker branch and before the Enter/Esc chain: the picker branch (picker open: Tab or Enter picks, Esc closes; the ghost is hidden while a picker is open, so there is no conflict); then the ghost branch (ghost shown: Tab accept all, ⌘→ accept word, Esc dismiss, each `preventDefault` and `stopPropagation`); then the old chain (edit-cancel on Esc, interrupt a running turn on Esc, send on Enter, mode and plan keys). So Esc never interrupts a running turn while a ghost is showing, and the second Esc does. Because the React handler runs before the `window` keydown listener of `ApprovalCardView`, a consumed Tab is never seen there.
- Rich mode (`RichField`): Tab and Shift-Tab call `tabKey` (nest a list item, indent a fenced block, else focus moves). The ghost keymap sits above it in the same `Prec.highest` array. Ghost visible: Tab accepts. No ghost: `tabKey` as today.
- Plain mode: the overlay is a mirror element behind the textarea (section 5.4). `ComposerField` returns a bare `<textarea>` today (`ComposerField.tsx:30`), and `glass.css:107` and `CodeSessionTab.tsx` select `.composer textarea`. When a plugin contributes an overlay, TAB-1 makes `ComposerField` return a wrapper (`<div class="field-wrap">`, `position: relative`, the textarea and the mirror as children), and the same commit updates those selectors so the textarea keeps its look; with no contribution it still returns the bare textarea, so nothing changes. TAB-1 tests both. The textarea's background is already transparent in the composer; the confirm-first check is that it stays transparent in every theme and with Liquid Glass on.
- Dictation (`useDictateInsert`) suppresses ghost text while it inserts. `textReplace.ts` swaps text on `input`; the engine reads the value after the event settles (one microtask) and clears on every `input`, so the two listeners cannot fight.
- Per-agent drafts (`composerDrafts`) are unaffected: a ghost is never part of the draft, and switching agents clears it.

### 3.4 Coding-tab composer (`R/plugins/claude-code/tab/Composer.tsx`) and the new-session box (`R/components/NewTabCoding.tsx:500`)
- Same host (`ComposerField` for the tab composer; the new-session box gets the same textarea host call). Pickers: `@` files, sessions, models, projects, machines; `#` PRs; `$` and `:` skills; `/` commands. Picker open: Tab or Enter picks (line ~370), ghost hidden. Esc order: ghost first, then `hush` (closes pickers), then edit-cancel, then interrupt. Context sent is the same as the Bot composer, never repo files and never the transcript's tool output.
- Per DECISIONS and general-purpose.md ("coding things stay in coding places"): the coding composer is a coding place. Nothing from this feature appears in a general Bot's UI except what the Bot composer already gets.

### 3.5 Terminal (release 2: TAB-8; release 3: TAB-9)
See section 5.6. Summary: suggestions from the owner's own terminal history, no model, accepted with → (Ctrl→ is not used); Tab always belongs to the shell.

### 3.6 Release 1.5: Suggested next prompt (TAB-7)
After a turn finishes, the empty composer may show a predicted next message in the same ghost style. Tab or → accepts, Esc dismisses, typing anything dismisses. It is on the same pipeline with `mode: 'next-prompt'`, one request per finished turn, no tools, and it is skipped when the turn used tainted content (the generic `TurnState.tainted` flag, section 7) or an approval card is pending (Tab-from-empty belongs to the card then).

## 4. Behaviour of the engine (client)

### 4.1 Requests
- One engine instance per host field, with a stable `streamId`. A keystroke aborts the request in flight in the same tick (`AbortController`), and a response whose `anchor` (caret offset plus a hash of the 200 characters before it) no longer matches is discarded.
- Debounce: 120 ms when the chosen model is local or has native fill-in-the-middle, 200 ms for hosted chat models, 250 ms in the composers. Manual trigger: none. Both are plain numbers in one table so the owner's "Fast / Balanced / Frugal" select (settings) just picks a multiplier row (0.6, 1, 2).
- Context: the 2,000 characters before the caret and the 800 after it (about 700 tokens), cut on a line boundary. The editors add the file name and language. The composers add up to the owner's last two messages in the same thread, 300 characters each, owner messages only. Nothing else (section 7).
- Output: `maxTokens` 48 in the composers, 64 in editors, stop on a blank line and on the structural end of the fragment. The request timeout is 3 s on the client and 2.5 s on the server, then the request is dropped without a message.
- Failure states. Circuit breaker: after 3 consecutive failures (network error, timeout, 5xx; not 204 or 429) automatic requests for that engine stop for 30 s, then 60 s, then 5 min (doubling, capped), and a success resets it; the manual trigger always asks. This stops an unreachable server being hit every 250 ms. A 401 that survives the token refresh must not call `onAuthExpired` from a cosmetic call: the client passes `quiet: true` to `request()` (TAB-1 adds it next to `signal`), which skips `onAuthExpired` and treats the 401 as a failure for the breaker. Checked at `lib/net.ts:58,89-108`: `withAuthRetry` calls `env.onAuthExpired?.()` after a failed refresh; the quiet option is a small change there.

### 4.2 Reuse, cache, no-suggestion
- Reuse: when the typed character matches the first character of the shown ghost (or Enter matches a leading newline plus its indentation), the ghost is trimmed in place and no request is made. This is our design, not from a source in the research.
- Cache: in memory only, 50 entries per surface, 5 minutes, key = hash of (last 400 characters before the caret, first 100 after, model id, mode, `maxLines`). A cache hit shows on the keystroke with no debounce (one frame). A "no suggestion" answer is cached for 30 seconds so a backspace and retype does not ask again. The cache is dropped on quit, on switching the completion model, and when the owner's exclusion rules change.
- Suppress low value (Cursor's idea, 2-research.md section 1): empty or whitespace-only text; text that repeats the next characters of the suffix or the last characters of the prefix; a refusal or chat phrase ("I'm sorry", "As an AI", "Here is"); an unbalanced code fence the model added; output cut mid-token by the token limit with no complete first line. These are server rules (TAB-3), testable on a fixed table.

### 4.3 Latency targets (design numbers, to be measured; the tests assert the engine's own budget on a fake clock and never a real model's speed)
| What | Target |
|---|---|
| Keystroke to old ghost trimmed or hidden | same frame, at most 16 ms |
| Keystroke to in-flight request aborted (client) | same tick |
| Abort to the provider call cancelled (server, fake provider) | 50 ms |
| Cache hit or reuse to ghost shown | at most 1 frame, no network |
| Last keystroke to ghost shown, hosted, p50 / p95 | 700 ms / 1,500 ms |
| Same for a local model, p50 / p95 | 350 ms / 900 ms |
| Server overhead around the provider call (route, filters, post-process), fake provider | at most 20 ms |
| Hard timeout, then silent drop | client 3 s, server 2.5 s |

The Gmail Smart Compose target is about 100 ms per keystroke (2-research.md); Continue's example local timeout is 150 ms; neither is a promise for a hosted chat model, so the table is the product target, and the Settings page shows a measured rolling p50 and p95 per model from real use. If a model's rolling p50 is over 1.5 s after 20 requests, automatic requests pause for that surface for the session and the Settings row says "This model is slow for completions. Pick a faster one." (the manual trigger still works).

## 5. Architecture

### 5.1 Pieces
```
desktop (renderer)
  lib/fieldExtensions.ts        generic contract: hosts ask for extensions per field   (TAB-1, core, generic)
  lib/net.ts                    request() takes an optional AbortSignal                  (TAB-1, core, generic)
  plugins/inline-complete/             the desktop plugin                                       (TAB-4 to TAB-8)
    engine.ts                   debounce, abort, reuse, cache, guards, key decision table; takes a Clock
    client.ts                   POST /api/complete with a signal; no api.ts change
    cm.ts                       CodeMirror 6 extension: StateField + widget decoration + Prec.highest keymap
    textarea.tsx                overlay for textareas, the composers and the code editor
    terminal.ts                 history ghost for xterm (TAB-8)
    settings.tsx                the settings section                                     (TAB-6)
    index.ts                    DesktopPlugin: fields + settings contributions
shared (D/shared)
  fieldChords.ts                FIELD_CHORDS: accept, word, dismiss, trigger (field-scoped, listed once; a sibling of appChords.ts, not in it)
server (S)
  providers/*                   optional complete() on the model clients                  (TAB-2, core, generic)
  claude.ts                     SILENT_BUDGET_SOURCES set, 'inline-complete' added by the plugin (TAB-2, core, generic)
  plugins/inline-complete/             the server plugin                                        (TAB-3)
    index.ts                    manifest, route POST /api/complete, GET /api/complete/models, settings schema
    strategies.ts               fim-suffix, infill, chat fallback
    prompt.ts                   the strict chat prompt and the post-processing
    filters.ts                  privacy filters, secret paths, exclusion globs, scrub
    spend.ts                    daily cap
    fimcache.ts                 which model supports which strategy, learned and kept in memory
```

### 5.2 The generic desktop hook (TAB-1)
`lib/fieldExtensions.ts` exports `FieldInfo` (surface id such as `composer`, `coding-composer`, `markdown`, `code`; kind `cm` or `textarea` or `terminal`; the file path if any; a `secret` flag; an agent id; getters for "a picker is open" and "dictating") and `useFieldExtensions(info)`. `DesktopPlugin` gets an optional `fields` contribution: `{ id, applies(info): boolean, cm?(info): Extension, textarea?(info): TextareaController }`, where a `TextareaController` has `onKeyDown(e)`, `onInput(e)`, `overlay(): ReactNode` and `attach(el)`. The generic hosts call it:
- `ComposerField.tsx` (both composers through one call; the rich path hands `cm` extensions to `RichField`),
- `RichField.tsx`, `FileEditor.tsx` (add the extensions to their extension list),
- `CodeSurface.tsx` `CodeEditor` and `NewTabCoding.tsx` (textarea controller).
The contract is generic ("inline decorations and key handlers for text fields"): a spell checker or a snippet plugin could use it. The composer files get one call each, no feature names.

Three corrections after the check (evidence in "Changes after check"):
- Pure data. `plugins/*/index.ts` is eager-globbed and "Pure data (no React)", and `RichField` is lazy to keep CodeMirror out of the main chunk. So the `fields` contribution carries no extension code: `cm` and `textarea` are `load: () => import('./cm')` style async loaders, and a CodeMirror host resolves them in an effect and adds the result through a compartment. `applies(info)` stays synchronous and plain.
- Host state is passed as props. `FieldInfo` needs "a picker is open", "dictating" and the agent id, which only `Composer.tsx` and `tab/Composer.tsx` know (`aria-controls` is not a reliable proxy). Those two files each pass `pickerOpen: boolean`, `dictating: boolean` and `agentId` through `FieldProps` into the host call (one added prop each, no feature names); both files are in TAB-1's list.
- Chords. `FIELD_CHORDS` lives in a new sibling `D/shared/fieldChords.ts`, because `appChords.ts` is for window-level shortcuts and says composer-scoped keys are not in it. ⌘→ is in `WEB_CHORDS` (`webforward`) and in `RESERVED_COCOA`; it is safe in a non-empty field because `paneSwitchOk` does not switch panes there, and TAB-1 runs `appChords.test.ts` and `webChords.test.ts` to prove it. `Alt+\` types a guillemet on some Mac layouts, so it is matched by `e.code === 'Backslash'` with Alt, never by `e.key`.

### 5.3 The server plugin and its route (TAB-3)
- Manifest: id `inline-complete`, name "Inline completion", `tools: []`, `hot: []`, `outbound: []`, `alwaysOn: true`, `hidden: true`, `defaultEnabled: false`, `suggestable: false`, exactly like `S/plugins/bookmarks/index.ts` (lines 26-29). Checked: enablement is per Bot (`agent.plugins`) and `defaultEnabled` only seeds new Bots, so a visible default-on tool-less plugin would show in every Bot's plugin list and existing Bots would not have it. `alwaysOn` plus `hidden` makes the plugin run for everyone with no per-Bot switch; the one owner switch is the Settings section (section 6). Template: `S/plugins/bookmarks/index.ts` (owner routes) and `S/plugins/steerack/index.ts` (background).
- Upgrade path. An existing owner with existing Bots: the plugin is `alwaysOn`, so it applies on update with no change to any Bot's `plugins` list and `syncInstalled` leaves customised Bots alone. The settings are absent on first run, and absent means the defaults of section 6 (switches on, model Auto, cap US$1.00). So the first launch after the update shows the quiet first-run hint of section 6 once, and ghost text appears only if Auto found a usable model. TAB-3 tests: a fresh data folder and a data folder from before the plugin both boot, `plugins/registry`, `installed-default.test.ts` and `contract.test.ts` (which enumerate manifests) still pass with the new manifest, and a customised Bot's plugin list is unchanged.
- `POST /api/complete`, owner only (`const no = denyNonOwner(c); if (no) return no`). Body: `{ streamId, surface, mode: 'line' | 'next-prompt', prefix, suffix, path?, language?, recent?: string[], maxLines }`. Response: `200 { text, model, strategy, ms }`, or `204` for "nothing to show" (also for every filtered request, so a filtered request is indistinguishable from an empty answer), or `429 { paused: 'cap' | 'budget' | 'slow' | 'off', until? }`. Never an error toast: the desktop engine treats any failure as no suggestion.
- A new request with the same `streamId` aborts the previous one on the server (`AbortController` keyed by streamId, cleaned on completion). Client disconnect (`c.req.raw.signal`) also aborts.
- `GET /api/complete/models`: every configured model (from `S/providers/registry.ts` and `models.ts`), each with `{ id, label, provider, where: 'this computer' | 'your server' | 'hosted', speed: 'fast' | 'slow' | 'unsupported', reason? }`, for the settings select. `speed` comes from TAB-2's `canComplete(model)`.
- Model choice: the owner's pick, else Auto (section 8). The source string is `inline-complete`.
- One-shot, no tools, outside the agent loop: the route never touches `loop.ts`, never creates a thread, a session or a transcript entry, and passes no tool list to a client. A test asserts the body that reaches the fake provider has no tools field.
- Hot-path cost: the plugin itself writes nothing to the database. `withGuards` does write, as it does for every model call: a `usage` upsert and a `usage_calls` row per request (`usage.ts:113`). So each completion costs two small writes, and the retention prune of `usage_calls` applies. Completions count toward the `background` budget feature (`featureOf('inline-complete')` falls to `'background'`, `protocol/src/index.ts:647`), so they share the background cap and the per-Bot and total caps, and enough of them can reach the global hard stop. That is accepted for release 1 and is why the plugin's own daily cap (5.8) sits below them. The plugin keeps its own in-memory counters for the rolling p50 and p95 and request count, which reset on restart.

### 5.4 Textarea overlay (TAB-5)
The real textarea stays the source of truth for caret, selection and IME. A sibling mirror element behind it copies font, padding, border width, `letter-spacing`, `tab-size`, `white-space: pre-wrap`, `overflow-wrap`, and scroll position (synced on `scroll` and on every input); it renders the typed text in a transparent colour followed by the ghost span, so the ghost lands exactly after the caret. Clipped by `overflow: hidden` to the textarea's box, never part of the layout flow (`position: absolute; inset: 0; pointer-events: none`). Rules from the research: do not touch the DOM near the caret during composition (the overlay is a sibling, toggled with a class), copy metrics exactly (a `ResizeObserver` and a font-load listener re-sync), clear on blur, scroll and resize. For the code editor the mirror already exists (the highlight underlay), so the ghost is a span inserted at the caret offset in the underlay's token output. Fallback if a theme or Liquid Glass makes the textarea background opaque: render the ghost as a single line in the composer's footer instead of inline, which is a worse look but never wrong; the e2e specs catch it.

### 5.5 Provider strategies (TAB-2 and TAB-3)
Completions are one-shot requests. Strategy per model, chosen once per model and remembered for the session:
1. Native fill-in-the-middle through the server's own `suffix`, never hard-coded tokens (2-research.md section 3: CodeLlama, Codestral and StarCoder2 tokens were not verified, so do not write them from memory):
   - Ollama: `/api/generate` with `suffix`, `options.stop`, `options.num_predict`.
   - llama.cpp: `/infill`, or `/v1/completions` with `suffix` where present. UNVERIFIED parameters; TAB-3 starts by reading the pinned llama.cpp server README and probing a fake.
   - OpenAI-compatible endpoints with a completions route and a `suffix` field: `/v1/completions` (the hosted FIM routes in the research use `prompt`, `suffix`, `stop`, `max_tokens` with a different base path; the client finds the path by probe only, built from the base that MA-2's `resolveBase` returns. There is no new path field in the Other server config, which MA-2's brief keeps narrow. A route the probe cannot find falls back to strategy 2). The completion calls live in a new sibling file `S/plugins/local/complete.ts`, not in `runtime.ts`, which MA-2 changes (section 11).
2. Prompted chat completion for everything else (hosted chat models, LM Studio, MLX, LiteLLM chat routes): `chat/completions` or the provider's own API with a strict system prompt ("Return only the text to insert at the marker. No commentary, no code fences, no repetition of the text before or after."), the text in tagged blocks (`<before>`, `<after>`), `max_tokens` low, stop sequences, and defensive post-processing (strip fences and quotes, cut anything after the first stop, drop a repeated suffix). Assistant prefill is not used (newer models reject it, 2-research.md section 3).
3. Detection, not configuration: on the first request for a model the plugin tries strategy 1 where the runtime is known to offer it and falls back to 2 on a 400, "unsupported", or a response that ignores the suffix. The result is cached in `fimcache.ts` for the session (the same idea as MA-5's learned capabilities; it does not touch `caps.ts`). A "Test this model" button (Dev mode, like MA-5's probe) shows which strategy was chosen and the latency.
4. Refusals: a model whose client cannot answer a tiny unattended request quickly is listed but disabled with a reason: the Claude plan client (a CLI is spawned per call, `MAX_REVIEWS = 2`), and the Cursor and Grok CLI clients (attended sources only, `ATTENDED = user, task, triage`, `NeedsUnattendedModel`). TAB-2's `canComplete(model)` returns `fast`, `slow` or `no` from the client; nothing names a provider in the plugin. Whether the ChatGPT-login client records cost for a tiny call is UNVERIFIED; the request-count cap below covers it either way. Its small-model latency is also unmeasured; TAB-2 starts with a spike (section 8) because it decides what the plan-only owner gets on day one.

Model-side safety: output is text only; the route cuts it at `maxTokens` and at the stop sequences. A model can continue past the intended gap (a general property of fill-in-the-middle models; the Ollama page does not say so, so this is not cited as documented), so stop sequences and the post-processor cut it regardless.

### 5.6 Terminal (TAB-8 and TAB-9)
`R/plugins/coding/TermView.tsx`: xterm sends every key to the pty from `t.onData` (line ~205). Tab is the shell's own completion and stays so: a test asserts that with a ghost visible, Tab reaches the pty unchanged.
- Release 2, history only, no model, no network: Tabs records the commands the owner ran in its own terminal tabs, from a tracked line buffer (reset to "unknown" on any escape sequence, arrow key, Tab, Ctrl-C or paste, so we only suggest when we know the line). The history is local, never contains lines that start with a space or that `detectSecrets` flags, and is capped (500 lines, per machine). Matching is prefix match on the tracked line, most recent first. Accept with → at the end of the line (it sends the missing characters to the pty, never a newline: the owner presses Enter). Ctrl+→ is not used. Dismiss: keep typing, or Esc.
- The ghost is a DOM overlay at the cursor cell (positions from `buffer.active.cursorX/cursorY` and the cell size), or an xterm decoration if the spike shows one can draw inline text (`registerDecoration` is experimental; UNVERIFIED). Both are spiked first in TAB-8.
- Double ghost: some shells already suggest (zsh autosuggestions draws grey text after the cursor). TAB-8 spikes reading the cell after the cursor (`buffer.active.getLine(y).getCell(x)`); if it is non-blank with a dim palette colour, our ghost stays hidden. UNVERIFIED. If the spike fails, a Settings row says "Turn this off if your shell already suggests commands."
- Release 3, model suggestions, option, off by default: needs the real command line, so it only works where shell integration marks are available (OSC 133, to be added in the same package); the request carries only the current line, the working directory name and the last 5 commands (never output), and is subject to every privacy rule. Accept stays → and never inserts a newline.

### 5.7 Caching and cancelling
Covered in 4.1 and 4.2 (client) and 5.3 (server abort by streamId). In addition the server collapses two identical in-flight requests (same hash and model) to one provider call, and keeps the prompt's stable part first and the volatile text last so provider-side prompt caches can help.

### 5.8 Spend
- Source `inline-complete`. TAB-2 adds a generic `SILENT_BUDGET_SOURCES` set to `claude.ts` (the list `before()` already hard-codes at `claude.ts:366`: activity, botid, crew-floor, crew-novelty, thread-title); the plugin adds `inline-complete` to it at load. A refused request is a silent `429 paused: 'budget'`.
- The plugin's own daily cap is a number in its settings (default US$1.00, per day in the owner's time zone, 0 means off), summed from the usage ledger rows with source `inline-complete`. The `usageSources` API is the outside quota-sources setting, not a ledger-by-source reader, so the plugin reads `ctx.usage` (the `Usage` class in `S/usage.ts`, table `usage_calls`, column `source`) directly; if `ctx.usage` has no by-source sum, TAB-3 adds a small read-only method to `Usage` (generic: "spend today for a source") in its own commit, and confirms first. There is also a count failsafe of 1,500 requests a day, because a plan or ChatGPT-login client may not record a price for a small call. The cap is checked before every request; over it, the route answers `429 paused: 'cap'`, and the desktop shows one toast per day ("Inline completion paused until tomorrow: daily limit reached. Change it in Settings > Chat > Inline completion") and a banner in the Settings section. Tabs's global budget hard stop also pauses completions with `paused: 'budget'` and the same wording.
- Cost estimate for the Settings page: ~700 input tokens and ~30 output tokens per request. That is roughly 0.05 to 0.5 cents on a cheap hosted model (arithmetic from listed prices in the research, not measured), so the default cap is about 200 to 2,000 requests. The page shows today's request count and spend, from the ledger.

## 6. Settings (plugin settings section "Inline completion", Chat page; confirm the page accepts a contribution first)

| Row | Control | Default |
|---|---|---|
| Inline completion in editors | switch | on |
| Inline completion in the message box | switch (covers the Bot and coding composers) | on |
| Inline completion in terminals | select: Off, History only | History only (once TAB-8 ships; the row is absent before) |
| Completion model | `Combobox` listing every configured model, with a badge (Fast, Slow, Not supported, This computer, Your server, Hosted) and a reason on the disabled ones | Auto |
| Speed | select: Fast, Balanced, Frugal (debounce multipliers) | Balanced |
| Next-line suggestions | select: One line, Up to two lines (composers are always one extra line at most) | Up to two lines |
| Accept with | select: Tab, Right arrow | Tab |
| Daily spend limit | number, US$, 0 is off | 1.00 |
| Never complete in these files | text, one glob per line (the secret-file rules are always on and cannot be removed) | `.env*`, `*.pem`, `*.key`, `id_*`, `*credentials*`, `secrets.*` |
| Read suggestions aloud with a screen reader | switch | on |

- Plain disclosure line under the model row, built from the chosen model's `where`. `where` is worded by where the Tabs server runs, not where the window runs (a desktop paired to a remote Tabs server has its "local" runtime on that server): "Text around your cursor is sent to <provider name> when you pause typing. It stays on the computer that runs Tabs." for a local runtime (when the app is paired to a remote Tabs server, "the computer that runs Tabs (<host>)"); "...sent to the server you set up at <host>." for a server of the owner's; "...sent to <provider name>, which hosts this model." for a hosted one. In the composers, with Suggested next prompt on (TAB-7), the line adds "After a reply, the last reply from your Bot is also sent, to suggest your next message." Below it, always: "Nothing is sent from password or key fields, from files such as .env, or from web pages you open."
- With no usable model (Auto found nothing): completions stay off. The Settings section shows "Inline completion is off. Choose a model to turn it on." and each surface shows nothing, except one quiet hint line the first time the owner types in a composer or editor after launch: "Inline completion is off. Choose a model in Settings > Chat." (a link, a Banner `kind="info"` style, once per day; not in a coding composer on a general Bot). This is also the first-run hint after an upgrade.
- What the owner gets on day one, by setup (the same table is in section 12): local runtime running: ghost text at once. Claude plan only: nothing until a model is chosen (the hint offers the one-click choice of section 8). ChatGPT login: available as a one-click choice only if the spike passes. "Other server": after MA-2 merges.
- The model list is a `Combobox` (known option set), the accept key is a select, the switches are `Switch`es; copy says "Dev mode" wherever the Test button is mentioned; every string goes through `t()` and into the locale catalogs (`pnpm i18n:check`).
- Telemetry: none. Logs carry lengths, strategy and milliseconds, never text.

## 7. Privacy

0. Shared secret-path rules. The server plugin keeps its own copy of the secret-path lists in `S/plugins/inline-complete/filters.ts` instead of importing `S/plugins/claude-code/secretpaths.ts` (a plugin must not depend on another plugin that can be disabled or moved; the ratchet would not catch it, but a disabled claude-code plugin would). A test imports both and asserts the two lists are equal, so they cannot drift.
1. Opt-in surfaces only. A field gets completion only when its host asks the extension hook (section 5.2), so password and secret fields (`VaultView`, `SecretSourceInput`, `BackupView`, `PasswordPrompt`), the address bar and omniboxes, search fields, Settings fields and the terminal (until TAB-8) cannot receive it by accident. The extension also refuses any element with `type=password`, an `autocomplete` of `password`, `one-time-code` or `cc-*`, or `data-no-complete`.
2. Secret text. The client skips a request when `detectSecrets` (`R/lib/secretPaste.ts`) flags the last 120 characters before the caret. The server runs `@boathouse/protocol/redact` over the whole context (secret anywhere in the last 120 characters before the caret: drop the request; older: replace by `[redacted]`) and `ctx.vault?.scrubAll` (as `steerack/ack.ts` does).
3. Files. The server applies its own copy of the secret-path rules (point 0; same `SECRET`, `HOME_SECRET_DIRS`, `isSecretPath` as `S/plugins/claude-code/secretpaths.ts`) to the `path` of the request and the owner's glob list, and answers `204` with no provider call. These rules are always on. (Copilot's own docs call exclusion a guardrail, not a security boundary; the Settings text does not claim more.) No other file's content is ever added as context in release 1.
4. Untrusted content. The prompt may contain only: the text of the field, the file name and language, and the owner's own recent messages in the same thread. Transcript text, tool results, web page context chips (`R/components/…` page-context), Bot replies and library documents are never added. TAB-7 (next prompt) uses the last Bot reply and therefore refuses to run when that turn was tainted or when any tool result in it came from the web, using the existing per-turn taint state.
5. Nothing acts. No tools, no thread, no transcript, no file write, no send. Ghost text from a model is never executed, even in a terminal (a newline in a suggestion is removed).
6. Prompt injection inside the document is inert: the worst a hostile document can do is make the ghost say something silly. The system prompt says the text inside the tags is data. The output is plain text and goes through the strip rules (3.0).
7. No persistence. Suggestions, the cache and the request text are in memory, never written to disk or to the log, and dropped on quit.
8. Which provider gets what. Shown in Settings (section 6). A cloud model needs an explicit pick (section 8, decision 1). The managed-settings lock (`SettingRow` managed lock) can pin the switches off.
9. Third-party libraries. None are added. `codemirror-copilot` (MIT) and `@valtown/codemirror-codeium` (archived, hosted service, licence file unchecked) are not used; the CodeMirror extension is our own (2-research.md section 2).

## 8. Which model, and what is the default

- Recommended: a small, fast, code-capable model. In order: (a) a local fill-in-the-middle model on Ollama or llama.cpp (a 1B to 7B code model, "Continue recommends Qwen-coder 1.5B/7B and Codestral for open models" in the research, so naming a class and not an id here); (b) the smallest tier of a hosted provider the owner already uses. No test or code path names a provider or model.
- Auto, the shipped default, resolves to: a running local runtime model that the probe shows supports native fill-in-the-middle or answers a prompted completion within the local target; else nothing. Auto never silently picks a cloud model, because "on by default" would then send drafts to a company the owner did not choose for this. When Auto finds nothing, the quiet hint in section 6 offers a one-click "Use <model>" for the fastest configured model whose `canComplete` is `fast` (a hosted small model, or the ChatGPT login's small model if the spike below passes), naming the provider in the confirmation line; the owner confirms once. That keeps the brief's defaults (on for the editors and the composer) true without sending text anywhere unasked, and it is still an explicit click, so decision 12.1 holds.
- The Background model (`lowModel`) is not reused as the default because it defaults to "auto" on a Claude plan, which spawns a CLI per call (slow, 2-research.md and `claude-plan/client.ts`).
- Spike (first step of TAB-2, before any client work): measure the ChatGPT-login client's round trip for a ~700-token prompt and a 48-token answer, 20 requests, against the 1.5 s auto-pause rule of 4.3, and whether it records cost for such a call. Pass (p50 at or under 1.5 s): its `canComplete` is `fast`, it is offered in the hint, and it is a valid pick. Fail: `slow`, listed with the reason, not offered in the hint. The measurement needs a real login, so it is a manual step on the owner's machine (a short script the TAB-2 agent writes and the owner runs; never in CI, no credential read by an agent). Until it is measured the client reports `slow`. The result goes in the TAB-2 report. A manual trigger still works on a `slow` model that the owner picks explicitly (see owner decision 12.5 for the Claude plan).

## 9. Test plan

Every test runs on fakes. No test names a provider or a model (ids like `fake-fim` and `fake-chat`). Real model checks are manual QA lines only (9.6).

### 9.1 Fakes
- `FakeCompletionEndpoint` (`packages/desktop/e2e/helpers/fakeComplete.ts`, a copy under `S/plugins/inline-complete/test/` for server tests): a local HTTP server on an ephemeral port (never 4000), started by the test. It serves the four shapes (generate with suffix, infill, completions with suffix, chat completions), returns deterministic output from a lookup of (prefix tail) to text, counts calls, records every body (so tests can assert "no tools", "max tokens set", "stop set", "no secret text"), can delay by an injected timer, and has failure modes: 500, hang, malformed JSON, "does not support suffix" 400, fenced output, echoed suffix, empty, a refusal phrase, text longer than the limit.
- A fake `Clock` injected into the engine (`now`, `setTimeout`, `clearTimeout`, `requestAnimationFrame`) and the plugin. In Playwright, `page.clock` drives the renderer; the e2e specs set the debounce through the same table.
- Fake model list for the select: a registry fixture with fast, slow and unsupported fake models.

### 9.2 Unit tests (node:test, beside the code)
Desktop engine (`plugins/inline-complete/engine.test.ts`):
- debounce: no request before 120/200/250 ms, one request after, a keystroke resets the timer;
- cancel: a keystroke aborts the in-flight request in the same tick (fake signal); a stale response is discarded;
- reuse: matching typed characters trim the ghost with no request; a non-matching character clears it; Enter keeps a leading-newline ghost;
- cache: hit shows with no debounce; key changes on model, mode and context; negative cache 30 s; dropped on model switch;
- guards: IME composition, picker open, selection, caret not at line end, leading whitespace, empty and short composer drafts, slash-command line, secret field, secret-looking text, a surface switch off, a cap pause, a slow model;
- accept: all, one word (Latin, punctuation runs, CJK through the segmenter fallback), `maxLength` truncation, one undo step;
- latency budget on the fake clock: every row of the 4.3 table that the engine owns (trim in the same frame, abort in the same tick, cache hit within one frame, hard timeout at 3 s with a silent drop).
- `ghostKeyDecision(state, key)`: the pure Tab-conflict table (9.4) for every surface.

Server plugin (`S/plugins/inline-complete/*.test.ts`):
- route: owner only (non-owner 401/403), body validation (sizes, mode), 204 for empty and filtered, 429 for cap, budget and slow;
- filters: a secret path, an excluded glob, a secret-like token near the caret and a vault secret each produce no provider call (the fake's counter stays 0);
- strategies: a fake that supports suffix is used natively; a fake that answers 400 falls back to chat and the result is remembered; the chat prompt carries the tagged blocks, `max_tokens` and stop;
- post-processing table: fences stripped, quotes stripped, suffix echo removed, prefix repeat removed, refusal dropped, whitespace-only dropped, cut at a blank line, cut at `maxLines`, a trailing partial line removed, control characters and ANSI removed;
- cancel: a second request with the same `streamId` aborts the first within 50 ms on the fake clock; a client disconnect aborts; two identical in-flight requests make one provider call;
- latency on fakes: server overhead around a zero-delay fake is under 20 ms in a loop of 100 requests (median), and the 2.5 s timeout fires on a hanging fake with the fake clock;
- spend: the daily cap and the count failsafe pause with `paused: 'cap'`; a budget refusal is silent (no error event, no budget alert); the cap resets at local midnight (fake clock);
- no tools, no thread: the body reaching the fake has no `tools`; the database has no new thread, session or message after a request;
- model list: `GET /api/complete/models` marks plan, CLI and attended-only clients as unsupported with a reason; Auto picks the local fake and never a hosted one (hosted is selectable only by id).

Hooks (core): `fieldExtensions` hosts call `applies` and pass `FieldInfo`; `request` aborts with a signal and does not retry a 401 after an abort; `SILENT_BUDGET_SOURCES` contains the existing five and accepts additions; the client `complete()` capability rejects a model that cannot (`no`) and passes `maxTokens` and `stop` through to a fake client.

Terminal (TAB-8): the line tracker resets on every escape sequence, arrow, Tab, Ctrl-C, paste; history never records a leading-space line or a secret-flagged line; matching is prefix, most recent first; the accept path writes the missing characters and never a newline.

### 9.3 Latency tests on fakes
As listed in 9.2: the engine rows of 4.3 on the fake clock, and the server overhead and timeout rows with the fake provider. They are hard-failing tests with the table's numbers as constants in one file, so a change to a target is a visible diff.

### 9.4 Tab-conflict tests, every surface
Pure decision table plus one e2e per surface. Rows (Tab unless noted); expected result in brackets.

| Surface | Situation | Expected |
|---|---|---|
| Bot composer, plain | ghost shown, no picker | Tab accepts, nothing else runs, focus stays |
| | picker open (ghost hidden) | Tab picks the row |
| | no ghost, non-empty draft | native focus traversal, field loses focus |
| | empty box, an approval card pending | Tab goes to the card (ghost never shows in an empty box) |
| | IME composing | Tab untouched, no ghost |
| | ghost shown, then Esc | Esc dismisses; a running turn is not interrupted; second Esc interrupts |
| | Shift+Tab, ghost shown or not | never handled by the ghost |
| | ghost shown, selection made | ghost gone, Tab as before |
| Bot composer, rich | ghost shown in a list item | Tab accepts |
| | no ghost, in a list item | Tab nests the item (`tabKey`) |
| | no ghost, in a fenced block | Tab indents two spaces |
| Coding composer, new-session box | picker open (`@ # $ : /`) | Tab picks the row |
| | ghost shown, no picker | Tab accepts |
| | Esc with ghost and `hush` state | ghost dismissed first, pickers stay closed, then edit-cancel, then interrupt |
| Markdown editor | ghost shown | Tab accepts; Esc dismisses and does not exit the editor |
| | no ghost, in a list | Tab and Shift-Tab indent and outdent |
| | no ghost | Esc exits the editor as today |
| Code editor | ghost shown | Tab accepts, no two spaces inserted |
| | no ghost | Tab inserts two spaces |
| Terminal (TAB-8) | ghost visible | Tab goes to the pty unchanged, → accepts only at the end of a known line, app chords still pass |
| Settings search, email recipients, picker rows (not hosts) | any | unchanged (no extension attached; a test asserts no `fields` host call in them) |

### 9.5 E2E, one spec per release-1 surface (`packages/desktop/e2e/pr/`, each with its own `PORT`, `BOATHOUSE_DATA_ROOT` and `--user-data-dir`, scoped to the visible chat pane, run through `heavy.sh`)
All use `FakeCompletionEndpoint` configured as the owner's "Other server" local endpoint and picked as the completion model. All set `BOATHOUSE_NO_FOCUS=1` as the repo's e2e rules do.
- `tab-1-markdown-editor.spec.ts` (TAB-4): ghost appears after the debounce on `page.clock`; Tab accepts; ⌘→ accepts one word; Esc dismisses and the editor stays open; typing matching characters trims without a request (the fake's counter); a list item behaves as in 9.4; the caret line does not move when the ghost appears.
- `tab-2-bot-composer.spec.ts` (TAB-5): plain and rich variants; the whole 9.4 Bot rows; Cmd+Z after accept; no layout shift (box height unchanged when a ghost shows); the draft survives switching Bots; the privacy path (typing a key-shaped string sends no request).
- `tab-3-coding-composer.spec.ts` (TAB-5): the coding composer and the new-session box; every picker row of 9.4; Esc order.
- `tab-4-code-editor.spec.ts` (TAB-5): the code-file editor ghost in the underlay, Tab versus two spaces, wrap and scroll alignment.
- `tab-5-settings.spec.ts` (TAB-6): the section, the model combobox with disabled rows, the disclosure line per model kind, a cap pause showing the toast once, switches turning a surface off.
- Release 1.5 and 2 add `tab-6-next-prompt.spec.ts` (TAB-7) and `tab-7-terminal-history.spec.ts` (TAB-8).

### 9.6 Manual QA lines only (real models, owner's machine, never in CI)
1. With one real local model and one real hosted model, type in a composer, a markdown note and a code file; note the felt latency and compare with 4.3.
2. A real model that ignores the "no commentary" instruction: confirm the post-processor hides it.
3. macOS Sonoma or later with inline predictive text on: confirm no second ghost in a composer and in the editors.
4. VoiceOver: the suggestion is read once, Tab accepts, Esc releases Tab, no trap.
5. Liquid Glass on and off, light and dark, Increase Contrast: ghost visible and aligned.
6. A shell with zsh autosuggestions on: no double ghost in the terminal (TAB-8).
7. Spend: the ledger rows for source `inline-complete` add up to what the Settings page shows.

## 10. Packages

Common rules for every package: repo rules in app/CLAUDE.md and DECISIONS.md hold; new worktrees go under P/wt.noindex/; branches `feat/tab-<n>-<slug>` into `build`; never push to main, never merge; shortcuts only in `appChords.ts`; controls from `ui.tsx` and `docs/ui/REFERENCE.md`; strings through `t()` (each package adds its own `en.json` keys and runs `pnpm i18n:check`); typecheck of every package touched must add no new errors against origin/build (known baseline errors exist); per-package `pnpm test:scoped`, with `pnpm i18n:check` where strings change; run heavy jobs through `sh /Users/natejly/Desktop/personal-agent/audit-1219/tools/heavy.sh <command>`; no test names a provider or a model; any test corpus lives in a file written with the Write tool. Order of work: TAB-1 first; TAB-2 once MA-2 and QF-I have merged (generic hooks, own commits), then the rest as the dependsOn lines and section 11 say.

### TAB-1: field-extension hook and abortable request (desktop, generic)
- Findings to confirm:
  1. `ComposerField.tsx` (both composers go through it) and `RichField.tsx` can take extensions without a feature name: only `FieldProps` and one call change.
  2. `NewTabCoding.tsx:500` and `CodeSurface.tsx` `CodeEditor` can host a textarea controller; CodeEditor's underlay can be reached from a controller (needed by TAB-5).
  3. `lib/net.ts:70 request` wraps its own timeout signal (net.ts:73): an optional external `AbortSignal` can be combined with it, and a 401 token refresh is not retried after an abort.
  4. `DesktopPlugin` in `lib/pluginHost.ts:27` can take a `fields` contribution without touching the snapshot shape for other contributions.
  5. `FileEditor.tsx` accepts extra CodeMirror extensions through a compartment or its extension list (lines 143-160).
- Required change: add `lib/fieldExtensions.ts` (contract and `useFieldExtensions`; async loaders only, 5.2), a `fields` contribution on `DesktopPlugin`, calls in the hosts, `pickerOpen`, `dictating` and `agentId` props from the two composers into `FieldProps`, the `ComposerField` wrapper when an overlay is contributed (3.3), optional `signal` and `quiet` options on `request` in `lib/net.ts`, and `FIELD_CHORDS` in the new `D/shared/fieldChords.ts` (accept `Tab`, word `Mod+ArrowRight`, dismiss `Escape`, trigger `Alt` + `e.code` `Backslash`) with a test that none of them is in `APP_CHORDS`, so they never leave a web page, and that `Mod+ArrowRight` stays in `WEB_CHORDS` and `RESERVED_COCOA` unchanged. A second commit adds the generic `SettingsContribution` place for a plugin section on the Chat page if the confirm-first check shows it is missing. The hook does nothing when no plugin contributes `fields`.
- Tests: unit tests for the hook (no `fields` contribution: hosts render exactly as before, snapshot of the rendered props; a contribution is called with the right `FieldInfo` per host); `request` abort and `quiet` tests (a 401 after a failed refresh calls no `onAuthExpired` when quiet); the `FIELD_CHORDS` test; `appChords.test.ts` and `webChords.test.ts` run unchanged and green; a test that the desktop plugin index with a `fields` contribution imports no CodeMirror at load (the loader is a dynamic `import()`); a `ComposerField` test (bare textarea with no contribution, wrapper with one) and a CSS check that `glass.css:107` and `CodeSessionTab.tsx` selectors still match; typecheck.
- Blocks in review: a feature name ("inline-complete", "ghost", "completion") in a core file; a host that changes behaviour with no plugin; a second shortcut list; `api.ts` edited (use `net.ts`); a one-off popover or raw button; the hook running for password fields.
- Depends on: none.
- Files touched: `R/lib/fieldExtensions.ts` (new), `R/lib/pluginHost.ts`, `R/lib/net.ts`, `R/components/composer/ComposerField.tsx`, `R/components/composer/RichField.tsx`, `R/plugins/docs/FileEditor.tsx`, `R/plugins/docs/CodeSurface.tsx`, `R/components/NewTabCoding.tsx`, `R/components/Composer.tsx` and `R/plugins/claude-code/tab/Composer.tsx` (the three props only), `R/glass.css` (selector), `D/shared/fieldChords.ts` (new) plus their tests.
- Worktree tab-1, branch feat/tab-1-field-hooks, spec qa/fix-TAB-1.md.

### TAB-2: one-shot completion capability on the model clients, silent budget sources (server, generic)
- Findings to confirm:
  1. `TurnRequest` has no `max_tokens` or stop field and the Anthropic stream hard-codes 64000 (`claude.ts:203`); every client can honour a small `maxTokens` and `stop`, or the stream can be cut by abort (the only free-text route today is `stream` with `tools: []`, `claude-code/autotitle.ts` is the example).
  2. Where `S/providers/router.ts:16` `createRouter` can expose an optional `complete(req)` per client, and what each client offers: `fireworks.ts` (chat/completions), `openai.ts` (Responses API), `plugins/local/runtime.ts` (`chatAt` only uses /chat/completions today, so Ollama `suffix`, llama.cpp infill and `/v1/completions` are new calls, written in the sibling `plugins/local/complete.ts` on top of MA-2's `resolveBase`), `claude-plan/client.ts` and `cliclient.ts` (must answer `no` or `slow`).
  3. `before()` at `claude.ts:361-366` is the only budget gate with a silent list; `featureOf('inline-complete')` falls into 'background' (PR `index.ts:647`), which is acceptable for release 1 (no new `BUDGET_FEATURE`); completions therefore share the background cap, the per-Bot and total caps, and can push the global hard stop (5.3).
  4. Whether the Claude plan and ChatGPT-login clients record cost for a tiny call (UNVERIFIED), and what the Cursor and Grok clients do with a new source name.
- Required change: add a generic `CompletionRequest { model, prompt, suffix?, system?, maxTokens, stop?, signal, source, agentId? }` and an optional `complete?(req)` and `canComplete?(model): 'fast' | 'slow' | 'no'` on the client interface, implemented per client; wire it through `withGuards` so halt, budget and the ledger apply; export `SILENT_BUDGET_SOURCES` (a `Set` with the existing five) and make `before()` read it; expose `ctx.claude.complete` and `ctx.claude.canComplete` to plugins. Path probing and `suffix` support are client-level details (probe only, no new config field); the strategy choice (section 5.5) is the plugin's. Separate commits for the set and for the capability.
- Tests: fake client with and without `complete`; `maxTokens` and `stop` reach the wire body for each wire (fake HTTP, no real provider); a refused budget for a silent source throws the silent error and writes no alert; halt applies; existing silent sources unchanged; `canComplete` returns `no` for the plan and attended-only clients.
- Blocks in review: a provider name in the plugin-facing API; a feature name in `claude.ts`; changing `TurnRequest` semantics for existing callers; a new `max_tokens` default that changes other calls; edits to `caps.ts` (MA-3, MA-5 own it).
- Depends on: MA-2 (`feat/ma-2-other-server`, which changes `S/plugins/local/runtime.ts` and adds `resolveBase`; TAB-2 starts after it merges or rebases on it). Order: after fix/qa-qf-i merges (it edits `claude.ts` and `usage.ts`).
- The first step is the ChatGPT-login latency spike of section 8 (a manual measurement on the owner's machine; code can proceed with the client reporting `slow` until it is measured).
- Files touched: `S/claude.ts` (the `ClaudeClient` interface at line 80 and `withGuards`), `S/ctx.ts` (the ctx type is `ClaudeClient`, wired here; `S/plugins/types.ts` is not touched), `S/providers/router.ts`, `S/providers/fireworks.ts`, `S/providers/openai.ts`, a new `S/plugins/local/complete.ts` (Ollama `suffix`, llama.cpp `/infill` and `/v1/completions`; imports `resolveBase` from `runtime.ts`, which TAB-2 does not edit), `S/plugins/claude-plan/client.ts`, `S/providers/cliclient.ts`, their tests.
- Worktree tab-2, branch feat/tab-2-server-hooks, spec qa/fix-TAB-2.md.

### TAB-3: the `inline-complete` server plugin
- Findings to confirm:
  1. The plugin shape and route owner check: `S/plugins/types.ts` `PluginManifest`, `denyNonOwner` (`S/auth.ts:137`), the `steerack` and `bookmarks` examples.
  2. How a plugin reads the usage ledger by source and today's total for the cap (`ctx.usage` in `S/usage.ts`; `usageSources` is the outside quota-sources setting and is not it), and whether `ctx.vault?.scrubAll` is available to a plugin route.
  3. llama.cpp `/infill` and `/v1/completions` `suffix` parameters and which Ollama models accept `suffix` (UNVERIFIED in research): read the pinned README or probe the fake; the plugin must work with the chat fallback if either differs.
  4. `@boathouse/protocol/redact` exports and the `secretpaths.ts` functions are importable from a plugin.
  5. A plugin can add to `SILENT_BUDGET_SOURCES` at load.
- Required change: the plugin in 5.1 and 5.3: route, models list, strategies, prompt and post-processing, filters, spend cap, in-memory stats, settings schema for the scalar settings (cap, globs, switches the server must know). No schema change and no core edit except the one-line registration and, only if `ctx.usage` has no by-source sum, one read-only method on `Usage` in its own commit. The manifest is `alwaysOn` and `hidden` (5.3).
- Tests: the whole server list in 9.2 and the server latency rows; the fake endpoint helper; the manifest enumeration tests (`plugins/registry`, `installed-default.test.ts`, `contract.test.ts`) and the upgrade tests of 5.3; the secret-path copy equals the claude-code list; the circuit-breaker is client-side and tested in TAB-4.
- Blocks in review: any tool, thread, session or transcript write; text logged; a provider or model name in code or tests; a request path that can skip the filters; the plugin reaching a cloud model when the owner only picked Auto; a route that is not owner-only; hard-coded FIM tokens.
- Depends on: TAB-2.
- Files touched: `S/plugins/inline-complete/*` (new), `S/plugins/builtin.ts` or `manifest.ts` (registration, one line), `S/plugins/inline-complete/test/*`.
- Worktree tab-3, branch feat/tab-3-complete-server, spec qa/fix-TAB-3.md.

### TAB-4: client engine, CodeMirror extension, markdown editor and rich composer host
- Findings to confirm:
  1. `FileEditor.tsx` Escape handling (line ~150) and `mdKeys` Tab can be placed under a `Prec.highest` ghost keymap that returns false when no ghost shows.
  2. CodeMirror's `view.composing` is enough to avoid dispatching during an IME composition; `completionStatus` is not imported anywhere today (no `autocompletion`), so the check is a guard for future use.
  3. Inline widget and block widget behaviour of a 3-line ghost in a wrapped line (the "caret line does not move" rule).
  4. The contrast of `--label-2` and `--text-3` on every theme, light, dark, midnight, Liquid Glass on and off.
  5. `writingsuggestions` and `autocorrect` content attributes work on the CodeMirror content element in the Electron version in use.
  6. `page.clock` drives the renderer under Electron: it is not used in any e2e spec in the repo today (checked), so prove it with a tiny spec first; if it does not work, the e2e specs set the debounce to 0 through the same table and the engine tests keep the fake clock.
- Strings: this package adds its own user-visible strings (the live-region text) to `i18n/en.json` with `t()` and runs `pnpm i18n:check`, per the rule in the common list below.
- Required change: `plugins/inline-complete/` engine (`Clock` injected, with the failure breaker of 4.1), client (`quiet`), CodeMirror extension (loaded lazily, 5.2) (StateField `{pos, text}`, widget, accept, word accept, dismiss, trigger, update listener that clears on any selection or document change not caused by accept, `Prec.highest` keymap), the `fields` contribution for `markdown` and the rich composer, the `ghostKeyDecision` table, the live region. Shared fake endpoint helper for e2e.
- Tests: engine and `ghostKeyDecision` unit tests (9.2), engine latency rows (9.3), `tab-1-markdown-editor.spec.ts`.
- Blocks in review: Esc exiting the editor with a ghost showing; Tab indent lost when no ghost shows; the editor text changing without an accepted ghost; requests during composition; colour by opacity; layout shift on the caret line; a hard-coded timer instead of the injected clock.
- Depends on: TAB-1, TAB-3 (the route contract; it can be built against the fake before TAB-3 merges).
- Files touched: `R/plugins/inline-complete/*` (new), `R/plugins/docs/cm.ts` (only if the keymap order needs it), `R/styles.css` (ghost token classes, or a plugin CSS file), `packages/desktop/e2e/helpers/fakeComplete.ts`, `packages/desktop/e2e/pr/tab-1-markdown-editor.spec.ts`.
- Worktree tab-4, branch feat/tab-4-engine-editors, spec qa/fix-TAB-4.md.

### TAB-5: textarea ghost for the composers and the code editor
- Findings to confirm:
  1. The mirror technique matches the composer textarea's metrics, auto-grow, `maxLength`, scroll and Liquid Glass background in every theme; otherwise use the footer fallback (5.4).
  2. `execCommand('insertText')` gives one undo step in this Electron version, and does not fire `textReplace`'s `input` listener into a fight.
  3. `Composer.tsx` `onKeyDown` (lines 699-727) and `tab/Composer.tsx` (~370-376) leave exactly one place for the ghost branch (after the picker branch); `NewTabCoding.tsx:509`.
  4. `CodeSurface.tsx` underlay can render a span at the caret offset and grow for extra lines without a shift (3.2).
  5. macOS native predictive text does not double the ghost with `writingsuggestions=false` (manual, Sonoma or later).
  6. Dictation and `useDictateInsert` expose an "inserting" flag.
- Strings: this package adds its own (hints, live-region text) to `i18n/en.json` and runs `pnpm i18n:check`.
- Required change: the textarea controller and overlay (with the textarea-with-text-below rule of 3.0), the `fields` contribution for `composer`, `coding-composer`, `new-coding` and `code`, key order per 3.3 and 3.4, a11y live region, `maxLength` handling, `writingsuggestions=false`, and the composer's context (owner's last two messages only).
- Tests: the Bot, coding and code-editor rows of 9.4 as unit tests on the decision table and as the three e2e specs; undo; no layout shift; privacy path in the composer; an e2e row with the caret at the end of a line that has text below (ghost is one clipped line, the lines below do not move or get overlapped, a next-line ghost does not show), in the composer and the code editor.
- Blocks in review: Tab no longer picking a picker row; Esc interrupting a turn while a ghost shows; the approval-card Tab broken; Shift+Tab touched; the draft changed by a ghost; a layout shift; `title` attributes or raw buttons; the ghost shown in an empty box.
- Depends on: TAB-1, TAB-4.
- Files touched: `R/plugins/inline-complete/textarea.tsx` (new) and `index.ts`, `R/components/Composer.tsx` and `R/plugins/claude-code/tab/Composer.tsx` only if the confirm-first step shows the hook cannot reach the key chain (one added line each, generic), `R/plugins/docs/CodeSurface.tsx`, `packages/desktop/e2e/pr/tab-2-bot-composer.spec.ts`, `tab-3-coding-composer.spec.ts`, `tab-4-code-editor.spec.ts`.
- Worktree tab-5, branch feat/tab-5-composers, spec qa/fix-TAB-5.md.

### TAB-6: settings section, model select, disclosure, hints, status
- Findings to confirm:
  1. A `SettingsContribution` with `place: 'chat'` renders through `Placed place="chat"` once `ChatSettings` hosts it (`pluginHost.ts:10-17`, `R/plugins/SchemaSettings.tsx`, `PluginSurfaces.tsx:32-53`). Known now (f1961cda9): `ChatSettings` hosts no place and every row needs a registry entry, so TAB-6 adds both (decision 6). Confirm the id naming the one-home test expects, and re-read `Settings.tsx` after NM-A2 and NM-D1 merge.
  2. `Combobox` can show per-option badges and disabled rows with a reason.
  3. `pnpm i18n:check` rules for missing locale keys (`docs/i18n.md`): does a package need all 10 locales, or only `en.json` with a later fill?
  4. The managed-settings lock applies to plugin settings.
- Required change: the section in section 6, the disclosure line, the hint, the cap toast and banner, the rolling p50 and p95 readout, the Dev mode "Test this model" button, the cap and exclusion fields wired to the server plugin settings.
- Tests: `tab-5-settings.spec.ts`; unit tests for the disclosure text per model kind and the hint rules (once per day, never in a coding composer of a general Bot); i18n check.
- Blocks in review: free-text model entry; "Advanced mode" wording (it is "Dev mode"); a hex colour; a layout invented outside `SettingRow`; a claim that exclusion is a security boundary; missing strings.
- Depends on: TAB-3, TAB-4, and the merge of the Settings owners (NM-A2, NM-D1, QF-E2, QF-M, GP-5, GP-6, INT-5, MA-1, MA-2), because it edits `Settings.tsx` and the registry.
- Core edits (own commit): one `Placed place="chat"` line in `ChatSettings` and one registry entry per setting row. Tests added for this: the one-home settings-registry test (every row has exactly one home), the search and deep-link test for the new ids, and a `Settings` render test that the section is hidden while no plugin contributes.
- Files touched: `R/pages/Settings.tsx` (one line), `PR/settings-registry.ts` and its snapshot `packages/desktop/e2e/pr/settings-registry.snapshot.json`, `R/plugins/inline-complete/settings.tsx` (new), `R/plugins/inline-complete/index.ts`, `i18n/en.json` and the locale catalogs as the confirm-first step decides, `R/plugins/inline-complete/settings.test.tsx`, `packages/desktop/e2e/pr/tab-5-settings.spec.ts`.
- Worktree tab-6, branch feat/tab-6-settings, spec qa/fix-TAB-6.md.

### TAB-7: suggested next prompt (T3 parity)
- Findings to confirm: T3's behaviour in `docs/user/composer.md` and `usePromptSuggestion.ts` (`refs/` is read-only data, nothing is run); the "turn finished" signal and the taint state available to a plugin; that an empty-box Tab with an approval card pending still reaches the card; the cost of one request per finished turn.
- Disclosure: this mode sends the last Bot reply to the completion provider, so the Settings disclosure line (section 6) gains its extra sentence in this package, and the switch's own row says so; a unit test pins the line per model kind with the switch on and off.
- Required change: `mode: 'next-prompt'` on the route (prompt asks for the owner's next message in under 20 words, no tools), a desktop trigger on turn end for an empty composer, accept with Tab or →, Esc or any typing dismisses, a switch in the settings section (default on once a model is usable), no suggestion for tainted turns, pending approvals or when the previous turn failed.
- Tests: the empty-box rows of 9.4 (Tab with a pending approval goes to the card); taint and approval skips; `tab-6-next-prompt.spec.ts`.
- Blocks in review: sending a tainted reply; the ghost in a non-empty box; the card jump broken; a request per keystroke.
- Depends on: TAB-5, TAB-6.
- Files touched: `S/plugins/inline-complete/*`, `R/plugins/inline-complete/*`, the e2e spec.
- Worktree tab-7, branch feat/tab-7-next-prompt, spec qa/fix-TAB-7.md.

### TAB-8: terminal history suggestions (release 2)
- Findings to confirm:
  1. `TermView.tsx` `t.onData` (line ~205) and `attachCustomKeyEventHandler` allow intercepting → only when a ghost is visible, with Tab always passing through, and app chords still pass (`termPassesToApp`, line ~163).
  2. A DOM overlay at the cursor cell aligns in the WebGL renderer; whether `registerDecoration` can draw inline text (UNVERIFIED).
  3. Reading the cell after the cursor to detect a shell's own autosuggestion (UNVERIFIED).
  4. Where per-machine history can live (a Tabs data file, not the shell's history file) and that it is covered by backup and never printed.
- Required change: the terminal host kind in the field contract (TAB-1's `terminal` kind), the line tracker, the history store, the overlay, → accept, the settings row (Off or History only, default History only).
- Tests: terminal unit tests (9.2) and the terminal Tab-conflict row; `tab-7-terminal-history.spec.ts`.
- Blocks in review: Tab intercepted; a newline sent on accept; history lines with secrets or a leading space stored; any model call; app chords swallowed.
- Depends on: TAB-1, TAB-6.
- Files touched: `R/plugins/coding/TermView.tsx` (one generic host call), `R/plugins/inline-complete/terminal.ts` (new), settings row, e2e spec.
- Worktree tab-8, branch feat/tab-8-term-history, spec qa/fix-TAB-8.md.

### TAB-9: terminal model suggestions (option, release 3)
- Findings to confirm: shell integration marks (OSC 133) can be installed for the owner's login shell without editing their rc files by hand (needs an owner-visible, reversible setup; if not possible, stop and report); what the line tracker knows with marks.
- Required change: opt-in mode "Model suggestions" in the terminal row (off by default), request with the current line, the working directory name and the last 5 commands only, never output, the same privacy filters, → accept, newline stripped.
- Tests: a fake shell integration stream; no output text in the request body; filters.
- Blocks in review: sending terminal output; on by default; Tab used; a command run by accept.
- Depends on: TAB-8, TAB-3.
- Files touched: `R/plugins/inline-complete/terminal.ts`, `S/plugins/inline-complete/*`, e2e.
- Worktree tab-9, branch feat/tab-9-term-model, spec qa/fix-TAB-9.md.

### TAB-10: docs, strings, manual QA list
- Findings to confirm: which user docs list composer keys (`docs/user/`, the keyboard shortcuts page, the Keybindings settings page); where `docs/testing.md` lists fakes; the UI reference needs no regeneration (no `ui.tsx` or token change) or does.
- Required change: shortcut docs (Tab, ⌘→, Esc, Alt+\), a user doc for Inline completion, locale catalog fill if TAB-6 deferred it, the manual QA lines of 9.6 in `docs/testing.md`, `ARCHITECTURE.md` entry for the plugin.
- Tests: `pnpm i18n:check`, docs link check if the repo has one.
- Blocks in review: a claim the product does not meet (for example "never sends").
- Depends on: TAB-5, TAB-6, TAB-8.
- Files touched: docs, `i18n/en.json`, `D/shared/locales/*.json`.
- Worktree tab-10, branch feat/tab-10-docs, spec qa/fix-TAB-10.md.

## 11. Overlap with the packages in flight, and an order that avoids conflicts

From 1-today.md section 6. No package in flight touches `Composer.tsx`, `ComposerField.tsx`, `RichField.tsx`, `tab/Composer.tsx` or `NewTabCoding.tsx`.
- `S/claude.ts`, `S/usage.ts`, `R/api.ts`: fix/qa-qf-i. TAB-2 edits `claude.ts`; start it after QF-I merges. TAB-1 avoids `R/api.ts` on purpose (it edits `lib/net.ts`, and the plugin's client calls `request` directly), so it does not wait for QF-I or MA-2.
- `R/pages/Settings.tsx`, `PR/index.ts`, `settings-registry.ts`, `S/settings.ts`: NM-A2, NM-D1, QF-E2, QF-M, GP-5, GP-6, INT-5, MA-1, MA-2. TAB-6 edits `Settings.tsx` (one `Placed place="chat"` line) and `PR/settings-registry.ts` plus its e2e snapshot (rows for each setting), checked as required at f1961cda9; so TAB-6 runs after all of those owners merge. No other package edits them. (The registry is `PR/settings-registry.ts`, not `PR/index.ts`; `S/settings.ts` and `PR/index.ts` stay untouched.)
- `S/plugins/types.ts`, `registry.ts`: QF-E2 and BC-1. TAB-2 no longer edits `types.ts` (the ctx type is `ClaudeClient` in `S/claude.ts`, wired in `S/ctx.ts`); TAB-3 adds one registration line in the plugin list and should rebase on QF-E2 and BC-1.
- `S/plugins/local/runtime.ts`: MA-2 (`origin/feat/ma-2-other-server`: Bearer on probes, `resolveBase`, base used as typed, /v1 fallback, +42/-15 at check time). TAB-2 depends on MA-2 and writes its completion calls in a new sibling `S/plugins/local/complete.ts` that imports `resolveBase`; it adds no field to the Other server config.
- `S/providers/caps.ts`: MA-3 and MA-5. This design does not touch `caps.ts` (`fimcache.ts` is the plugin's own).
- `D/shared/keybindings.ts` and the appChords tests: fix/kb-1-cmd-b-menu. TAB-1 no longer edits `appChords.ts`: `FIELD_CHORDS` goes in a new `D/shared/fieldChords.ts`, and it only reads `appChords` in tests, so it does not wait for kb-1 (it still runs `appChords.test.ts` and `webChords.test.ts` and rebases if kb-1 has merged). No `EXTRA_CHORDS` entry is added in release 1 (the accept key is a select, not a rebinding).
- `R/lib/textReplace.ts` (NM-018, already on build): TAB-5 must keep its input listener working and tests the order.
- Locale files and `i18n/en.json`: every package with strings. Each package that adds user-visible text (TAB-4 and TAB-5 live-region text and hints, TAB-6 the settings, TAB-7 the next-prompt text, TAB-8 the terminal row) adds its own keys to `i18n/en.json` and runs `pnpm i18n:check`, because the check fails a `t()` string missing from the catalogs; TAB-10 fills any locale catalogs deferred.
- `R/plugins/docs/CodeSurface.tsx` and `FileEditor.tsx`: not named in 1-today.md as touched by an in-flight package; UNVERIFIED for GP-3, lg-tabs and BC-2 beyond the file diff. Check with `git diff --name-only origin/build...origin/<branch>` before starting TAB-1.
- Order: TAB-1 now; TAB-2 after QF-I and MA-2 (QF-E2 and BC-1 no longer matter to it); then TAB-3 (rebasing on QF-E2 and BC-1); then TAB-4; then TAB-5; TAB-6 after TAB-3, TAB-4 and every Settings owner above has merged (it can run in parallel with TAB-5 if they have); then TAB-7 and TAB-8 in parallel; then TAB-9 and TAB-10.

## 12. Owner decisions (few; each with a recommendation)

1. May the default completion model ever be a cloud model, without the owner picking it? Recommendation: no. Auto resolves to a local model or nothing; a cloud model is one explicit click with the provider named. This keeps "on by default" from meaning "your drafts go to a company".
2. Should the Claude plan and the CLI-based clients be allowed as completion models? Recommendation: no for now. They are listed but disabled with a reason, because a CLI is spawned per call and cannot meet the latency table. Daily limit default US$1.00 (0 turns it off); change it if you want a different figure.
3. Where do terminal suggestions come from in release 2? Recommendation: only commands run in Tabs's own terminal tabs, never the shell's history file, which can hold secrets typed on the command line. Reading the shell's history file can be an opt-in later.
4. iOS: SwiftUI `TextField` has no inline ghost API (1-today.md 1.6), so iOS is out of this plan. Recommendation: leave it out; revisit after the Mac version proves itself.
5. Day one for an owner on the Claude plan only. Today they get no ghost text until they pick a model (decisions 12.1 and 12.2 keep the plan client out). Options: (a) accept that, with the one-click hint (recommended); (b) allow the plan client as an explicit pick, labelled "Slow", with automatic requests paused by the 1.5 s rule and only the manual trigger (Alt+\) working; (c) pick the ChatGPT-login small model in the hint, if the TAB-2 spike passes. Recommendation: (a) plus (c) if the spike passes; (b) only if the owner asks, since it spawns a CLI process per request.
Day one by setup: local runtime running: ghost text at once. Claude plan only: the hint, nothing else. ChatGPT login: one click if the spike passes. Other server: after MA-2.

## Changes after check (2026-12-20)

Checked against the code at wt.noindex/int-base-1220 (f1961cda9) and `origin/feat/ma-2-other-server`. Every critical or major item was verified before acting. All five majors are accepted.

### Major
1. Settings section. Accepted, verified. `Settings.tsx:149` is the only `Placed` use (`place="browser"`); `ChatSettings` (`Settings.tsx:308`) hosts none; `settingRow.tsx:43` says a row with no registry entry never shows; the registry is `packages/protocol/src/settings-registry.ts` with a one-home test (`settings-registry.test.ts`) and an e2e snapshot. Changed: decision 6 now says TAB-6 edits `Settings.tsx` (one `Placed place="chat"` line) and the registry; TAB-6 depends on the Settings owners merging and lists the one-home test, search test and snapshot; section 11 and TAB-6 "confirm" item 1 rewritten; "no core edit" claims removed.
2. Default experience is "off". Accepted, verified in code reading (plan, Cursor and Grok clients disabled in 5.5, Auto local-only in section 8). Changed: new decision 2.7 and a day-one paragraph in sections 1, 6 and 12 (table by setup); section 8 adds a TAB-2 spike measuring the ChatGPT-login small-model latency against the 1.5 s rule (manual, on the owner's machine, client reports `slow` until measured) and a one-click "Use <model>" hint for the fastest `fast` model, still an explicit click so owner decision 12.1 holds; new owner decision 12.5 puts the "Slow" plan-model fallback to the owner (recommended against by default). I did not make a slow plan model the default, because that spawns a CLI per request and breaks the latency table.
3. Textarea overlay with text after the caret. Accepted, verified: `ComposerField.tsx:30` returns a bare `<textarea>` and `glass.css` and `CodeSessionTab.tsx` select `.composer textarea`. Changed: 3.0 guard (textareas show only the first line of the result, clipped to the caret's visual line, never a newline, and a next-line ghost only with the caret at the end of the whole text); 3.3 and TAB-1 now specify the wrapper and the selector updates; TAB-5 adds the e2e row for ghost with text below, in the composer and the code editor.
4. Plugin enablement and upgrade path. Accepted, verified: `bookmarks/index.ts:26-29` is `hidden: true`, `defaultEnabled: false`, `alwaysOn: true`; `steerack` is `defaultEnabled: false`. Changed: 5.3 manifest is now `alwaysOn`, `hidden`, `defaultEnabled: false`, with Settings as the one switch; added an upgrade-path paragraph (existing Bots untouched, absent settings mean defaults, first-run hint once); TAB-3 tests now include the `plugins/registry`, `installed-default.test.ts` and `contract.test.ts` enumerations and fresh versus pre-plugin data folders.
5. MA-2 overlap. Accepted, verified: `origin/feat/ma-2-other-server` changes `S/plugins/local/runtime.ts` (57 lines changed in `runtime.ts`; 8 files, 386 insertions and 39 deletions in all, per `git diff --stat origin/build...origin/feat/ma-2-other-server`) and `index.ts`. Changed: TAB-2 depends on MA-2; the completion calls go in a new sibling `S/plugins/local/complete.ts` importing `resolveBase`; the per-endpoint path config field is dropped (probe only, 5.5); section 11 lists MA-2 for `runtime.ts`.

### Minor (all accepted unless noted)
- `FIELD_CHORDS`: now in a new `D/shared/fieldChords.ts`; `Alt+\` matched by `e.code`; `appChords.test.ts` and `webChords.test.ts` run; `paneSwitchOk` reasoning recorded (5.2, TAB-1). `appChords.ts` is no longer edited, so TAB-1 no longer waits for kb-1.
- Desktop plugin index pure data: the `fields` contribution carries async loaders only (5.2); TAB-1 tests that the index imports no CodeMirror at load.
- Composer files: `Composer.tsx` and `tab/Composer.tsx` added to TAB-1 with `pickerOpen`, `dictating` and `agentId` props; the 3.3 key order corrected (dictate, mode cycle, stash and plan keys run before the picker branch; verified at `Composer.tsx:699-710`).
- Spend: 5.8 reads `ctx.usage` (not `usageSources`); 5.3 now says `withGuards` writes a `usage` upsert and a `usage_calls` row per request (`usage.ts:113`) and that `featureOf` puts completions in `background`, sharing the caps (`protocol/src/index.ts:647`).
- Wrong file in TAB-2: now `S/claude.ts` (`ClaudeClient`, line 80) and `S/ctx.ts`; `S/plugins/types.ts` removed.
- Strings: each package adds its own `en.json` keys and runs `pnpm i18n:check` (common rules, section 11, TAB-4 and TAB-5); the "TAB-6 and TAB-10 only" rule is dropped.
- Failure states: 4.1 adds a circuit breaker (3 failures, then 30 s, 60 s, 5 min back-off) and a `quiet` option on `request()` so a surviving 401 does not call `onAuthExpired` (`net.ts:58,89-108`); TAB-1 adds the option and tests.
- Disclosure wording: by where the Tabs server runs, including the paired-remote case (section 6).
- Plugin id: renamed `inline-complete` everywhere (ids, paths, source string, the TAB-1 review block reworded to "feature name").
- Cross-plugin import: the plugin keeps its own copy of the secret-path lists, and a test asserts it equals the claude-code list (section 7 point 0). I chose a copy in the plugin over a new protocol file so no protocol export is added.
- Outside claims: the "runs past the gap" line no longer cites Ollama as documenting it (5.5); `page.clock` under Electron is a new confirm-first item 6 in TAB-4.
- TAB-7 disclosure: section 6 line gains the last-reply sentence, and TAB-7 owns that text change and test.

### Declined
- None of the critical or major items. One option within item 2, a slow Claude-plan model as the default, is declined (see item 2) and left as owner decision 12.5.

