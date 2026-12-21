# Independent check: T3 drift chunk terminal-desktop (15 items)

Checked at Tabs build 68a506a21 (read through git objects only) against the T3 commits in refs/t3code.

## Verdicts

1. Spaced terminal file paths (20 commits): agree, SAME_BUG. termLinks.ts NAME (line 6) allows only backslash-escaped spaces. For `/Users/dev/My App/main.c:7` the global FILE_RE fails at index 0, then matches `App/main.c:7` (preceded by a space, so not skipped as a token tail). absPath joins that relative path to the terminal cwd, so the link opens the wrong file or none. The Python `File "..."` form (PY_RE) handles spaces. No other Tabs link code exists. Value medium, the largest cluster in the chunk.
2. Ctrl+backquote CSI 96;5u (4aa93ac1e7): agree, NOT_APPLICABLE. 'ghostty' appears in Tabs only in a comment in termLinks.ts line 1. Terminals are xterm.js. Not checked: whether xterm.js sends NUL for Ctrl+backquote.
3. Ghostty row and run decoding perf: agree, NOT_APPLICABLE. Same search, no Ghostty WASM in Tabs.
4. Skip scans and reuse hover scans: agree, COVERED in the sense that nothing is needed. findLinks is three regexes, with no tool-pattern list to gate. The hover-scan cache is a perf item with no Tabs equivalent; value is nil unless item 1 adds many patterns.
5. Late download-progress overwrites downloaded state: agree, SAME_BUG but latent. updaterLogic.ts:42 sets phase 'downloading' unconditionally, and updater.ts:44-45 publishes every event, so a progress event after update-downloaded would turn 'ready' back into 'downloading' and hide Restart. There is no state mutex or guard. electron-updater emits events in order, so a stray event is rare. The fix is one line: ignore download-progress when phase is 'ready'. The "download-lost" half has no Tabs equivalent (no recheck of the downloaded file).
6. Cancel update downloads for remote requests: agree, NOT_APPLICABLE. No remote update protocol exists. Updates are started locally (updater.ts, menu or IPC).
7. Backend onReady vs stop serialization: agree, NOT_APPLICABLE. No desiredRunning, stopRequested or onReady state machine in desktop main.
8. Quit and signals vs stalled restart; before-quit during dpkg install: agree, NOT_APPLICABLE. No feature-flag restart exists. index.ts:345-354 already routes SIGTERM and SIGINT through a normal quit with a 10 s timer. Linux target is 'dir' only (electron-builder.config.mjs:66), so there is no dpkg update path.
9. Legacy local-storage merge keeps 100 stashed prompts: agree, NOT_APPLICABLE. No legacy merge exists. Tabs STASH_MAX is already 100 (composerStash.ts:5).
10. Niri KDL tokenizer: agree, NOT_APPLICABLE. No niri or kdl in Tabs, and snap/main.swift is macOS only.
11. WSLg screenshot paste and WSL shell: agree, NOT_APPLICABLE. No WSL code in packages or ios. The build targets are mac (dmg, zip, dir) and Linux dir; there is no Windows target. Shell choice is loginShell() in shell.ts:111-115.
12. Bot browser typing into contenteditable in hidden cross-origin iframes: disagree with SAME_BUG, call it NEW_GAP. The cited focus-emulation code exists (botRelayShim.ts:401, top-level wc only), but Tabs does not reach the bug path. The shim rejects Target.setAutoAttach (botRelayShim.test.ts:60). The snapshot (session.ts:281-305) asks each frame for its AX tree through the top-level session. A cross-process frame fails that call and is counted "unread", so its controls never get a ref and cannot be typed into. For same-process iframes, typeInto (session.ts:496-503) works through the top session, which has focus emulation. So there is no hidden-focus bug in the typing path. The real gap is that out-of-process iframe editors are unreachable. Tabs would need frame-session auto-attach in the relay, focus emulation on each frame session, and typeInto using that session. Value medium-low; this covers embedded chat widgets and rich-text iframes.
13. Login-shell telemetry setting on first restart: agree, NOT_APPLICABLE. Tabs has no product analytics service and no login-shell environment discovery. Search for posthog, analytics, DO_NOT_TRACK and T3CODE_TELEMETRY finds only rag.ts, codex-cli/cli.ts and unrelated iOS and e2e hits. Tabs' "telemetry" setting is OTLP export that the user configures (DiagnosticsOtlp.tsx) and is unrelated.
14. SnapShot accessibility bounds slivers: partly disagree. The label NEW_GAP is defensible only as "Tabs has no per-element bounds in SnapShots". Tabs SnapShot text is a title, value and description line per element (native/snap/main.swift), with no bounds, so the sliver bug cannot occur. The fix itself needs nothing. Keep NEW_GAP at low value, as a feature absence rather than a bug.
15. Inline data: favicons with wrapped base64 or fragments: agree, NEW_GAP. favicon.ts:13-16 refuses everything except http(s) sources, and firstFavicon only takes http(s). webPageIcon (web.ts:392+) ranks link, manifest and favicon.ico candidates through fetchFavicon, so a page whose only icon is a data: URL gets no icon (a letter tile). T3's fix parses the data URL itself (strip whitespace, parameter spaces and fragment, check base64 and size). Tabs would need a decoder path ahead of the http fetch, with the 64 KB cap (FAVICON_MAX).

## Missed commits

None of the chunk's 42 commits was left out that matters to users:
- 0444621971 is a test-only change.
- 8aece5f21e (preload bundle check env) is build tooling.
- c85eed6937 (dev app reopened by a t3code-dev:// link keeps its user data dir) is developer-only. Tabs registers boathouse and grokbot-clone schemes (index.ts:251), but this fix is dev-mode only.
