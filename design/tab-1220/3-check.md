# Check of tab-complete.md (2026-12-20)

CODE = wt.noindex/int-base-1220 (f1961cda9). Checked against code, DECISIONS.md, RULES.md, repo CLAUDE.md, PACKAGES-R1.md, in-flight branches (git diff against origin/build) and two outside pages.

## Verdict: changes

Five major issues, several minor. Most file:line claims are right: net.ts:73 passes `undefined` as the outer signal to `withTimeout`, so the abort fix is easy. The ApprovalCardView Tab handler, CodeSurface Tab, FileEditor Escape, RichField `Prec.highest`, NewTabCoding and tab/Composer picker keys, claude.ts:203 (max_tokens 64000) and the 5-source silent list all match. Worktree names tab-1 to tab-10 and branches feat/tab-N-* do not clash with anything in wt.noindex or the branch list.

## Major

1. **Settings section (design 2.6, 6, 11).**
   - Evidence:
     - The design says the plugin settings section "sits on the Chat page and is searchable" and that it edits none of Settings.tsx, settings-registry.ts or protocol index.
     - `PluginSettings` and `Placed` render only at places a page hosts. The hosts today are `browser` (Settings.tsx:149), `voice`, `models`, and `coding-agents`. `ChatSettings` has none.
     - `SettingRow` with a `setting=` id needs a registry entry, and `rowShown` says "A row with no registry entry never shows". Search and deep links read the registry, and a one-home test enforces it (voice.* is in settings-registry.ts).
     - NM-A2 and NM-D1 both touch Settings.tsx in flight.
   - Fix:
     - State that TAB-6 edits Settings.tsx (one `Placed place="chat"` line) and settings-registry.ts (rows for each setting).
     - Put TAB-6 after the Settings owners merge, drop the "no core edit" claims, and list the one-home test in TAB-6's tests.

2. **The default experience is probably "off" (design 5.5.4, 8, 12.1 and 12.2).**
   - Evidence:
     - splitModel says "API keys are gone, so they run on the Claude plan".
     - The design disables the plan client (CLI per call) and the Cursor and Grok clients, and Auto picks only a local runtime, never cloud.
     - So an owner on the Claude plan with no Ollama or llama.cpp gets no completion at all.
     - The only other path is ChatGPT login (Responses API, cost recording UNVERIFIED). Hosted "Other server" depends on MA-2, which is in flight.
   - Fix:
     - Say plainly in section 1 and 12 what the owner gets on day one.
     - Add a spike package or step that measures the ChatGPT-login small-model latency against the 1.5 s auto-pause rule.
     - Decide whether to allow the one-click "use <ChatGPT model>" in Auto's hint.
     - Add a fallback of the "slow" labelled plan model if the owner accepts it.

3. **Textarea overlay when text follows the caret (design 3.0, 5.4).**
   - Evidence:
     - Ghost shows at any line end (caret before a newline with more text below).
     - The mirror renders typed text then the ghost. A multi-line ghost either overlaps the real lines below in the plain textarea or, if the suffix is mirrored, misaligns with them. The design only handles clipping for the composer box height.
     - `ComposerField` returns a bare `<textarea>`, so a wrapper or sibling also changes the `.composer textarea` CSS (glass.css:107).
   - Fix:
     - In textareas (composers, code editor underlay, repo file), show only the rest of the current line, and a next-line ghost only when the caret is at the end of the whole text.
     - Add an e2e row for ghost with text below, and a note on the wrapper and CSS selector.

4. **Plugin enablement and upgrade path (design 5.3).**
   - Evidence:
     - The design says the manifest follows `bookmarks` and `steerack` but sets `defaultEnabled: true` and not hidden.
     - `bookmarks` uses `alwaysOn: true, defaultEnabled: false, hidden: true`, and `steerack` is `defaultEnabled: false`.
     - Enablement is per Bot (`agent.plugins`). `defaultEnabled` is a default for new Bots. `syncInstalled` leaves customised existing Bots alone.
     - A visible, default-on tool-less plugin would appear in each Bot's plugin list, and existing owners' Bots may not have it.
   - Fix:
     - Use `alwaysOn: true` and `hidden: true` like bookmarks, with Settings as the one switch.
     - Add an upgrade section: existing owner, existing Bots, settings absent means defaults, the first-run hint.
     - Add the `plugins/registry`, `installed-default` and `contract` tests that enumerate manifests to the TAB-3 test list.

