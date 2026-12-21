# Independent check: remote-devices and settings-misc, build 68a506a21 (2026-12-20)

104 rows checked from git objects only. Format: id | agree | my status | evidence.
Summary: 13 rows disagree: remote-devices 41, 57, 58; settings-misc 01, 02, 06, 20, 25, 29 (test citation only), 37, 41, 48, 55.

## remote-devices

- remote-devices-01 | agree | DONE | backends.ts migrates old remoteServer; test 'an old remoteServer migrates into the list...' exists at desktop/src/main/backends.test.ts:14.
- remote-devices-02 | agree | NO_PACKAGE_BY_DESIGN | no relay code in server/daemon (only sshenv and mesh relays); docs/t3-parity.md:185 lists "T3 Connect / hosted web" as a non-goal. Caveat: same plan-doc basis that made row 32 MISSING, but here Tailscale is a real substitute.
- remote-devices-03 | agree | DONE | devices/mesh.ts POST /api/mesh/join; mesh.test.ts 'discovery and join...' (line 106); ios MeshTests.swift exists.
- remote-devices-04 | agree | DONE | daemon/src/join.ts; join.test.ts:58 'enroll: redeems as this computer...'.
- remote-devices-05 | agree | DONE | pairing.ts TTL_MS 5 min, 3 wrong tries per code, per-IP limiter; devices.test.ts:51 and pairflow.test.ts:11 exist.
- remote-devices-06 | agree | NO_PACKAGE_BY_DESIGN | gaps file says account billing and tunnel slots; no quota code anywhere.
- remote-devices-07 | agree | DONE | connection.ts diagnose() with traceId; Environments.tsx:46-50 Check connection dialog; preload diagnoseBackend; connection.test.ts:23 and :31 exist.
- remote-devices-08 | agree | PARTIAL | hookrules.ts has skipOlderSec and replayHeld, and routines/index.ts:142 serves a replay endpoint, tested at hookrules.test.ts:60,77. No relay that holds hooks while the Mac sleeps (BACKLOG.md:636 says deferred).
- remote-devices-09 | agree | DONE | pairing.ts, SettingsDevices QR; scripts/pair.test.ts and JoinLinkTests.swift exist.
- remote-devices-10 | agree | DONE | bind.ts listenExtra, tailnet addresses only by design; bind.test.ts:7 exists. No raw LAN bind, which is a deliberate narrowing of T3's LAN switch.
- remote-devices-11 | agree | DONE_RED | tailscale.ts serve; tailscaleServe.test.ts:32 is in baseline lists i21-m-desktop.names and bg-dl.names.
- remote-devices-13 | agree | NO_PACKAGE_BY_DESIGN | depends on the T3 relay (row 02); Tabs pairs over Tailscale.
- remote-devices-14 | agree | DONE | SettingsDevices.tsx has Rename, Remove and revokeDevice; devices.test.ts:51.
- remote-devices-15 | agree | DONE_UNTESTED | PairScope code/mesh/chat/files/settings (protocol index.ts:1369), devices/index.ts:390 principalScopes, Reaches badge SettingsDevices.tsx:93. No test with a chat, files or settings scope. T3 has read/operate/write per area; Tabs only has an area allow-list.
- remote-devices-16 | agree | DONE_UNTESTED | Environments.tsx SVG map (line 22), pin button (137), MCP url (132); drag-to-link absent. No test of map or pin.
- remote-devices-17 | agree | DONE | PUT /api/devices/:id/name; instances.test.ts:10 'routes: instance info, rename...' exists.
- remote-devices-18 | agree | NEEDS_REAL_ACCOUNT | sshenv/{hosts,ssh,runtime,tunnel,index}.ts; sshenv.test.ts has 12 fake-ssh tests (config parse, tunnel args, probe, update, keepTunnel).
- remote-devices-19 | agree | NO_PACKAGE_BY_DESIGN | docs/shipping.md:117,119 arm64 only, no Windows; docs/cli.md:10 "there is no Windows build". No WSL code.
- remote-devices-21 | agree | DONE | balance.ts pickFreest is imported by runner.ts and delegatemachine.ts (not dead code); daemon/src/load.ts reports HostLoad; balance.test.ts has 3 tests (free cpu and memory, weights, overloaded and stale).
- remote-devices-22 | agree | DONE | machines.ts OFFLINE_REASON, machines.test.ts:44; offlinewait.test.ts and peers.alwayson.integration.test.ts exist.
- remote-devices-23 | agree | DONE | HostPressure.tsx heaviest list, Force stop, MachineLoad; health/host.ts force stop; host.test.ts:22 'heaviest ranks sessions...'; hostPressure.test.ts.
- remote-devices-24 | agree | DONE | connReliability.test.ts, daemon transport.reliability.test.ts, ios ReliabilityTests.swift exist.
- remote-devices-26 | agree | DONE | peek.ts, browserPeek.ts, BrowserWatchView.swift exist. peek.ts:105 is a read-only websocket; iOS BrowserStreamTests also cover tap and dialog answers via phonepeek.ts, so the "read-only" note may be too narrow. phonepeek.test.ts only tests readCapped.
- remote-devices-27 | agree | DONE | devices/ports.ts listens 127.0.0.1, off by default; ports.test.ts:8,:22,:29. Known rebinding gap sec-1-06 at ports.ts:55.
- remote-devices-28 | agree | DONE | peers.ts, routes.peers.ts (ownedElsewhere), peers.test.ts and peers.integration.test.ts exist.
- remote-devices-29 | agree | DONE | routes.peers.ts relay for linked sessions; peers.integration.test.ts.
- remote-devices-30 | agree | DONE | move.ts, movecode.ts, handoff.ts; movecode.test.ts:10,18,26; handoff.test.ts:34,50,72.
- remote-devices-31 | agree | DONE | outside.ts MAX_TOKENS=20; OutsideAgents.tsx mounted in CodeAppView.tsx:44; outside.test.ts has many tests.
- remote-devices-32 | agree | MISSING | no guest-link code; the only basis for "cut" is a plan doc non-goal, not in DECISIONS.md, so not DECLINED.
- remote-devices-33 | agree | NEEDS_REAL_ACCOUNT | all cited iOS files exist (CodeTranscript.swift, CodeRowView, CodeReviewView, PullRequestsView, BrowserWatchView, ApprovalCardView, six test files). Needs simulator or device to verify; no remote-session terminal on phone; Android out of scope (DECISIONS Q8).
- remote-devices-34 | agree | DONE | notify.test.ts:58, codenotify.test.ts, ownerphone.ts exist.
- remote-devices-35 | agree | NEEDS_REAL_ACCOUNT | BoathouseWidgets.swift:159 AgentRunLiveActivity; liveactivity plugin; needs APNs and signed device.
- remote-devices-36 | agree | NEEDS_REAL_ACCOUNT | AgentActivityWidget in BoathouseWidgets.swift:181; ActivitySnapshotTests exists; device needed for App Group.
- remote-devices-37 | agree | NEEDS_REAL_ACCOUNT | SpendWidget (line 143) and SubscriptionUsageWidget (151) exist; no widget-specific test.
- remote-devices-38 | agree | NEEDS_REAL_ACCOUNT | HomeWidgets.swift, HomeWidgetViews.swift, HomeWidgetsTests.swift exist.
- remote-devices-39 | agree | NEEDS_REAL_ACCOUNT | ShareViewController.swift and entitlements exist; Boathouse.entitlements has applinks:example.invalid (placeholder).
- remote-devices-40 | agree | DONE | main/notify.ts, notifyDup.test.ts:15 'dueNotes: ready ones go now...'.
- remote-devices-41 | DISAGREE | PARTIAL | devicepanel is iOS Simulator only (simctl/idb in sim.ts; searched android, adb in devicepanel server and renderer: no hits). T3 row covers Android emulators and physical Android devices. DECISIONS Q8 rules out an Android app, not Android emulator driving. Tests use fake simctl output only.
- remote-devices-43 | agree | NEEDS_REAL_ACCOUNT | devicepanel/sources.ts (ssh, cloud, pool kinds) built against fakes (own header comment); sources.test.ts:7,14,27,40,52.
- remote-devices-45 | agree | DONE_UNTESTED | daemon tabs/main.ts:64-65 up and status (serve.ts:101,124); docs/cli.md:20-21. tabs.test.ts has no up or status test (only 'tailscale ip' helper).
- remote-devices-46 | agree | DONE | tabs/thread.ts has list, show, start, send, configure, stop; project.ts, workflow.ts, usage.ts; tabs.test.ts covers project lookup, answers, workflow routes, since. thread start/send not directly tested.
- remote-devices-47 | agree | DONE | misc.ts doctor (37), trace (69), theme (91), feedback (122); tabs.test.ts:86 doctor; tabscli.test.ts:11 trace summary. theme and feedback untested.
- remote-devices-49 | agree | DONE | daemon memprotect.ts used by spawn.ts (deprioritize) and cli.ts:240 (protect); memprotect.test.ts:5,12.
- remote-devices-50 | agree | DONE | keepAwake.ts started at main/index.ts:321; keepAwake.test.ts:5.
- remote-devices-51 | agree | DONE_UNTESTED | packaging/install.sh, homebrew/tabs.rb, winget/Natejly.Tabs.yaml, scripts/package.mjs:118-121 exist; install.sh header and docs/cli.md:9 say unverified and unpublished. No test.
- remote-devices-52 | agree | DONE | UpdateEverything.tsx mounted at Sidebar.tsx:584; updates.test.ts:9,:25; updaterLogic.test.ts.
- remote-devices-53 | agree | DONE | daemon update.ts; update.test.ts:14,19,26 (fast-forward, rollback); sshenv.test.ts:97,106,116; updates.test.ts:25 also offers linked remote servers.
- remote-devices-56 | agree | DONE | providerupdates plugin, SettingsCliUpdates.tsx; providerupdates.test.ts:12 (parse and compare only; the update run itself is untested).
- remote-devices-57 | DISAGREE | PARTIAL | not "single-owner, no policy": server/src/managed.ts reads macOS managed preferences (MDM plist, ManagedByOrganization), settings.ts:272 forces managed values and refuses changes, http.ts:469 GET /api/settings/managed, renderer lib/managed.ts and settingRow.tsx:27,33 show a lock with the organization name; managed.test.ts exists. Missing vs T3: Windows GPO, policy.json file, t3 policy CLI, locked:false defaults, refuse-to-start on bad policy.
- remote-devices-58 | DISAGREE | PARTIAL | the same managed mechanism can pin any registered setting key (for example permission level), but there is no limits schema (max runtime mode, allowed clients, update mode and feed). Not "no package by design" because the lock path exists.
- remote-devices-59 | agree | NO_PACKAGE_BY_DESIGN | searched custom frontend, frontendPath, webRoot, uiRoot in packages and docs: nothing.

