# Tab completion: where the owner types today, and what next-line completion would build on

Read-only audit. Code read in a detached worktree of origin/build at 68a506a21 (`wt.noindex/tab-audit`). Nothing was run, built or edited.
Paths: R = `packages/desktop/src/renderer/src`, S = `packages/server/src`, D = `packages/desktop/src`, P = repo root.
Working reading of the request ("add the tab auto complete function for like the next line"): inline ghost text as in Copilot or Cursor Tab. Tab accepts, Esc dismisses.
Anything not confirmed is marked UNVERIFIED.

## 1. Every typing surface

### 1.1 Desktop, chat and coding composers

| Surface | Component | Text and caret | Typical size |
|---|---|---|---|
| Bot composer | `R/components/Composer.tsx` (728 lines) renders `ComposerField` (~line 684) | `useState(() => getDraft(agentId))` (line 101); caret in `useState` (line 151) plus `pendingCaret`; drafts persist through `lib/composerDrafts`; dictation inserts through `useDictateInsert` (line 154) | Cap `MAX_PROMPT_CHARS = 120_000` (`R/lib/composerPrefs.ts:25`); large paste turns into an attachment at 32 KiB (`composerPrefs.ts:5`). Typical length is not measured: UNVERIFIED |
| Coding-tab composer | `R/plugins/claude-code/tab/Composer.tsx` (392 lines) | `useState(() => getDraft(draftKey))` (line 101); caret state; `ComposerField` with `maxLength={50_000}` (~357) | Cap 50,000 chars; typical length UNVERIFIED |
| New coding session | `R/components/NewTabCoding.tsx:500` | plain textarea, `maxLength` 50,000 | same |
| Quick entry | `R/components/QuickEntry.tsx:91` | textarea | short, UNVERIFIED |
| Email body and subject | `R/components/composer/BodyEditor.tsx:58` (maxLength 20,000); EmailComposer subject input (maxLength 300); `RecipientField.tsx:~50` chip input | textarea / inputs | up to 20,000 |

`ComposerField` (`R/components/composer/ComposerField.tsx:28`) picks the editor: a plain `<textarea>` (lines 29-37, `data-dictate`) or a lazily loaded `RichField` when `settings.richComposer === true`. That setting defaults to false (Settings.tsx Chat > Composer). So by default both composers are plain textareas. `RichField` (`R/components/composer/RichField.tsx`) is CodeMirror 6 behind the same `FieldHandle` interface (value, selection, focus).

### 1.2 Desktop, CodeMirror and other editors

Only three files import `@codemirror/*`: `RichField.tsx`, `R/plugins/docs/FileEditor.tsx` and `R/plugins/docs/cm.ts` (checked with a repo-wide search).
- `FileEditor.tsx`: Bot files and notes in markdown source view. `new EditorView` at line 161, extensions at 143-160 (`history`, `markdown()`, `mdKeys()`, `defaultKeymap`, `historyKeymap`, Escape exits). No `autocompletion` and no `indentWithTab` anywhere in the renderer.
- `cm.ts`: theme, highlight, `runSel`, `mdKeys` (Tab and Shift-Tab list indent, ~lines 66-67), find decorations.
- Notes preview and in-place view: Tiptap/ProseMirror (`R/plugins/docs/inplace/InPlaceDoc.tsx`, `extensions.ts`, `SlashCommand.ts`, `SlashList.tsx`). Caret is ProseMirror selection. Typical note size UNVERIFIED.
- `R/plugins/docs/CodeSurface.tsx` `CodeEditor`: a textarea over a highlight underlay (line 157, `wrap="off"`), used for non-markdown Bot files (`DocCanvasView.tsx:185-200` picks FileEditor for markdown, CodeEditor for other text; `markdownNotes` in `lib/uploads.ts:29`).
- `R/plugins/claude-code/tab/Files.tsx:238`: plain textarea (`.fv-edit`) for repo files.
- Other textareas: CcDetails memory, PlanCard, CommitSheet, SideChat, Handoff, GoalSection, routines, PR and issue comments, office viewers, BotEditor instructions (`data-text-replace`, BotEditor.tsx:483), Settings fields (SettingsShortcuts, SettingsSafety, ThemeEditor and others).

### 1.3 Terminals