5. **MA-2 overlap not listed (design 11, TAB-2).**
   - Evidence:
     - `origin/feat/ma-2-other-server` changes `S/plugins/local/runtime.ts` (+42/-15): Bearer on probes, `resolveBase`, base used as typed, /v1 fallback.
     - TAB-2 adds Ollama `suffix`, llama.cpp `/infill` and `/v1/completions` calls to the same file, and needs the resolved base to build paths.
     - Section 11 lists MA-2 only for `R/api.ts`.
     - The per-endpoint "path set in the endpoint's config" adds a field to the Other server config, which MA-2's brief keeps narrow.
   - Fix:
     - Add MA-2 to TAB-2's dependsOn or start after it merges.
     - Put the completion calls in a new sibling file, import `resolveBase`, and drop the config path field (use probe only).

## Minor

- **`FIELD_CHORDS` in appChords.ts (5.2, TAB-1).**
  - The file header says composer-scoped keys are not in it, and CLAUDE.md puts window-level shortcuts there.
  - Mod+ArrowRight is also in `WEB_CHORDS` and `RESERVED_COCOA`.
  - `paneSwitchOk` makes ⌘→ safe in a non-empty field.
  - Either put field chords in a sibling shared file or update the header, and run `appChords.test.ts` and `webChords.test.ts`.
  - Alt+\ types « on a US Mac layout, so match by `e.code`.
- **Desktop plugin index must be pure data (5.1).**
  - `plugins/*/index.ts` is eager-globbed and "Pure data (no React)", and RichField is lazy to keep CodeMirror out of the main chunk.
  - The `fields` contribution with a sync `cm(info): Extension` forces CodeMirror into the main bundle.
  - Make the contract lazy (`import()`), or load the extensions inside the hosts' effects.
- **Composer files need edits (5.2, TAB-1 file list).**
  - `FieldInfo` wants picker-open, dictating and agent id, which only Composer.tsx and tab/Composer.tsx know.
  - `aria-controls` is a fragile proxy.
  - Add those two files to TAB-1, or specify the props.
  - The 3.3 "existing chain" order is also wrong: dictate, mode cycle, stash and plan keys run before the picker branch (Composer.tsx:~706 onward).
- **Spend (5.8, TAB-3).**
  - `usageSources` is the outside quota-sources setting, not a ledger-by-source API. Read `ctx.usage` or `usage_calls` instead.
  - "No database writes" is wrong: `withGuards` writes a `usage` upsert and a `usage_calls` row per request. Say so.
  - `featureOf('complete')` is 'background', so completions share the background cap and the per-Bot and total caps, and can push the global hard stop.
- **Wrong file in TAB-2.** The ctx type is `ClaudeClient` in `S/claude.ts`, wired in `S/ctx.ts`, not `S/plugins/types.ts`.
- **Strings.** TAB-4 and TAB-5 add user-visible strings (live-region text, hints), which conflicts with "strings only in TAB-6 and TAB-10". The i18n check will fail them.
- **Failure states.**
  - There is no circuit breaker when the server is unreachable or returns 5xx every 250 ms. Add backoff after N failures.
  - A 401 that survives refresh calls `onAuthExpired` from a cosmetic call. Decide whether completions should suppress it.
- **Disclosure "this computer" (6).** If the desktop is paired to a remote Tabs server, a "local" runtime is on that server. Word it by where the Tabs server runs.
- **Plugin id `complete`.** It is a generic word and the `coreimports` ratchet flags core comparisons to plugin ids. None exist today, but a status string `'complete'` later would fail. Prefer `inline-complete`.
- **Cross-plugin import.** `secretpaths.ts` lives in the claude-code plugin. Import is not caught by the ratchet, but breaks if that plugin is disabled or moved. Consider a copy in protocol.
- **Outside claims.**
  - Confirmed: VS Code Cmd/Ctrl+Right accepts a word, Esc dismisses, no default key for next line. Ollama `/api/generate` has `suffix`.
  - Not confirmed on the Ollama page: that output "can run past the gap". Stop sequences are still right, but do not cite it as documented.
  - `page.clock` against Electron is not used anywhere in the repo's e2e. Confirm first in TAB-4.
- **TAB-7 disclosure.** Next-prompt sends the last Bot reply to the completion provider. Section 6's disclosure line says only "text around your cursor".

## Checked and fine

- Package order and dependsOn are coherent (TAB-1/2, then 3, 4, 5/6, 7/8, 9/10). Each package is reviewable and has tests that can fail on fakes. Nothing needs a real account.
- Tab, Esc and Shift+Tab conflict tables match the code. The ghost-before-picker order is right, and the empty-box Tab to the approval card is preserved.
- Safety stops: no tools, no thread, owner-only route, taint skip on next-prompt, vault scrub. Dev mode wording is right. The 2026-11-28 cut is respected (no new pasted-key provider).