## settings-misc

- settings-misc-01 | DISAGREE | DONE_RED | pages/Settings.tsx, lib/nav.ts, nav.test.ts:43 green, but three related guards are in the known-red list: 'core owns every Settings page label...' (settingsPages.test.ts), 'everyday settings are the task pages...' (seamless.test.ts) and 'no owner-facing string names a page that was removed'.
- settings-misc-02 | DISAGREE | DONE_RED | SettingsSearch.tsx, settings-registry.test.ts:25 green, but 'every registry id is marked in the renderer exactly once, and nothing else is' (settingsRegistry.test.ts) is red, which is the guard that search jump targets exist.
- settings-misc-03 | agree | DONE | ProjectDefaults.tsx has scope, Inherit(...) label showing the chain (line 78); projectdefaults.test.ts:5,10,14,20,24.
- settings-misc-04 | agree | DONE | pages/settingRow.tsx:22-34 Reset to default (the evidence path "settingRow.tsx" is under pages/, not components/); Settings.tsx:69-78 Restore defaults; settingsDefaults.test.ts:6 includes "Restore skips Safety".
- settings-misc-05 | agree | DONE | server/src/settings.ts, secrets.ts; settings.test.ts, settingsSync.test.ts, secrets.test.ts exist.
- settings-misc-06 | DISAGREE | PARTIAL | managed settings exist (see remote-devices-57): server/src/managed.ts, managed.test.ts, lock icon with organization name in settingRow.tsx, SettingsAbout.tsx imports useManaged. Not covered: Windows GPO, policy file, capability caps, support link, policy CLI.
- settings-misc-07 | agree | DONE | NotifySettings.tsx, registry coding.notify, notify-how, notify-toast; codenotify.test.ts:42; notifyDup.test.ts.
- settings-misc-08 | agree | DONE | registry appearance.timestamp-format, general.timezone, general.confirm-unpin/archive/delete; confirmDelete wired in Sidebar.tsx:142, confirmUnpin :392, confirmArchive in uiPrefs.ts; display-settings.test.ts:31. Confirm toggles untested.
- settings-misc-09 | agree | DONE | shared/i18n.ts LOCALES (en plus 10 languages and a Dev pseudo-locale); en.json and de.json each have 4995 keys; baseline.json is {}; docs/i18n.md; i18n.test.ts:77.
- settings-misc-11 | agree | DONE | customThemes.ts; customThemes.test.ts:17 'quick mode keeps text readable...'.
- settings-misc-12 | agree | DONE | customThemes.test.ts:44 imports T3 and VS Code files, round-trips export.
- settings-misc-13 | agree | DONE | themes/openvsx.ts; themes.test.ts:71 (fake only).
- settings-misc-15 | agree | DONE | envtheme.ts, registry appearance.environment-themes; themes.test.ts:15; CLI 'tabs theme' untested.
- settings-misc-16 | agree | DONE | themes.test.ts:92 restyle tool.
- settings-misc-17 | agree | DONE | registry chat-width, html-preview-width, text-size; display-settings.test.ts:24. Corner radius deliberately not a setting (BACKLOG-2 line 475, P68).
- settings-misc-18 | agree | DONE | display-settings.test.ts:13.
- settings-misc-19 | agree | DONE | Markdown.tsx:34 lazy remark-math and rehype-katex; mathBlocks.test.ts, katexVersion.test.ts exist.
- settings-misc-20 | DISAGREE | MISSING | "no such card" is false: claude-code/tab/Details.tsx is a ThreadDetailsPanel (header says it follows T3's). What is absent is the chooser for which items show and their order (searched detailsItems, hiddenDetails, detailSections, details order: none). A real gap, not not_applicable.
- settings-misc-21 | agree | DONE | RowLayoutSettings.tsx (coding session rows, mounted in CodeAppView.tsx:38); rowLayoutSettings.test.ts:6.
- settings-misc-22 | agree | DONE_UNTESTED | registry chat.* rows exist; only projectdefaults.test.ts:24 touches response streaming; no test of send shortcut, tool-call filter or large paste.
- settings-misc-23 | agree | DONE | display-settings.test.ts:41; registry chat.screen-reader and screen-reader-title.
- settings-misc-24 | agree | DONE_UNTESTED | CodeDiff.tsx:385-388 reads diffContext, diffColorblind, diffHideTests, diffLayout; WorktreeSettings.tsx:267-288 controls; claude-code/settings.test.ts only lists keys.
- settings-misc-25 | DISAGREE | DONE_RED | SettingsShortcuts.tsx, keybindings.test.ts:16 green; shortcuts.test.ts:30 'every app chord has a description...' is red (known-failing list).
- settings-misc-26 | agree | DONE | registry coding.auto-settle-*, coding.snooze-presets, tools.* MCP rows; lifecycle.test.ts:12.
- settings-misc-27 | agree | DONE | ReposSettings, WorktreeSettings, ProjectDefaults, registry pulls.merge-method; worktreesettings.test.ts, projectdefaults.test.ts. codeSettingsParity.test.ts 'the page shows the settings...' is red (known list), a stale-looking page test.
- settings-misc-28 | agree | DONE | Environments.tsx, SettingsDevices.tsx Tailscale (line 122, 169) and load weights; connection.test.ts, balance.test.ts.
- settings-misc-29 | DISAGREE (test only) | DONE | registry models.reviewer and coding.writer-model, custom providers; the cited providers/caps.loop.test.ts:20 is about PDF attachments, not text generators. Real coverage: claude-code/branchname.test.ts (writerModel). Status stands, citation wrong.
- settings-misc-30 | agree | NEEDS_REAL_ACCOUNT | secrets/providers.ts, SecretProviders.tsx; providers.test.ts:10 uses a fake op.
- settings-misc-31 | agree | NEEDS_REAL_ACCOUNT | SecretSourceInput is used in 10+ screens (AddMcpDialog, UsageSources, SchemaSettings, LaunchEditor, SourceTokens, ToolsPage, GoogleAccounts, issues, WebhookSettings); providers.test.ts:54, refs.test.ts.
- settings-misc-32 | agree | DONE | vault_request; secrettool.test.ts:6,18; desktop vault.test.ts.
- settings-misc-33 | agree | DONE | secretPaste.ts looksPastedKey; secretPaste.test.ts:20.
- settings-misc-34 | agree | DONE | Usage.tsx:205-224 splits cache read, written, uncached and cost by type; range.test.ts, thread.test.ts.
- settings-misc-35 | agree | NO_PACKAGE_BY_DESIGN | usage limits call only CLI status commands (limits.ts, cliLimits.ts); no history scan and no consent dialog (searched consent, usageAccess: none). nativesessions.ts reads native sessions for import, a different feature.
- settings-misc-36 | agree | DONE | usage/limits.ts covers claude, codex, cursor, grok; limits.test.ts:15; usageLimitsText.test.ts.
- settings-misc-37 | DISAGREE | DONE | "none found" is wrong: usage/range.test.ts:79-96 tests price overrides, aliases (cycle refused) and retentionDays; settings.ts:64-65,479 applies priceOverrides via setUsagePrices.
- settings-misc-38 | agree | DONE | usage/quota.ts, sources.ts, UsageSources.tsx; quota.test.ts:20 (fake server).
- settings-misc-39 | agree | DONE | tabs usage command (daemon tabs/usage.ts); tabscli.test.ts:42.
- settings-misc-40 | agree | DONE | health/background.ts PROFILE_SCALE (line 5), pausedFor; host.test.ts 'pausedFor...'; keepAwake.test.ts.
- settings-misc-41 | DISAGREE | DONE | "wtcleanup.ts has no test" is wrong: claude-code/wtlifecycle.test.ts imports and tests matchRule (:17), rulesFor (:29), sweepOld (:38), untrackedOnly, dropFiles and sparse checkout (:52,:59). runCleanup and cleanupTick end to end remain untested.
- settings-misc-43 | agree | DONE | Health.tsx, health/check.test.ts:18,61,115,139, host.test.ts; registry diagnostics.* (process tree, timeline).
- settings-misc-44 | agree | DONE | health/resources.ts; resources.test.ts:21.
- settings-misc-45 | agree | DONE | health/otlp.ts; otlp.test.ts:20 (fake collector).
- settings-misc-46 | agree | NO_PACKAGE_BY_DESIGN | docs/SPEC.md:33 "No telemetry" says so; no analytics sender found in server, desktop, daemon (the only hits were the word Entry).
- settings-misc-47 | agree | NO_PACKAGE_BY_DESIGN | tabs feedback only writes local notes (misc.ts:122, route /api/tabscli/feedback); T3's agent-drafted bug report to T3 does not apply.
- settings-misc-48 | DISAGREE | PARTIAL | dictation, 5-minute cap (dictation.ts MAX_DICTATION_MS), Cmd+D, Esc discard, data-dictate in annotation boxes exist; dictation.test.ts:7. Not found: ranked microphone list, Test microphone, shortcut mode Auto/Hold/Toggle for the in-app dictation (searched voiceMicrophones, Test microphone, micOrder: none).
- settings-misc-49 | agree | PARTIAL | transcriber.ts is OpenAI only plus local whisper and Apple; searched elevenlabs, openrouter, grok voice, deepgram, groq in server, desktop, protocol: only unrelated hits. No connected-environment destination.
- settings-misc-50 | agree | DONE | registry voice.models, device, idle-unload, streaming; whisper.test.ts:92; models.test.ts.
- settings-misc-51 | agree | PARTIAL | only voice.language; no dictionary, silence filter, filler removal, cleanup or Translate (searched dictionar, filler, vocabulary, custom words in transcription, voice plugins: none).
- settings-misc-52 | agree | MISSING | searched rawAudio, raw audio, audio/wav, inputAudio, voice-raw across packages and ios: nothing but unrelated wav helpers and the 16-byte stub at DictationHost.tsx:76. Not DECLINED: DECISIONS answer 2 restores cut features.
- settings-misc-53 | agree | PARTIAL | ReadAloudBar.tsx and lib/readAloud.ts use system voices with word highlight from boundary events; no local model, Grok, OpenRouter or ElevenLabs.
- settings-misc-54 | agree | DONE_UNTESTED | SettingsLabs.tsx exists, registry labs.workflows, labs.mcp-gateway, labs.agent-mcp; nav.test.ts:43 only checks the page is listed; personas.test.ts:8 is about everyday Settings. I rate it DONE_UNTESTED, not DONE.
- settings-misc-55 | DISAGREE | DONE | "none found" is wrong: updates.test.ts:18 'the About line names each outcome', notices.test.ts (license list); SettingsAbout.tsx has Version, Check for updates, track, tabs command, Database space (Reclaim), licenses.
- settings-misc-56 | agree | DONE_UNTESTED | ArchivedSessions.tsx has search, Unarchive and Delete; no test (only a guard baseline lists the file).

## Wrong or weak points in the other agent's table

1. Managed policy (remote-devices-57, -58, settings-misc-06) was called not_applicable, but MDM-locked settings are built (server/src/managed.ts and tests).
2. settings-misc-20 claims "no such card" but a Details panel exists; the item chooser is the real gap.
3. Three "no test" claims are wrong (settings-misc-37, -41, -55).
4. Rows 01, 02, 25 cite a green test while a closely related guard is in the known-red list.
5. remote-devices-41 and settings-misc-48 are overstated as DONE.
6. settings-misc-29 cites a test about PDFs.