`R/plugins/coding/TermView.tsx`: xterm.js (`@xterm/xterm` 6 with fit, unicode11, webgl). Terminal created ~line 150; `t.onData` (line 205) sends keystrokes straight to the pty (websocket or `onData`). The terminal tab is the owner's login shell (TerminalTab.tsx), so line editing and any shell autosuggestion belong to that shell. Tabs does not know the current command line. Consumers: CodeTab.tsx, TermPane.tsx, CodeLog.tsx.

### 1.4 Address bar and omniboxes

- `R/components/AddressBar.tsx:83` input (`spellCheck` false, `autoComplete` off) with `useAddressSuggest` (`R/components/AddressSuggest.tsx`).
- `R/components/OpenBox.tsx` (⌘T; input at line 167 with `value={text + comp}`), `Omnibox.tsx` (⌘K), `NewTabPage.tsx:160`, `TabSearch.tsx`, `PanePicker.tsx`.
- Logic: `R/lib/omniSuggest.ts` (`completion()` line 75, `buildOmni`). Main-process copy of the inline logic: `D/main/chromeOwnerLogic.ts:258-267`. Remote search suggestions are opt-in (`settings.searchSuggestions`, off by default), fetched by `D/main/omnibox.ts` with credentials omitted and a 200-char cap.
- Size: a URL or a few words.

### 1.5 Notes, Library, Settings, secrets

- Notes: 1.2 above. Library: `R/plugins/library` has only UploadTray.tsx, index.ts and surfaces.tsx, no text editor of its own (the viewers are in docs).
- Settings: `R/pages/SettingsSearch.tsx:66` is a combobox (Tab closes it). Plain inputs and textareas elsewhere.
- Secret-holding fields: `R/plugins/vault/VaultView.tsx` (type=password), `R/plugins/secrets/SecretSourceInput.tsx`, `R/plugins/backup/BackupView.tsx` (passphrases), `R/plugins/docs/PasswordPrompt.tsx`.

### 1.6 iOS and others

All SwiftUI under `ios/Boathouse/Views`:
- Chat composer `Composer/ComposerView.swift`: `TextField(axis: .vertical)` at line 59, `lineLimit(1...6)`; iPad hardware Return via `onKeyPress` (lines 64-67); `slashMenu` at line 284.
- Coding composer `Work/WorkView.swift:278` (`lineLimit(1...5)`); `Work/QuickComposeSheet.swift:26` (TextEditor); `Viewer/ViewerSheet.swift` (TextEditor line 66, UITextView wrapper 290-314 with `textViewDidChange`); `Work/BrowserWatchView.swift` (address and type fields); `Sidebar/SidebarView.swift`; `Parity/CrewView.swift`; `Pairing/PairingView.swift`; `Settings/ServersView.swift`. No `SecureField` was found.
- Browser extension `clients/browser-extension/sidepanel.html`: textarea `#homeText` (line 44) and `#note`. `clients/macos` holds only boathouse-capture; its contents were not examined: UNVERIFIED.
- Typical iOS input sizes: UNVERIFIED (only line limits found).

## 2. What Tab and nearby keys do today

### 2.1 Bot composer (`Composer.tsx`)
- Key handler `onKeyDown` at lines 699-727.
- Picker open (`if (popup)`, line 706): ArrowUp/Down move, `Escape` closes (line 708, `setClosed(true)`), `Tab` or `Enter` (not Shift, not composing) picks the row (line 709).
- Else: Escape with an edit in progress restores the original text (line 721); Escape while a turn runs interrupts it (line 722).
- Pickers: `/` commands, `/model`, `$skill`, `:skill`, `@` mentions (`mentionQuery`, `skillAt`).
- With no picker, plain Tab in a plain textarea is native focus traversal.
- Rich mode (`RichField.tsx`): `Prec.highest` keymap (line 28): Enter/Shift-Enter `softEnter`, Tab and Shift-Tab call `tabKey` (line 33), which nests a list item or indents two spaces inside a fenced block and returns null elsewhere so focus moves (`R/lib/mdLive.ts:50-58`).

