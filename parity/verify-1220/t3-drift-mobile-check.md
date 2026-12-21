# Independent check: T3 drift chunk "mobile" vs Tabs 68a506a21

Checked 30 items against git objects at 68a506a21 (Tabs) and the T3 clone (git show only). Paths below are under packages/desktop/src/renderer/src unless stated (R).

## Changed verdicts (6)

| Commits | First call | Checked call | Why |
|---|---|---|---|
| 3f4e5a2182 Licenses search per word | NEW_GAP | COVERED | R/pages/SettingsAbout.tsx:89-123 is a searchable "Open source licenses" row; R/lib/notices.ts:10-13 filterNotices splits the query on whitespace and requires every word in name or body. The "no in-app licenses screen" claim is false. |
| 53c00a40b5 Unload speech model | NEW_GAP | COVERED (desktop) | R/plugins/voice/SettingsVoice.tsx:140-142 has "Unload the speech model when idle" plus an "Unload now" button disabled when not loaded (local.loaded readout); server transcription/whisper.ts:111-120 unloadNow and idle timer; route POST /api/transcription/local/unload (transcription/index.ts:107). The "git grep unload empty" evidence was wrong. Only iOS has no Voice settings page (not a model-unload gap by itself). |
| d18cdaab02 PR commits order | SAME_BUG | COVERED | pulls/pulls.ts:71 sorts by string, but timestamps come from gh GraphQL (always UTC Z, no offsets) so string order equals instant order; Array.sort is stable and PrDetail.tsx:109 reverses the whole list, so ties come out newest first, which is the T3 fix's own tie rule (timeOrder.ts). No offset-carrying source feeds timelineOf. Not a live bug. |
| c9a913490b iPad file close | NOT_APPLICABLE | COVERED | Tabs iOS does have the equivalent: ios/Boathouse/App/Nav.swift:19,38 .viewer(ViewerItem) is a pushed NavigationStack destination and Nav.swift:46-55 dismisses by pop, so close returns to the previous screen. There is no route-stack redirect to get wrong. |
| 431cfeb14f Add a secret | NEW_GAP | NEW_GAP (narrowed) | Evidence "no pasted-key detection" is wrong: components/usePastedSecrets.tsx and plugins/claude-code/tab/Composer.tsx:141 hold pasted API keys as chips, save them to the vault and insert {{vault:name}}. What is still missing is the owner-initiated "Add a secret" action with a secure field (and the owner-only file path hand-off). Value stays medium-low. |
| cec986fd79 PR actions rules | SAME_BUG (medium) | SAME_BUG (narrowed, low) | Allowed merge methods are not read: pulls/PrDetail.tsx:16 METHODS always offers squash/merge/rebase and no server code reads squashMergeAllowed and friends (git grep empty). But mergeability is guarded by a confirm: PrDetail.tsx:160 prefixes mergeRisk(d) (pulls/model.ts:90: failing checks, conflicts, changes requested). So only the methods half of the bug is present; GitHub rejects a disallowed method with an error toast. |

## Confirmed, with evidence

