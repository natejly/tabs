# T3 drift audit: terminal and desktop chunk (42 commits, 2026-12-19 to 2026-12-20)

Tabs read at build 68a506a21. Paths are under packages/desktop/src (D), packages/server/src (S).

Commits read: 42. Internal only: 3 (8aece5f21e preload bundle CI check, c85eed6937 dev launcher env script, 0444621971 Graphviz test plus link-code reshuffle).
Items: 15. By status: SAME_BUG 3, NEW_GAP 2, COVERED 1, PLANNED 0, NOT_APPLICABLE 9.

## Items

1. [SAME_BUG, medium] 33b8f11731 540ca82c80 4f3eb66d4e d50e17d4cb 2719012a22 4709c22d70 b4fc3210fb ed1bbb508a cf41a802fe e40e7def8a b6d017c9ad dcbac32c38 e8a66f3993 cb6e605b09 388327cc29 e42ac9a633 d87c8b5e07 277fd0ff1b 2ce0dfc3ba d56b975a14
   Change: terminal links keep file paths that contain spaces whole (my dir/a.cc:2, /Users/dev/My App/main.c:7, C:\Users\Jo Ann\Program.cs(3,5), PHP, Raku, valgrind, groff, SWIG, hadolint and so on), with the shorter bare path as a fallback. Twenty per-tool commits of one idea.
   Evidence: Tabs D/renderer/src/plugins/coding/termLinks.ts:6-7 allows only shell-escaped spaces (`\ `) in a name; plain spaces end the match. For `/Users/dev/My App/main.c:7` the match starts at `App/main.c:7` (lines 24-33), is kept as a relative path, and absPath (lines 38-47) joins it to the cwd, so it opens the wrong file or none. For `my dir/a.cc:2` only `dir/a.cc:2` is linked. Only the Python `File "..."` form (PY_RE line 8) handles spaces. Used by TermView.tsx:211 and TermPane.tsx:9.
   Proposal: in findLinks, try a spaced candidate first: a leading path (absolute, ~, ./) up to `:line` or `(line,col)` followed by a diagnostic tail, plus the terminal cwd prefix when it contains spaces; check the file exists before linking and keep the bare path as fallback. Cover the common tools first (gcc/clang, tsc, bash, PHP, Python tracebacks, MSVC and C#), not all twenty.

2. [NOT_APPLICABLE, low] 4aa93ac1e7
   Change: Ctrl+backquote sends NUL instead of the stray CSI 96;5u from Ghostty's encoder.
   Evidence: search of Tabs 'ghostty' in packages/*/src and package.json gives no hit; Tabs terminals use xterm.js (TermView.tsx:31, 163).
   Proposal: none.

3. [NOT_APPLICABLE, low] 024556d14f 4b93d067eb
   Change: faster Ghostty row and styled-run decoding from WASM.
   Evidence: same 'ghostty' search, no hit; xterm.js with the WebGL addon is the renderer (TermView.tsx:213-214).
   Proposal: none.

4. [COVERED, low] e4a6a950fe 72072d40a1
   Change: skip tool-pattern and URL scans when the line lacks their marker text; reuse hover link scans between pointer moves.
   Evidence: Tabs findLinks is one URL regex, one Python regex and one file regex per line (termLinks.ts:13-35), run from xterm's per-line link provider (TermView.tsx:211), which xterm caches per hover. No long list of tool patterns exists to gate. Revisit if item 1 adds many patterns.
   Proposal: when adding spaced-path patterns, gate each on a cheap literal check.

5. [SAME_BUG, low] 56a56d7a27
   Change: a late download-progress event no longer overwrites a `downloaded` update state; progress and download-lost updates run under one lock.
   Evidence: Tabs D/main/updaterLogic.ts:42 maps `download-progress` to phase `downloading` from any state, and updater.ts:45 applies it with no guard, so a stray progress event after `update-downloaded` (phase `ready`, line 43) flips the UI back to downloading and hides Restart. Also downloadUpdate (updater.ts:69-72) has no cancellation token.
   Proposal: in reduce, ignore `download-progress` when phase is `ready`; pass a CancellationToken to downloadUpdate if a channel switch can overlap a download.

6. [NOT_APPLICABLE, low] 8eedb4a3f6 1932d15cd5
   Change: cancel update downloads and skip preparing an update when a remote update request is cancelled.
   Evidence: search 'remote update|preparedUpdate' in D and S src finds no update-request protocol (only a git test string); Tabs updates are started locally by the owner (updater.ts, ipc.ts:165).
   Proposal: none.

7. [NOT_APPLICABLE, low] f26700c9bf
   Change: backend onReady serialized with stop and finalize in T3's DesktopBackendManager.
   Evidence: search 'desiredRunning|stopRequested|onReady' in D/main returns nothing; Tabs starts the server through server.ts, daemon.ts and workspaceMain.ts without a run-state machine.
   Proposal: none.

8. [NOT_APPLICABLE, low] 1c38fde200 33f31efe2a
   Change: a stalled settings restart can be ended by quit or signals; before-quit is ignored while a Linux dpkg update install runs.
   Evidence: Tabs has no feature-flag restart ('FEATURE_FLAGS' not in D/main). Signals already go through a normal quit (D/main/index.ts:353-354) and a 10 s quit timer exists (350). The install race is Linux dpkg only; Tabs' linux target is `dir` (electron-builder.config.mjs:66), so no installable Linux update.
   Proposal: none.

9. [NOT_APPLICABLE, low] 736c11c92f
   Change: legacy local-storage merge keeps up to 100 stashed prompts (was 20).
   Evidence: search 'legacyLocalStorage' in D src finds nothing (no import of old browser storage). Tabs' own composer stash already holds 100 (D/renderer/src/lib/composerStash.ts:5, STASH_MAX = 100).
   Proposal: none.

10. [NOT_APPLICABLE, low] beb79fddbf
    Change: faster Niri KDL config tokenizer for SnapShot.
    Evidence: search 'niri' and 'kdl' in packages/desktop/src finds nothing; Tabs SnapShot (D/main/snapShot.ts) is macOS only.
    Proposal: none.

11. [NOT_APPLICABLE, low] 0d8263b4dc 642780fefb
    Change: paste Windows screenshots under WSLg; WSL terminals unset SHELL so they open the user's shell.
    Evidence: search 'wsl.exe|WSL_DISTRO|WSL_INTEROP|wslg' (case-insensitive) in packages/*/src has no hit. Tabs' shell choice already falls back from $SHELL to zsh, bash, sh (S/plugins/claude-code/shell.ts:111-115).
    Proposal: none.

12. [SAME_BUG, medium] f108796404
    Change: Bot browser typing into contenteditable editors inside hidden cross-origin iframes works because focus emulation is also set on each iframe's debugger session (and newly attached frames).
    Evidence: Tabs sets Emulation.setFocusEmulationEnabled only on the top-level wc (D/main/botRelayShim.ts:401). Search 'attachedToTarget|setAutoAttach' in D and S src finds no frame-session tracking. The snapshot offers elements "(in iframe ...)" (S/plugins/boathouse-browser/session.ts:297) and typeInto (session.ts:496-503) does DOM.focus then Input.insertText on the top-level session with no editing-host handling, so in a hidden tab an out-of-process iframe editor never gets focus and the text is lost. This is read from code, not run.
    Proposal: track iframe sessions, apply focus emulation to them, and on replace select the editing host's contents; test with a hidden tab and a rich-text iframe.

13. [NOT_APPLICABLE, low] 1c9d987750
    Change: telemetry opt-out from the login shell is honoured on first restart.
    Evidence: search 'telemetry|analytics' in D/main/index.ts and S src finds no analytics service (hits are rag.ts eval and a forge file only).
    Proposal: none.

14. [NEW_GAP, low] fa1236bb44
    Change: SnapShot accessibility tree drops bounds for elements Chromium reports as 1 point slivers on a scroll edge.
    Evidence: Tabs' helper (D/native/snap/main.swift) reads only window bounds (line 18) and returns text; per-element bounds do not exist, so nothing to fix yet.
    Proposal: only if SnapShot later returns element bounds, copy the sliver filter.

15. [NEW_GAP, low] 84f3cbc994
    Change: inline data: favicons with wrapped base64, whitespace or a #fragment are captured.
    Evidence: Tabs faviconSourceOk and firstFavicon accept only http(s) (D/main/favicon.ts:13-17), so a page whose only icon is a data: URL gets no favicon at all.
    Proposal: accept data:image URLs, strip whitespace and the fragment, validate base64 and the 64 KB cap (favicon.ts:19-22), and store the result in the origin cache (web.ts:295-305).