### 2.2 Coding composer (`tab/Composer.tsx`)
- Pickers: `@` files, sessions, models, projects, machines; `#` PRs; `$` and `:` skills; `/` commands (lines 162-169).
- Line ~370: with a picker open, `Enter` (not Shift) or `Tab` picks. Esc sets `hush` (closes pickers), then edit-cancel (line 375), then interrupts a running turn (line 376).
- `NewTabCoding.tsx:509`: Tab chooses picker rows.

### 2.3 Tab from an empty composer
`R/components/entries/ApprovalCardView.tsx:~365-378`: a window keydown handler sends Tab from an EMPTY composer textarea (`.composer, .ct-composer`) to the newest pending approval card; it checks `defaultPrevented`. A ghost Tab handler that calls `preventDefault` first would win, which matters only if ghost text can show in an empty box (see Gaps).
`R/lib/composerMode.ts:36`: Shift+Tab is left alone on purpose (focus navigation, pinned by a hardening test).

### 2.4 Other editors
- `CodeSurface.tsx` `CodeEditor` (~112-120): Tab inserts two spaces (`execCommand('insertText')`).
- `Files.tsx:238`: onKeyDown handles only Cmd+S; Tab leaves the field.
- `FileEditor.tsx` / `cm.ts` `mdKeys`: Tab and Shift-Tab indent lists only. Escape exits the editor (line ~150).
- `SlashList.tsx:18` (notes): Enter or Tab picks.
- Email recipients: Tab commits a chip when there is text (`R/lib/composer.ts:51-54`).
- Settings search: Tab closes.
- xterm: Tab goes to the pty (the shell's own completion). App chords pass through `termPassesToApp` (`TermView.tsx:163`).

### 2.5 Address bar and Open box (the existing "ghost" precedent)
- `AddressSuggest.tsx`: `comp` at line 69, accept at 112, keys at 133-137. Tab accepts the inline completion; Tab on a keyword enters keyword mode; otherwise Tab moves to a row action chip. Right and End also accept.
- `OpenBox.tsx`: Right or End accepts (line 146); Tab jumps between groups (line 142). `Omnibox.tsx:176`: Tab cycles filters. `NewTabPage.tsx:160`: Tab jumps groups.
- The inline text is typed text plus a selected suffix, not an overlay.

### 2.6 Key registries
- `D/shared/appChords.ts` (`APP_CHORDS`): no plain Tab. It has `ctrltab: 'Ctrl+Tab'` and `composer: 'Mod+L'` (line 8). Repo rule: new window chords go only here.
- `D/shared/keybindings.ts:7` `EXTRA_CHORDS` (areanext F6, sendnext, undo, stash and others; the stash comment says composer-box keys stay out of `APP_CHORDS`). `WHEN_FLAGS`: typing, terminal, editor, web, modal, composer, sidebar, chat, stage; `RESERVED_COCOA`; `rebind` and `effective`.
- `R/lib/keyRules.ts` (context flags from the key target, `isTypingTarget`), `R/components/KeyNav.tsx` and `R/lib/keynav.ts` (J/K lists; no Tab).
- A composer-scoped Tab would be a local handler like the pickers, not an app chord. A rebindable accept key would need an `EXTRA_CHORDS` entry.

### 2.7 Existing ghost or suggestion code
- None for composers. A repo search for ghost, autocomplete, predict, `writingsuggestions` found nothing relevant to a composer.
- Nearest code: the omnibox `completion()` above; `R/lib/textReplace.ts` (system Text Replacement, input listener on `textarea[aria-label="Message"], [data-text-replace]`, installed in `App.tsx:82`) is a precedent for a document-level input listener over the composer and opt-in prose fields; `R/lib/textReplace.ts` swaps with `execCommand('insertText')` so undo keeps working.
- iOS: no inline completion; only `slashMenu`.
- Caret geometry: no helper for pixel caret position was found (search for caretRect, caretCoordinates, coordsAtPos found nothing). A textarea ghost overlay would need a mirror element or a placed-at-end layout: UNVERIFIED how best to do it.
- macOS native inline predictive text in Electron fields: UNVERIFIED.

## 3. What a completion request could reuse

### 3.1 Provider and model registry
- `S/providers/models.ts`: `splitModel` (line 14), `TIERS`, `tierModel`, `priceOf` (119), `OPENAI_CHEAP`.
- `S/providers/router.ts:16` `createRouter` picks a client by provider prefix: claude-cli (plan), openai (ChatGPT login, Responses API), local via `createFireworks` (chat/completions), cursor and grok CLI-chat.
- `S/providers/registry.ts` (`noteModels`, `overrideOf`), `S/providers/background.ts` (`unattendedAgent`, `backgroundChoices`), `S/routing.ts` (`tierModel`, `routeJob`, `JOB_TIERS`).
- Settings: `S/settings.ts` `modelFor` (593) and `lowModel` (611). `lowModel(agent)` returns the Background model (stored `reviewerModel`, default 'auto'), the one design every helper uses (`audit-1219/design/model-agnostic.md` MA-5).

### 3.2 One-shot calls (names)
- `ctx.claude.review(req)`: JSON-schema structured output only (`S/claude.ts`, `ClaudeClient` ~80-94). Timeout `REVIEW_TIMEOUT_MS = 120_000`; review uses `max_tokens` 4096. Example caller with abort and scrub: `S/plugins/steerack/ack.ts` (2500 ms timeout, `AbortController`, `ctx.vault?.scrubAll?.(user)`, `raceAbort` from `S/decisions.ts`).
- `ctx.claude.stream(req, handlers)` with `tools: []`: free text. Callers: `claude-code/autotitle.ts` (`nameSession`, `regenerateTitle`), `meetings/assist.ts`; they pass `effort: 'low'` and `thinkingDisplay: 'omitted'`.
- `TurnRequest` has no `max_tokens` or stop field; the Anthropic stream hard-codes `max_tokens: 64000` (claude.ts:203). A short completion must be cut by aborting the stream.
- Other `review` callers using `lowModel`: automode.ts (attended: low tier, 3000 ms; unattended: medium, 15 s, `automode.ts:12-15`), approvals.ts, decisions.ts (`triage` line 44, `triageChoice` line 21), activity narrator, memory/facts and decide, optmem, proactive/greet, crew/route, agents/botid, routines/watch, core/ctxindex, meetings, claude-code branchname and review routes.
- Wires: `S/providers/openai.ts` (Responses API, strict json_schema review), `S/providers/fireworks.ts` (chat/completions; `review` uses `response_format` json_schema), `S/plugins/local/runtime.ts` (RUNTIME_IDS ollama, llama, lmstudio, mlx, litellm, openai-compat; `chatAt` uses only /chat/completions), `S/plugins/claude-plan/client.ts` (plan `review` spawns a CLI per call, `MAX_REVIEWS = 2`, ~682-725).
- Attended-only: the Cursor and Grok CLI clients run only `ATTENDED = user, task, triage` sources (`S/providers/cliclient.ts`), else `NeedsUnattendedModel`. The Claude plan runs unattended when on (`claude-plan/client.ts:769`, per model-agnostic.md). A new source for keystroke completion is neither, so Cursor and Grok Background models would be refused.

### 3.3 Fill-in-the-middle and prefill
- No fill-in-the-middle, `suffix`, `/completions`, `/infill` or assistant-prefill code exists in the server (repo search found none). Local servers are reached only through /chat/completions.
- claude-cli, cursor and grok client internals for prefill: UNVERIFIED.
- External background (not code evidence) is in `2-research.md` in this folder.

### 3.4 Plugin route and how desktop calls it
- Plugin shape: `S/plugins/types.ts` `PluginManifest` (`routes(app, ctx)`, `settings`, `serve`, `halt`, `collections`, `onSteer`). Example of a hidden background-only plugin: `S/plugins/steerack/index.ts`. Example with owner routes: `S/plugins/bookmarks/index.ts`; providers API routes `S/plugins/providers/index.ts`.
- Owner check: `denyNonOwner(c)` (`S/auth.ts:137`): `const no = denyNonOwner(c); if (no) return no`.
- Desktop: `req(method, path, body, raw, asText, timeoutMs)` in `R/api.ts:143`, which delegates to `R/lib/net.ts:70` `request` (default timeout 30 s, token refresh on 401). It takes no AbortSignal: a cancelled keystroke request cannot be aborted from the client without a new parameter (the timeout wraps its own signal, net.ts:73). `api.prewarm` (`R/api.ts:290`) is the pattern for fire-and-forget calls with a per-agent minimum gap (60 s); server route `S/http.ts:360` is debounced inside the loop.
- Desktop plugin contributions: `R/lib/pluginHost.ts:27` `DesktopPlugin` has `screens`, `settings`, `more`, `ipc`, `shortcuts`, `windows`; panels render through `PluginPanels slot=...` (`R/components/PluginSurfaces.tsx:23`; the composer uses `composer-actions` at `Composer.tsx:614`). There is no hook for key handling or inline decoration in a composer: the composers would need a generic hook (core files get no feature code).

### 3.5 `capsOf`
`S/providers/caps.ts:74` `capsOf(model)`: flags `contextWindow`, `vision`, `documents`, `tools`, `reasoning`, `promptCache` and others, per-model overrides, listed-model data from `noteModels`; `providerCaps` (72), `capsInfo` (103). Desktop reads it through `R/api.ts:605-622` (`providers`, `backgroundModelOptions`, `modelCaps`). `structuredOutput` is a planned flag (MA-5), not present yet. There is no latency or "good for completion" flag; MA-5 plans a session-only learned capability.

## 4. Settings page building and spend counters

### 4.1 Adding a setting
Three homes must agree: `packages/protocol/src/index.ts` (interface ~line 348, `DEFAULT_SETTINGS` ~768), zod in `S/settings.ts` (~163), and an entry in `packages/protocol/src/settings-registry.ts` (a one-home test enforces it; chat entries ~139-148, `general.search-suggestions` line 100). UI: `R/pages/Settings.tsx` Chat page, "Composer" section (~310-360) with `SettingRow` (`R/pages/settingRow.tsx`: registry `setting=` id, reset-to-default, managed lock), `Switch` or `Segmented`. Neighbours today: send shortcut, slash-skills, rich-composer (default false), large-paste, secret-paste guard. Precedent for an opt-in network feature: `searchSuggestions` (off by default). T3 puts its equivalent under Settings > Threads.
Alternative: a plugin `settings: SettingsSchema` (toggle/select/number/secret/text; `packages/protocol/src/plugin.ts`) rendered by `R/plugins/SchemaSettings.tsx`, stored at `settings.plugins[id]`, with no core file edit.
All UI strings go through `t()`; locale catalogs are the 10 `D/shared/locales/*.json` plus `i18n/en.json` (`docs/i18n.md`, `pnpm i18n:check`).

### 4.2 Spend
- `featureOf(source)` (`packages/protocol/src/index.ts:647`) maps a usage `source` to `BUDGET_FEATURES`. An unknown source falls into 'background'. `Budget` (660) has per-total, per-bot, per-provider and per-feature daily USD caps; `DEFAULT_BUDGET` (670) is $5 per Bot and $20 total, hard stop on.
- `withGuards` (`S/claude.ts:360`) runs halt, budget check and the usage ledger by `source`. `before()` (~361-365) refuses on halt or budget exceeded and has a short list of sources whose budget refusal is silent (activity, botid, crew-floor, crew-novelty, thread-title).
- A completion source should be added to that silent list, otherwise hitting the cap could surface an error toast on each keystroke batch. It should probably get its own `featureOf` mapping so the owner can cap it separately.
- UI: `R/pages/SettingsSpending.tsx` (Settings > Models > Spending); API `R/api.ts:319,339,344` (`usage`, `usageRange`, `usageSources`).
- Whether the Claude plan or ChatGPT-login clients record cost for a tiny call: UNVERIFIED.

## 5. Privacy and safety hooks

- File exclusion: `S/plugins/claude-code/secretpaths.ts:6` `SECRET` regex (.env, keys, ssh, aws, gnupg, kube, keychains, server.json, secrets.yml, `.boathouse`, `.grokbot-clone`) and `HOME_SECRET_DIRS`; `worktreefiles.ts` and `attach.ts:205` (`isSecretPath`) reuse them. The @ file list excludes .env (`attachroutes.test.ts`). Any completion context built from open files must use these.
- Redaction: `S/redact.ts` and `@boathouse/protocol/redact`; `ctx.vault?.scrubAll` (as in steerack/ack.ts and the activity narrator) scrubs a background call's input; `S/plugins/vault/store.ts`.
- Memory refusal: `S/plugins/memory/secret.ts` `refuseSecret`.
- Desktop paste guard: `R/lib/secretPaste.ts` (`detectSecrets`, `typedKeys`) and `R/components/usePastedSecrets.ts`: pasted keys are replaced by a `{{vault:name}}` reference. The same detector could skip a completion request when the text before the caret looks like a key.
- Taint: `S/tools/types.ts` and `TurnState.tainted` are per-turn tool-call concepts. They do not apply to a composer draft, but page-context chips are sent as untrusted web content, so text from a page must never enter a completion prompt as instructions.
- Fields to exclude: all password and secret inputs in 1.5, the terminal, the address bar and omniboxes (a different model), search fields, and `data-dictate` is not an exclusion. A draft can also hold text the owner would not want sent to a third party: every request goes to the chosen provider, including a local one or a ChatGPT login.
- Privacy of the request path: the hidden `steerack` plugin is the template (hidden, `suggestable: false`, `defaultEnabled: false`).

## 6. Overlap with packages in flight

Source: `P/audit-1219/recovery/PACKAGES-R1.md` and a per-branch `git diff --name-only origin/build...origin/<branch>`.
- No package touches `Composer.tsx`, `ComposerField.tsx`, `RichField.tsx`, `tab/Composer.tsx` or `NewTabCoding.tsx`.
- Shared hotspots a Tab-completion package would also edit:
  - `R/pages/Settings.tsx`, `protocol/src/index.ts`, `settings-registry.ts`, `S/settings.ts`: feat/native-mac-nm-a2 (Settings.tsx, protocol index), feat/native-mac-nm-d1 (all four), fix/qa-qf-e2, fix/qa-qf-m (protocol index); GP-5, GP-6 and INT-5 (Settings.tsx, nav.ts, settings-registry, i18n catalog); MA-1 and MA-2 (settings.ts).
  - `S/claude.ts`: fix/qa-qf-i (also `S/usage.ts`, `codex-cli/usage.ts`, `R/api.ts`).
  - `R/api.ts`: MA-2 (feat/ma-2-other-server) and QF-I.
  - `S/plugins/types.ts` and `registry.ts`: QF-E2 and BC-1 (feat/bc-1-vision-screen).
  - `D/shared/keybindings.ts` and appChords tests: fix/kb-1-cmd-b-menu (matters only if a rebindable key is added).
  - `S/providers/caps.ts`: MA-3 and MA-5 (`ComposerModel.tsx` with MA-2).
  - Locale files and `i18n/en.json`: any package adding strings.
- NM-018 (package NM-C, `audit-1219/native-mac/NATIVE-MAC.md:355-364`) added `R/lib/textReplace.ts` (already on build). It listens to `input` on the composer, so a ghost layer and the text-replace swap both mutate the same field; order of `input` listeners needs checking.
- Merged already: feat/i18n-languages, fix/qa-qf-b. BC-2, lg-tabs and gp-3 overlap beyond the file diff: UNVERIFIED.
- The branches above are not all rebased on 68a506a21; conflicts are not predicted beyond file names.

## 7. T3 parity and Chromium

### 7.1 T3 (`P/refs/t3code`, read only)
- `docs/user/composer.md` (~86-91): "Suggested next prompt". After a turn completes, the EMPTY composer shows a predicted next message. Tab or Right Arrow accepts, Escape dismisses, a space accepts on mobile. On by default; Settings > Threads > "Suggest next prompt" (`promptSuggestionsEnabled`, per environment). Each suggestion costs one cached request and runs no tools.
- Server: `packages/provider-core/src/server/promptSuggestion.ts` (instruction asks for the owner's next message under 20 words; `offerablePromptSuggestion` filters), provider adapters (pi, acp), contracts (settings, rpc, orchestrationV2), `evals/prompt-suggestions/run.ts`.
- Web: `apps/web/src/components/chat/usePromptSuggestion.ts` (`promptSuggestionToAccept` only when the draft is empty; dismissal kept per run), `ChatComposer.tsx` (~3190-3272, 5009; shown in the empty composer's placeholder area), `composerCommandKey.ts` (Tab accepts and shares Tab with list indent). Mobile: `mobile-nitro` `usePromptSuggestion.ts`, `Composer.tsx`, `ThreadScreen.tsx`.
- No mid-text inline or ghost completion was found in T3 (the "ghost" hits are libghostty terminal code). T3's feature is empty-box next-message prediction, not "next line" completion.

### 7.2 Chromium omnibox (`P/refs/chromium`)
`chrome/browser/ui/views/omnibox/omnibox_view_views.cc`: inline autocomplete is disabled when the caret is not at the end (`UpdatePopup` ~1147); the field becomes user text plus completion with the completion selected (`OnInlineAutocompleteTextMaybeChanged` ~1198-1226); during IME composition the completion is shown through a separate location-bar path instead of the field; `OnInlineAutocompleteTextCleared` hides it; End or Right (Left in RTL) with no modifiers at the caret end calls `AcceptAdditionalText()` (~2416-2431); Tab with the popup open moves through the popup (`OnTabPressed`, ~1060-1068). The `components/omnibox` sources are absent from the ref.

## Gaps and risks

1. Tab is already overloaded in every composer: picker accept (Bot, coding, new-coding), list nesting in RichField, and Tab from an empty box to the approval card. A ghost accept must be scoped: ghost visible, no picker open, caret at end of line, not composing (`isComposing`), text non-empty; and it must run before the approval-card window handler.
2. Esc already has a chain (close picker, cancel edit, interrupt running turn, blur). Dismissing a ghost must come first so Esc does not interrupt a turn.
3. Shift+Tab is pinned as focus navigation by a hardening test; do not use it.
4. Default composers are plain textareas: no overlay API, no caret rectangle helper. Options are an overlay mirror, a "ghost on its own line below" layout, or relying on `richComposer` (default off). iOS `TextField` has no inline ghost API: UNVERIFIED approach.
5. There is no composer hook for plugins and the repo rule keeps feature code out of core files: the plugin needs a generic hook in `ComposerField` and the two composers, or the feature lives in the composer files themselves (a rule exception to decide).
6. Server: no FIM, no prefill, no max_tokens or stop on `TurnRequest`; `review` is schema-only and slow (120 s timeout, CLI spawn on the Claude plan, `MAX_REVIEWS = 2`); `stream` with `tools: []` is the only free-text route and is cut by abort. The Cursor and Grok CLI Background models refuse an unattended source. A "fast completion" route probably needs a small new capability (and likely a `maxTokens` or `stop` field), which collides with fix/qa-qf-i, MA-3 and MA-5 files.
7. Cost and rate: each keystroke pause is a paid model call; `featureOf` would count an unknown source as 'background', and `before()` could throw budget errors for a cosmetic feature unless added to the silent list.
8. Latency of `req`: no AbortSignal, 30 s default timeout, so superseded requests cannot be cancelled from the client; a plugin route would need server-side abort when a newer request arrives.
9. Privacy: every draft goes to the selected provider (cloud or local). Skip secret-like text (`detectSecrets`), password fields and the terminal; reuse `secretpaths` for any file context; scrub with `ctx.vault?.scrubAll`; keep page-context chips out of the prompt or mark them untrusted. Off by default is the precedent (`searchSuggestions`, `richComposer`).
10. The `textReplace` input listener and a ghost layer both act on composer input events; undo (execCommand) behaviour with an accepted ghost is UNVERIFIED.
11. Settings and i18n files are hot (Settings.tsx, protocol index, registry, zod, 10 locale files), so a settings change collides with NM-A2, NM-D1, GP-5, GP-6, INT-5, QF-E2 and QF-M. A plugin `SettingsSchema` avoids most of them.
12. T3 parity gives only the empty-box "suggested next prompt" (after a turn, Tab or Right accepts, Esc dismisses). "Next line" in the owner's request could mean that; the reading must be confirmed. The Chromium precedent says: no completion when the caret is not at the end, a separate path for IME, and Right or End accept.
13. Typical input lengths per surface were not measured (caps only); the context window to send (current line vs whole draft vs recent chat) is undecided.

## UNVERIFIED list
- Typical input length per surface.
- macOS native predictive text inside Electron fields.
- Claude-cli, cursor and grok prefill support.
- `clients/macos` contents beyond boathouse-capture.
- ProseMirror Tab behaviour outside lists.
- Cost recording for plan and ChatGPT-login clients on tiny calls.
- BC-2, lg-tabs, gp-3 overlap beyond the file diff.
- Undo behaviour after accepting a ghost; the best overlay technique for a textarea; iOS inline ghost approach.