- 16580d2759 NOT_APPLICABLE: git grep for react-native, nitro, LegendList in ios, packages/desktop/src, packages/server/src is empty. Agree.
- 11318cd53d NOT_APPLICABLE: Tabs composer is a plain textarea; mentions are token replacement (tab/Composer.tsx:186-210 replace text.slice(start..caret) with word + one space) and attachments are chips (ComposerExtras.tsx), so no inline attachment insertion at start of text. Agree.
- 5b8ded7516 NEW_GAP: tab/SideChat.tsx MoveProjectDialog builds Select options from {value,label} only, no icon, while server claude-code/repoicon.ts serves icons. Agree.
- 314d5904ff, 57358fff68 COVERED: voice/SettingsVoice.tsx:26,56,104 has only a language Select filter (all/en/multi), no text search box, so no Turkish fold bug. Agree (it is "no feature, no bug", not equivalent search).
- f49e1f1163 SAME_BUG (low, edge): tab/Composer.tsx:289 restores chips on a failed send with `addReview(s.id, r)` and ignores the false return; reviewComments.ts addReview returns false at REVIEW_MAX=200, so restored chips are silently dropped if the owner added chips meanwhile. New ids are made, no merge by id. Real but only near the cap.
- 50c3986cb8 COVERED: MoveProjectDialog calls tabApi.moveProject(s.id, ...) with the same session id; chips are keyed `tabs.reviews:${sid}` (reviewComments.ts:12). Agree.
- dea9d7332e SAME_BUG: pulls/PrDetail.tsx:32-41 Reactions keeps `extra` (+1/-1) and `mine` in local state on top of server counts and never clears them when the server list changes, so a later load() shows server count plus the overlay (double count); line 106 react() only toasts on failure, no rollback. Agree.
- 4cd2f0fcee SAME_BUG (low): server sidechat.ts:43-61 makes a new session with uid() per call, no idempotency key; SideChatDialog.go (tab/SideChat.tsx:30) lets the owner press Ask again after an error. Mostly a remote-computer risk. Agree.
- 7170b6bf34 SAME_BUG: claude-code/ArchivedSessions.tsx:11-14 archivedMatch checks the whole trimmed query as one substring per field, so "fix main" never matches title "fix" + branch "main". Agree, medium.
- e5c68b8611, 391dbd0ed5, 9bc9fab6da, b700c494c8, b6922a1c3d, bb4e926bae NOT_APPLICABLE: git ls-tree for android in the tree is empty; iOS undo-toast grep is empty (no undo toast); iOS bundle id is configurable (ios/project.yml:10-12 BOATHOUSE_BUNDLE_ID) and there are no keychain-access-groups in the entitlements. Agree.
- 3e68467487 SAME_BUG (low): claude-code/palette.ts uses cfg.repos in config order for "New session in <project>" rows, while the Sessions list orders via prefs.projectOrder (updated/created/manual; sessions/SessionsPanel.tsx:348, listPrefs.ts:33). Agree.
- a18bb574b5 NEW_GAP: desktop has pages/SettingsLabs.tsx:46-47 (setting code-mcp.gateway); iOS has no Labs page and PluginsSettingsView (SettingsPagesView.swift:289-305) only toggles plugin enable. Note: code-mcp/index.ts:187 deviceLoosens treats turning the gateway on as a loosening change, so a phone patch needs the existing loosening confirmation. Agree.
- 202d1247e8, c5a0f723eb NEW_GAP: only per-session promptSuggestions (CcStartOptions.tsx:44,72; ccopts.ts:161) and SuggestionChip (tab/Composer.tsx:331); no global setting, no keyboard accept. Agree.
- 9f2280b0af NEW_GAP: server claude-code/modelswitch.ts switchModel writes no transcript event; no "switched to" marker anywhere in R/plugins/claude-code. Agree.
- 2408ae32fc SAME_BUG: server runner.ts:640 keeps the old s.result.branch when HEAD is detached (`b !== 'HEAD'`), routes.details.ts:39 returns the literal "HEAD"; no "detached" UI string exists. Agree.
- 4e5b93afcf SAME_BUG (low): scratch is shown as the raw id "scratch" in the list (SessionsPanel.tsx:104 `labels[id] ?? id`, not :294 as first cited), "scratch folder, no project" (CodeSessionTab.tsx:341), "Scratch" (scratch.ts:8) and "No Repo" (NewTabCoding.tsx:452,482). Agree.
- 13df8580d6 COVERED: protocol/src/codeNote.ts:25 CODE_NOTIFY_MODES all/needs/off; codeNote.test.ts:22-25 shows 'needs' allows only needs-kind notes (finished skipped); NotifySettings.tsx:8-24. Agree.
- 6d840bd2e1 NEW_GAP: components/Lists.tsx:124 shows only EmptyState "No routines yet"; no example/template list. Agree.
- 666a16d6bc SAME_BUG (low): desktop lib/format.ts:20-28 uses t('{n}m ago'); iOS BoathouseKit/Parity.swift:222 hardcodes "min ago/hr ago/d ago" in English and :364 uses RelativeDateTimeFormatter with .short, so wording and thresholds differ. Agree.
- 4c66f86f10, 30d33dc386 COVERED: tab/streamBlocks.ts:1-30 settled blocks plus open tail, used at CcParts.tsx:45; iOS BoathouseKit MarkdownBlocks.swift exists. Agree.
- 45cb089a3d COVERED: no review_comment tag in packages or ios; reviewComments.ts:108 withReviews builds an adaptive-length fence. Agree.
- 2f5ad6d58b NEW_GAP (low): lib/readAloud.ts speakable() only strips markdown; the reader walks DOM text (readAloudText.ts domTextMap), so a bare path is read slash by slash. Agree.
- 54086c62a5 SAME_BUG: server routines/hookrules.ts:41 filter path is z.string().min(1).max(200), and getPaths (:113-126) treats an empty key as "stay here", so "body." behaves as "body" and an `exists` filter on it always passes. Agree.
- beceee51e2 COVERED: locales/ru.json:1497-1499 fork strings use Ответвить; no "ветк" fork string found. Agree.

## Missed (user-facing commits not in the 30; only inspected as listed)

- 704a041d1c "pin, settle and snooze a whole thread group": Tabs group menu (sessions/SessionsPanel.tsx:332-337) has Pin group and Settle all but no Snooze; Tabs does have snooze (SessionsPanel.tsx:186 Custom..., ThreadsSettings snooze presets). NEW_GAP, low: add Snooze all to the group menu.
- fd2ebf60de "guard composer send against duplicate submits": tab/Composer.tsx:262-284 `go` only blocks on att.busy, which is upload-in-progress (ComposerExtras.tsx:52), and the attachment path awaits onSend and clears the text only after acceptance, so a second Enter while the first send is in flight can send the same message twice. SAME_BUG candidate, low-medium (the words-only path clears the box first and is safe). Not checked whether onSend dedupes upstream.
- Not inspected (left as-is): 5c693fa38d (queued-run edit while save in flight), f4d3199cbb (attachment cap on paste), 0b3711d08d, 97c014c897, 1683bd6218, e5bfba75e0, 040767c370. 7316d98060 (decimal commas): Tabs CustomSnooze.tsx:27 uses type="number" inputs, which the browser normalises, so no bug there.
