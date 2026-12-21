# MOS design review 1
Verdict: fail.

Design reviewed: audit-1219/design/models-orchestration-settings.md (abbreviated "design"). Tabs read at 68a506a21 from git objects, plus origin/build bf76608f6 for what merged since. T3 facts come from design/t3-settings-inventory.md (bad5d26a5b). Nothing was run. Short paths: `S/` = packages/server/src, `D/` = packages/desktop/src/renderer/src, `P/` = packages/protocol/src.

## Blocking

1. **The "argv allow-list" and "no model call" limits do not match the status functions the design reuses.**
   - Design 2.5 item 2 (line 113) allows only `--version`, `auth status`, `status`, `models`, `app-server`. Item 4 (line 115) says a probe makes no model call.
   - The real calls are wider. `claudeStatus` also runs `usageRun`, which starts `claude -p --input-format stream-json ... --tools ""` and sends a `get_usage` control request (S/plugins/claude-plan/status.ts:72-88). It runs on every `signed_in` status, even with the route off (status.ts:145-153).
   - Grok runs `whoami` (S/plugins/grok-cli/status.ts:30). Cursor also runs `--list-models` (S/plugins/cursor-cli/status.ts:36). Codex also calls `account/rateLimits/read` (S/plugins/codex-cli/status.ts, `probe`).
   - So the allow-list test either fails on the real code, or gets widened until `-p` (the one-shot model mode) is allowed. That makes it useless as a "no model call" guard.
   - The boot probe at 5 s and the 5-minute interval would therefore start the owner's Claude CLI with the owner's token, with no owner action, while the route is off.
   - Needed: say that boot and interval probes use `cachedStatus` (version and auth only, status.ts:158) and never the usage run; the usage run stays on the owner's card or Refresh. Rewrite the allow-list to the real argv, and test it on the real status modules with a fake exec seam.

2. **The Refresh design (2.2 line 77) is wrong about what `forgetAll` does, and the fix it implies erases "Sign-in expired".**
   - `forgetAll` in S/plugins/providerupdates/index.ts clears only binary-lookup caches (`resetCliCache`, `forget*Lookup`) and fires `engineChanged`. It does not clear any status cache (`raw`, 60 s TTL) in codex-cli, cursor-cli, grok-cli or claude-plan status.ts. A Refresh inside 60 s would return the old answer.
   - The functions that do clear it are `resetStatus` (codex-cli/status.ts:16, cursor-cli/status.ts:12, grok-cli/status.ts:12, claude-plan/status.ts:104) and `invalidateStatus` (claude-plan/status.ts:103).
   - Calling them breaks the state table. `invalidateStatus` sets `authBad = false` and `resetStatus` clears `seenOk` and `authBad`. Those two flags are the only source of the `expired` state (status.ts:134), because the CLI still reports `loggedIn: true` after a token dies (comment at status.ts:36). Pressing Refresh would turn "Sign in needed" into "Ready".
   - Needed: a status re-read that keeps `authBad` and `seenOk`. State this in MOS-1, and add a test: after `noteAuth(false)`, a refresh still reads `expired`.

3. **The design skips T3's handling of a failed periodic probe, and the new chat banner (MOS-9) turns that into false alarms.**
   - T3 defers a failed periodic check over a ready provider and rechecks it in 30 s, retains the last models (`modelsRetained`), and skips the interval respawn for Codex when it is signed out or healthy (t3-settings-inventory.md lines 152, 169).
   - The design does the opposite. A probe that throws or hangs "becomes Unavailable" (MOS-1, line 215). The 8 s `probeLimit` makes a busy Mac read as "not ready" (2.2 line 75). The interval re-spawns `codex app-server` and `claude -p` every 5 minutes. MOS-9 turns every `Unavailable` into a banner above the composer (line 295).
   - A transient timeout on a loaded machine would show "X is unavailable" in the chat of an owner whose route is fine.
   - Needed: keep the last good state through one failed periodic probe, and recheck sooner. Show red only after a second failure, or on an owner-pressed Refresh. Skip periodic respawn of a healthy CLI.

4. **The paired-device guard is described wrongly, so two of the tests cannot pass as written.**
   - Plugin settings fields are owner-only unless the field says `device: true`. A device `put` of any other plugin field gets 403, lowering included (S/settings.ts:505; P/plugin.ts:10-12).
   - So 3.3 (line 202) "`deviceLoosens` so a paired phone cannot raise a limit (lowering is allowed)" is either moot (owner-only fields) or needs `device: true` on every field. The design does not say which. MOS-6's test "raising gets 403 and lowering passes" (line 268) is undecidable until it does.
   - MOS-5 (line 258) claims "raising `loop.maxRounds` is refused and lowering is allowed (existing http.ts guard, now pinned)". The existing guard refuses any change of `maxRounds`, `subagentMaxConcurrent`, `subagentMaxRounds`, `profile`, `globalInstructions` by a device (S/http.ts:482). Lowering is refused too. `jobStallMin` is not guarded at all.
   - The lowering half of that test fails on the current code, and the design forbids editing http.ts. A "pinned" test that already passes on build also does not meet the fail-on-build rule.
   - Needed: choose owner-only or `device: true` plus `deviceLoosens` for each new field, and rewrite both tests to match the code.

5. **The hide-from-picker setting and the check interval cannot be stored the way line 196-197 says.**
   - A plugin settings schema has only five field kinds: toggle, select, number, secret, text (P/plugin.ts:12-19). There is no list or map kind.
   - `model-sources.hidden` ("per model switch", line 197) therefore has no valid schema form. A text field would need an unspecified JSON format, with `badValue` checking only length (S/settings.ts, `badValue`).
   - `intervalMin` as a select stores a string `"5"`, not a number. The reader must parse it.
   - MOS-10 (line 305) is not implementable as written. Name the store (kv row, or a registered core key) and how it is validated, and say whether a paired device may change it.

6. **"Default coding model" ignores the Bot's own coding model and the New tab, and the package claims a parity row it cannot close.**
   - The current precedence is call model, then `bot.codingModel`, then `bot.model` (S/plugins/codex-cli/query.ts:371; claude-code/claudemodel.ts:14-15). MOS-6 (line 265) makes `code` and `delegate_task` pass an explicit `model` whenever the call names none. That overrides the owner's per-Bot coding model (BotEditor "Coding model") with the global default. The design never mentions `Bot.codingModel`.
   - The owner's own starts do not follow the new setting. The New tab picks its model client-side (D/components/NewTabCoding.tsx:296-312), and no MOS package edits that file.
   - Routine and mission coding starts are skipped too.
   - MOS-6 claims providers-32 (line 267). The row's evidence is exactly NewTabCoding.tsx:296-312 and "no global default model" (merged-rows-3.json, providers-32). The package cannot close it.
   - Needed: state the order (call, Bot coding model, global default, engine default), apply the default in one shared place (`create`), include the New tab, and drop or correct the row claim.

7. **The lease and overlap table misses in-flight holders of files MOS packages edit.**
   - ComposerBanners.tsx: the design says "held by no branch" (MOS-9 order, line 300; table line 325). BG-DD edits it (parity/verify-1220/inflight-files.json).
   - P/settings-registry.ts, settingsPages.test.ts, settingsRegistry.test.ts and e2e/pr/refactor-settings-by-task.spec.ts: BG-DL edits all four. The table (line 320) lists only NM-S1 and NM-D1. MOS-4 rewrites those tests "on purpose" (line 246, 248) while BG-DL is fixing the same known-red tests. Line 52 even says MOS packages must not change those names.
   - D/pages/Usage.tsx: MOS-5 edits it (line 256). QF-I (held for its fix round), NM-S1 and TAB-2 hold it. It is not in the table.
   - MOS-9 and MOS-3 both need `D/plugins/model-sources/useSources.ts` (line 296 "shared hook with MOS-3"), but MOS-3's file list (line 236) omits it and MOS-9 does not wait for MOS-3. Two packages would create one file. MOS-9's "Set up" deep link to `settings:models#<row>` points at rows that exist only after MOS-3.
   - Needed: add these holders and a single owner for the hook.

8. **"Shown only while coding is on for the Bot" has no Bot to ask.**
   - Lines 156, 249 and 288, and the MOS-4 and MOS-8 blocking and test text, depend on "coding is off for this Bot". Settings is a global page. The GP-2 `optIn` flag is a per-Bot plugin switch, and the page holds app-level defaults (default engine kv, `codeFallbackModel`) with no Bot selected.
   - The condition and the tests cannot be written until the design says which Bot (the main Bot? any Bot?) or drops the gate and always shows the rows with a note.

9. **Parity rows near these pages are missing or contradicted.**
   - providers-18 is PARTIAL in merged-rows-3 (no per-instance override, no background compaction). Gap row 17 (line 40) says "Already there" with no evidence against the checker.
   - settings-misc-26 is PARTIAL because there is no thread title instructions setting. T3's Threads page has that row (inventory 2.2). Not in the gap table or the outside list.
   - settings-misc-29 (text generators and the custom and generator add UI), providers-62 (writer and review model per project) and providers-35 (model switch mid-thread, Claude and Codex only) are not listed either.
   - The outside-list (line 52) names others from the same areas.
   - Needed: each as build, n/a with a reason, or "owned by <package>".

10. **The safety section says local servers are never paid, but the design itself includes hosted endpoints.**
    - 2.4 item 2 (line 105): local servers "are not paid". Line 67 includes the "Other server" address as "hosted endpoints after MA-2" (OpenRouter-type, pay per token). MA-1 is merged (#1797), and its read-time fallback can resolve the untouched default model to the first connected route.
    - The new "Automatic: <model in use>" label (line 138) and hard limit 3 (line 114) can therefore name a metered model with no marking.
    - Needed: use the existing route `pays` field. Mark hosted sources "pay per use" in the row and in the Main model label. Remove the "not paid" claim. Keep the 2.5 item 3 test, and add one where the default resolves to a hosted route.

## Minor

- **Stale base.** origin/build is now bf76608f6. MA-1, NM-A2, BC-1, BC-2 and others merged after 68a506a21. Lines 35, 245, 319 and 328 still treat MA-1 and NM-A2 as in flight. `hasModelRoute` (section 0) is already changed by MA-1.
- **Native-mac guards are not named.** build now has G-01 to G-25 in native-mac-guards.test.ts. G-23 bans `DateTimeFormat` and `toLocale*String` outside lib/timeFormat.ts, which hits the "Checked 2 minutes ago" text in MOS-3 (sourceView.ts). G-16 (no native `title=`) and G-17 (no raw `<select>`) apply to the new rows. List them in "Rules for all".
- **Account label.** Line 117 says the label is "plan name or sign-in kind". Cursor and Grok `account` is the sign-in email (cursor-cli/status.ts, `readStatus`). The snapshot cache (kv) would persist emails and install paths. Say so, or drop them from the cache.
- **Import scan.** The test "scan the plugin's import lines" (line 112) cannot stop the plugin from calling `setPlanConfig`, which is exported from claude-plan/status.ts:20, the very module it reuses. The spy test at line 114 covers behaviour. Add a symbol check too.
- **Row 4 and row 7 are labelled "Already there" but differ from T3.** T3 turns on only Codex and Claude and probes nothing else (inventory 3.1). Tabs turns on cursor-cli, grok-cli and acp-engine by default. T3 resets a disabled text-generation provider to default (2.1). Tabs deliberately does not. Mark these as chosen differences, not parity.
- **ACP "Found on this Mac".** `detected` uses the sync `findBinary` (providerupdates/index.ts, acp-engine/agents.ts:146-155), which never uses the login shell. CLIs installed under nvm or asdf are missed. T3 reads PATH from the login shell and re-checks on PATH change (inventory 3.2). Nothing in 2.2 covers this.
- **Tests that pass on build.** The paired-device `loop` test, the `codeLimitRecovery` default test and "See usage still opens Usage" (MOS-5, line 258), and "a model named in the call wins" (MOS-6, line 268) assert today's behaviour. Mark them as pins, not red-first tests.
- **Spending hints.** The crew rows carry the note that plan and local models cost 0. The mission budget rows (line 178) and Daily limit rows do not, though they stop nothing today (inventory 5.7).
- **Limit ceilings.** Line 169 calls delegation limits "safety bounds", then MOS-6 lets the owner raise them past the current constants (4, 16, 30 up to 8, 64, 120). State the rationale.
- **Vendor-tied default.** The stored Main model default is still a Claude id (P/index.ts:48), and "Automatic" is shown by value equality. An owner who picks that same id on purpose cannot be told from the default. Say how this is handled.
- **Aggregator is hard-wired to eight vendor modules** (MOS-1 line 216). A new source needs an edit to snapshot.ts. A registration hook through `serve` (types.ts, `serve` doc) would keep it model agnostic.
- **MOS-9 demand loop.** The banner hook polls `/api/sources`, which counts as "a client asked in the last 10 minutes" (2.2 line 80). Any open chat then keeps the 5-minute CLI probing alive.
