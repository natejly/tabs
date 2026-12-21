# Tabs parity backlog 2 (build list after DECISIONS.md)

Generated 2026-12-19 from PARITY-BACKLOG.md, DECISIONS.md, AUDIT-BACKLOG.md section 3, protocols/PROTOCOLS.md and the row evidence in t3/*.verified.md and chrome/*.verified.md, with code claims checked in wt-graph (origin/build). This file adds P82 and up, resolves the conflict notes of P01-P81, gives the dependency table and ends with the ordered JSON build list.

## 0. Read this first

- **Gate order.** Land #1512, #1513, #1517, #1518, #1519 first (answer 1), then the fix/base-green branches, then S1, then G1 (stacked on S1). Packages with no gate and no dependency (the first ones in the JSON) can start while S1 and G1 are being built; everything else waits for its named gates. The JSON order is the value order after dependencies; gates are not re-ordered into it because all gates land before the gated packages start.
- **Counts.** 51 new packages (P82-P132) and P05 split into three L packages (P05a-c): 134 packages in all. P80 is fully covered by MCP-APPS and is left out of the JSON (133 build items); its coding-session remainder is the new P110. No other package is fully covered elsewhere; 18 packages are partly covered (the `covered` field).
- **P76 is not covered by A36.** A36 only keys the /hooks limiter on the last hop and cuts audit volume (automation-jobs-04, 15, plugins-mcp-V2, V3). P76 builds templating, HMAC, filters, dedupe, coalescing and a delivery log, none of which A36 touches. P76 stays in full; only its rate limit is A36's, and A36 lands first.
- **P80** (composer-chat-60, browser-preview-54, automation-60) is covered by MCP-APPS for Bot MCP servers in chat and the Stage panel. What remains, MCP Apps inside Claude Code and Codex sessions (PROTOCOLS MCPAPPS-2), is P110.
- **Path corrections to PARITY-BACKLOG.md section 2** (checked in wt-graph): coding sessions live in `packages/server/src/plugins/claude-code/` (git.ts, routes.git.ts, routes.sessions.ts, shell.ts, term*.ts, forge/); `plugins/code` is the Bot code-runner sandbox, so every "plugins/code" in section 2 means plugins/claude-code. The browser toolbar is `components/WebToolbar.tsx` with `Omnibox.tsx`, `AddressBar.tsx`, `AddressSuggest.tsx` (there is no BrowserToolbar). The diff view is `plugins/claude-code/CodeDiff.tsx`; the files view is `plugins/claude-code/tab/Files.tsx`; the file viewer is `plugins/docs/FileViewer.tsx`. The settings registry is `packages/protocol/src/settings-registry.ts`; settings pages are `pages/Settings*.tsx`. `plugins/pulls`, `plugins/workflows`, `plugins/bookmarks` and `plugins/devicepanel` do not exist yet. The forge adapters for GitLab, Bitbucket, Azure DevOps and Forgejo and a `fakeforge` already exist in `plugins/claude-code/forge/`, so P04/P29/P30/P79 start from them.
- **Rows with no package, on purpose.** git-review-25 and providers-44 (push-hook approval: hooks are off, nothing to approve). settings-misc-54 (Labs page) is part of S1. The System theme option of settings-misc-10 is part of G1; P127 builds the rest of that row.
- **Restored from git, not written fresh.** ACP and OpenCode engines (P99), Cursor SDK engine (P101): `git show faadcdfcc^:<path>` (acp-engine, opencode, cursor-engine, fakeacp.mjs, fakesdk.mjs, `@cursor/sdk` 1.4.1; `cutengines.test.ts` GONE list changes on purpose). Voice (P123-P126): tag `archive/voice-2026-11-26`, paths listed in docs/archive/voice.md.

## 1. New packages

Same fields as section 2 of PARITY-BACKLOG.md. "Owner-decision conflict" here names the DECISIONS item that settles an earlier cut.

### 1a. P05 split (P05 was XL)

P05 (rows remote-devices-33, git-review-58) becomes P05a, P05b, P05c. Android stays out of scope (Q8, reversible). Verify in the iOS Simulator against a throwaway server.

### P05a iOS coding: session transcript, per-call approval cards, composer

- Rows (1): remote-devices-33 (part)
- Build: First L slice of P05 (XL). SwiftUI coding session screen: transcript with tool rows, per-call approval cards (reuse the approval protocol the Bot chat already uses), send and steer, model chip. Verify in the iOS Simulator against a throwaway server (DECISIONS Q8). Android stays out of scope.
- Touches: ios/Boathouse (Views/Chat, App), ios/BoathouseKit; no server change expected
- Effort L | verify mixed | value high | core yes | depends on: none
- Owner-decision conflict: none

### P05b iOS coding: diff and file review

- Rows (1): remote-devices-33 (part)
- Build: Second slice: Diff scope picker, file list and patch view, Files read view, inline-comment send. Uses the existing code routes (routes.git.ts, routes.review.ts).
- Touches: ios/Boathouse (new Views/Code), ios/BoathouseKit
- Effort L | verify mixed | value high | core yes | depends on: P05a
- Owner-decision conflict: none

### P05c iOS coding: PR list and read-only browser tab view

- Rows (2): remote-devices-33 (part), git-review-58
- Build: Third slice: PR list and PR detail (needs P30 for the PR data), and a read-only stream of the Bot and owner browser tab. Android is out of scope.
- Touches: ios/Boathouse, ios/BoathouseKit, packages/protocol (shared types only)
- Effort L | verify mixed | value high | core yes | depends on: P05a, P30
- Owner-decision conflict: none

### 1b. P82-P132

Workflows (P82-P86), browser and Chrome (P87-P98), engines and coding surfaces (P99-P110), composer, viewers and sidebar (P111-P115), quota, secrets, diagnostics, daemon, terminal and devices (P116-P122), voice (P123-P126), themes (P127-P129), interface language (P130-P132, last).

### P82 Durable workflow runtime (Labs, off by default)

- Rows (2): automation-01, automation-02
- Build: Journaled TypeScript workflows: files in a watched folder under the Tabs data root, a step/agent/ask/wait/sleep/invoke/onEnd API, journal in SQLite so a run replays to where it stopped after a restart, (name, version) pairs so a new version deploys beside unfinished runs, hot reload that keeps the last good file. Agent steps reuse mission step runners and the typed returns from P71. New plugin `workflows`; the feature flag is a row on the S1 Labs page, default off, runs pause while off. Fake agents in tests.
- Touches: packages/server/src/plugins/workflows (new), reuse plugins/missions/runner.ts and plugins/recovery/journal.ts; packages/protocol; Labs row in settings-registry.ts
- Effort L | verify fake_only | value low | core no | depends on: P71
- Owner-decision conflict: DECISIONS answer 2 overrides "missions cover the need" and "Labs behind Dev mode": build, behind a Labs flag.

### P83 Workflow signals, durable store and concurrency pools

- Rows (2): automation-06, automation-07
- Build: `wait` on a signal addressed by run or channel with early signals buffered, `signalAll`, a durable key-value store with get/set/delete/update/entries/transaction, `concurrency: N` per workflow and named `within(pool, {limit})` sections with FIFO Queued state. Reachable from the Bot tool set and the CLI (P64).
- Touches: packages/server/src/plugins/workflows (new, same plugin as P82)
- Effort M | verify live | value low | core no | depends on: P82
- Owner-decision conflict: none

### P84 Workflows page, definitions editor and authoring skill

- Rows (3): automation-10, automation-11, automation-14
- Build: Labs page "Workflows": Needs you / All runs with filters, J/K/number/R/L/O/slash keys and a run side pane with Resume and Cancel; Definitions list and editor that validates on save and shows load errors by file and line; a shipped authoring skill (SKILL.md) in the package store plus an eval that loads model-written files into the real engine. Needs-you items also arrive in the Bot chat as cards (the Inbox stays removed as a data model; this page is a view over the same cards).
- Touches: packages/desktop/src/renderer/src/plugins/workflows (new), pages (Labs), packages/server/src/plugins/workflows, plugins/packages (skill)
- Effort L | verify live | value low | core no | depends on: P82, P83
- Owner-decision conflict: DECISIONS answer 2 reverses the Inbox removal for this page only; chat cards remain the delivery path.

### P85 Claude native workflow display and stop

- Rows (1): automation-39
- Build: When a Claude Code session starts a workflow, show a "Workflow started" block, group its agents under one row, let the owner read the script and offer "Stop entire workflow" without stopping the session.
- Touches: packages/desktop/src/renderer/src/plugins/claude-code/tab (Transcript.tsx, AgentsRunning.tsx), packages/server/src/plugins/claude-code (event rows, stop route)
- Effort S | verify live | value low | core no | depends on: none
- Owner-decision conflict: none

### P86 MCP gateway and agent-added MCP servers (Labs, off by default)

- Rows (2): automation-55, automation-57
- Build: Two switches on the S1 Labs page, both off. Gateway: Tabs signs in to HTTP MCP servers itself (MCP-OAUTH) and exposes them to agents through a loopback `/mcp/up/<name>` route so a token never lands in an agent config; owner token, Origin and Host checks, per-token rate limit. Agent-added servers: `mcp_servers_read` and `mcp_server_update` tools that propose an add, replace or remove; the change always raises an owner approval card, secrets only via a request_secret card, stdio servers keep the existing sandbox and owner-only write path (the card is the owner action). Fake OAuth server in tests.
- Touches: packages/server/src/plugins/mcp (servers.ts, new gateway.ts), plugins/claude-code/browsermcp.ts, desktop Labs page
- Effort L | verify needs_account | value low | core no | depends on: P27
- Owner-decision conflict: DECISIONS: ships off by default behind an explicit owner setting and the existing approval gates; agents never write stdio servers without the owner card.

### P87 Browser profiles, Private windows and a second window

- Rows (2): browser-preview-16, chrome-behavior-001
- Build: Built-in Default and Private (cleared on quit) plus named profiles (T3 allows 24) with separate cookies and storage on their own partitions: extend isWebPartition/guardWebAttach in main/webGuard.ts, a profile picker in the new-tab menu, a profile badge on a tab not on Default, a tab keeps its profile for life. Private and "New window" open a second app window using the popout window plumbing from P63. Bot browsing and Bot hand-off stay on the Default profile; a hand-off from another profile is refused with a clear message. Settings page lists, renames, sets default, clears cookies and removes a profile.
- Touches: packages/desktop/src/main (webGuard.ts, web.ts, window.ts, popout.ts), renderer BrowserStrip.tsx, WebTab.tsx, Browser settings page, plugins/chromeimport (import into a chosen profile)
- Effort L | verify live | value medium | core no | depends on: P63
- Owner-decision conflict: The "single app window by design (cb-001)" decision is reversed by DECISIONS answer 2 (match T3 fully).

### P88 Bot browser downloads, file pickers and page dialogs

- Rows (1): browser-preview-44
- Build: Replace "a Bot session cancels every download" (main/web.ts) with an owner approval card per download (file name, host, size), saved into a Bot downloads folder; a `downloads` read tool lists completed downloads with path and size; the browser status reports a pending alert/confirm/prompt and an open file chooser; a `dialog` action answers them; an `upload` action answers the file chooser with absolute paths the Bot may read. HTTP sign-in prompts stay owner-only (Bot can only dismiss).
- Touches: packages/server/src/plugins/boathouse-browser (tool.ts, session.ts, policy.ts), packages/desktop/src/main (web.ts, downloads.ts, botRelayShim.ts), packages/protocol/src/botRelay.ts
- Effort M | verify live | value medium | core yes | depends on: P52
- Owner-decision conflict: DECISIONS answer 4 (Q4): allowed with an owner-visible approval card per download and a completed-downloads list the Bot can read.

### P89 Floating preview over chat

- Rows (1): browser-preview-32
- Build: A toolbar button floats a browser tab over the chat as a draggable, resizable mini player (default 320 px, min 240x150, keeps clear of the composer) with dock-back and close; setting "Auto-show floating preview" for tabs a Bot opens, default off, and closing the Stage floats its browser tab when on.
- Touches: packages/desktop/src/renderer/src/components (Stage.tsx, BotWebHost.tsx, new FloatingPreview.tsx)
- Effort M | verify live | value low | core no | depends on: none
- Owner-decision conflict: The floating preview was cut for the chat + Stage shell; DECISIONS answer 2 reverses it, with the S1 switch default off so the shell is unchanged unless chosen.

### P90 Browser screen recording (owner and Bot)

- Rows (2): browser-preview-35, browser-preview-46
- Build: Owner: shift-click the camera to record the tab to MP4 (WebM fallback) at 30 or 60 fps (setting), optional key and mouse overlays with password fields excluded, file attachable to chat. Bot: `recording_start` / `recording_stop` tools return a local path (max 50 MiB) with a gliding cursor drawn over click targets. Capture through the existing capture path from P56.
- Touches: packages/desktop/src/renderer (WebTab.tsx recorder), packages/server/src/plugins/boathouse-browser (tool.ts), plugins/capture
- Effort L | verify live | value low | core no | depends on: P56
- Owner-decision conflict: none

### P91 Annotation extras: live style tweaks and voice notes

- Rows (2): browser-preview-38, browser-preview-39
- Build: With elements selected in the annotation editor, an expandable panel edits font, size, weight, colours, opacity, radius, border, size, padding, margin and gap live on the page and sends each change to the Bot as property, previous and new value. The comment box gets a mic button that uses the dictation shortcut from P123.
- Touches: packages/desktop/src/renderer/src/components (PickOverlay.tsx, annotation overlay from P62), packages/server/src/plugins/boathouse-browser
- Effort M | verify live | value low | core no | depends on: P123, P62
- Owner-decision conflict: Voice was cut 2026-11-26; DECISIONS answer 2 restores it (P123).

### P92 Draw on attached images

- Rows (1): composer-chat-32
- Build: Freehand, arrow and text labels in five colours on an attached image or one open in the image viewer before sending; reuse the annotation canvas from P62.
- Touches: packages/desktop/src/renderer/src/components (Composer.tsx attachment chip, plugins/claude-code/tab/Lightbox.tsx, annotation canvas)
- Effort M | verify live | value low | core no | depends on: P62
- Owner-decision conflict: none

### P93 Preview tunnel, port forwarding and terminal-opened pages

- Rows (3): browser-preview-20, browser-preview-51, browser-preview-52
- Build: Route `localhost` of a remote environment to the desktop browser over a tunnel with a "this computer / environment" move menu, a port forwarder (Servers list and palette) for any remote port, and a `BROWSER` shim so a page a command opens in a Linux or remote terminal becomes a tab. Built against fake machines and a fake tunnel; labelled unverified. Off by default; host setting can turn it off.
- Touches: packages/server/src/plugins/devices (tunnel), packages/daemon/src (cli.ts shim), plugins/claude-code/term*.ts, desktop Servers popover
- Effort M | verify fake_only | value low | core no | depends on: P57, P64
- Owner-decision conflict: DECISIONS answer 3: tunnels and port forwarding are built against fakes, off by default, labelled unverified.

### P94 Bookmarks: star, bar, menu and manager

- Rows (8): chrome-behavior-031, chrome-behavior-076, chrome-behavior-113, chrome-visual-091, chrome-visual-092, chrome-visual-093, chrome-visual-094, chrome-visual-095
- Build: Own bookmark store in a new plugin (folders, Bookmarks bar, Other bookmarks, SQLite) that imports Chrome bookmarks once from main/chromeOwner.ts; omnibox star and Cmd+D dialog (name, folder, Done/Remove); Bookmarks menu in the menu bar; bar under the toolbar with Cmd+Shift+B toggle, buttons, separator, overflow chevron and hover per Chrome metrics; a manager page; bookmarks appear in omnibox suggestions. Favorites in the sidebar and on the new-tab page stay separate.
- Touches: packages/server/src/plugins/bookmarks (new), packages/desktop/src/renderer (WebToolbar.tsx, AddressBar.tsx, new BookmarksBar.tsx, manager page), main/menuLogic.ts, main/chromeOwner.ts
- Effort L | verify live | value medium | core no | depends on: P67, P69
- Owner-decision conflict: DECISIONS Q7: bookmarks (star, bar, menu) are built Chrome-style; Favorites stay and are separate.

### P95 User tab groups

- Rows (9): chrome-behavior-050, chrome-visual-047, chrome-visual-048, chrome-visual-049, chrome-visual-050, chrome-visual-051, chrome-visual-052, chrome-visual-053, chrome-visual-054
- Build: Owner-made coloured, nameable, collapsible groups in the strip: header chip (named and untitled), nine colours, underline, active tab in group, group spacing, collapsed state, editor bubble (name, colour, new tab in group, ungroup, close group), "Add tab to new group / existing group" in the tab menu, drag in and out, persisted per Bot. Bot-grouping chips (groupTabs) and split pairs stay; user groups nest inside a Bot cluster.
- Touches: packages/desktop/src/renderer (BrowserStrip.tsx, lib/browserTabs.ts, browserstrip.css, new GroupBubble.tsx)
- Effort L | verify live | value low | core no | depends on: P47, P49, P67
- Owner-decision conflict: DECISIONS Q7: user tab groups are built Chrome-style.

### P96 Pinned tabs in the strip

- Rows (3): chrome-behavior-038, chrome-visual-013, chrome-visual-029
- Build: "Pin tab" keeps a favicon-only 64 px tab first in the strip (width, contents, no close button, kept across restarts, survives "Close others"). "Pin to sidebar" (lib/pinnedSites.ts) stays as a second action.
- Touches: packages/desktop/src/renderer (BrowserStrip.tsx, lib/browserTabs.ts, lib/pinnedSites.ts)
- Effort M | verify live | value low | core no | depends on: P67
- Owner-decision conflict: "Pinned sites live in the sidebar rail by owner design" is superseded by DECISIONS answer 2; both pin kinds coexist.

### P97 Context-sensitive Chrome chords

- Rows (5): chrome-behavior-002, chrome-behavior-004, chrome-behavior-005, chrome-behavior-007, chrome-behavior-011
- Build: When a web tab has focus Chrome's meaning wins: Cmd+W closes the tab and the last tab closes the window (Cmd+Shift+W stays Close Window elsewhere), Ctrl+PageUp/PageDown and Cmd+Opt+Left/Right switch tabs, Cmd+1..8 and Cmd+9 jump to tab N and the last tab, Cmd+Shift+A opens tab search, Cmd+Left/Right go back and forward. Everywhere else the app meaning stays (Cmd+W chat, Cmd+1-9 Bots, Cmd+Shift+A approvals, Cmd+Left/Right tabs). One source: packages/desktop/src/shared/appChords.ts gets a focus-scoped table read by main/web.ts before-input-event, Stage.tsx and the menu; the cheat sheet shows the active meaning.
- Touches: packages/desktop/src/shared/appChords.ts, main/web.ts, main/appKeys.ts, main/menuLogic.ts, renderer Stage.tsx, lib/shortcuts.ts, packages/protocol/src/shortcuts.ts
- Effort M | verify live | value medium | core no | depends on: P18
- Owner-decision conflict: DECISIONS: built as context-sensitive chords, not as global rebinds.

### P98 Certificate interstitial: investigate electron#55799, build only if safe

- Rows (1): chrome-behavior-105
- Build: One-day spike on Electron 45.3.4: can a certificate-error handler answer asynchronously (deferred callback) without the use-after-free, or can the same screen be built from did-fail-load plus a per-host verify procedure? If a safe path exists, build the Chrome interstitial (error code, Advanced, Proceed per host for the session, thisisunsafe) and update certErrorGuard.test.ts on purpose; if not, write down why and change nothing.
- Touches: packages/desktop/src/main/web.ts, main/certErrorGuard.test.ts, renderer fail overlay (WebTab.tsx)
- Effort S | verify live | value low | core no | depends on: none
- Owner-decision conflict: DECISIONS: investigate first; build only if a safe path exists, otherwise report why not.

### P99 ACP engine and registry (OpenCode, and the long tail)

- Rows (1): providers-01
- Build: Restore `plugins/acp-engine` from faadcdfcc^ (rpc, registry with fixture, perm, query, fakeacp.mjs) on the CodeEngine interface in claude-code/engines.ts: ACP v1 first with v2 handlers beside it, registry installs only by exact-version npx/uvx with SHA-256, permissions answered by the session mode, `enforcesAsk: false` stated on the start card (every shell asks until the owner trusts it). Add the engine id to CODE_ENGINES and update cutengines.test.ts on purpose. OpenCode runs through this engine. Off by default, tests against the fake agent only; settings page lists registry agents and is labelled unverified.
- Touches: packages/server/src/plugins/acp-engine (restore), plugins/builtin.ts, plugins/claude-code/engines.ts, packages/protocol/src/index.ts (CODE_ENGINES), plugins/cutengines.test.ts, desktop plugins/acp-engine (restore AcpSettings.tsx)
- Effort L | verify fake_only | value medium | core yes | depends on: none
- Owner-decision conflict: DECISIONS answer 2 overrides the OpenCode/ACP cut and the cutengines.test.ts guard.

### P100 ACP vendor profiles: Antigravity, Pi, Kiro, Muse, fx

- Rows (5): providers-22, providers-24, providers-25, providers-26, providers-27
- Build: Per-vendor profiles on the P99 engine against fake agents: Antigravity sign-in methods and models, Pi extension dialogs and launch-arg rejection, Kiro agent selector and Supervised/Full-access only, Muse login and modes, fx backend groups in the model picker. Each is off by default and labelled "unverified" in Settings and the PR.
- Touches: packages/server/src/plugins/acp-engine (profiles/*), desktop plugins/acp-engine, model picker groups (plugins/claude-code/tab/ModelChip.tsx)
- Effort L | verify fake_only | value low | core no | depends on: P99
- Owner-decision conflict: DECISIONS answer 3: account-gated engines are built against fakes, off, unverified.

### P101 Cursor SDK engine (Grok Build)

- Rows (1): providers-21
- Build: Restore `plugins/cursor-engine` from faadcdfcc^ with `@cursor/sdk` 1.4.1 and fakesdk.mjs: streaming, image attachments, mid-turn steering, checkpoint rewind, read-only task subagents, sandbox in restricted modes. Sits beside the cursor-cli and grok-cli wrappers. Update cutengines.test.ts.
- Touches: packages/server/src/plugins/cursor-engine (restore), packages/server/package.json, plugins/builtin.ts, desktop plugins/cursor-engine (restore)
- Effort L | verify fake_only | value low | core no | depends on: none
- Owner-decision conflict: DECISIONS answer 2 overrides the Cursor-SDK cut.

### P102 Coding right panel: tab host, file tabs and preview vs kept tabs

- Rows (3): desktop-shell-11, desktop-shell-17, terminal-files-33
- Build: A per-session panel beside the transcript with surfaces as tabs: Files, File, Diff, Terminal, Subagents, Pull request, Issue, Workflow run, Device. `+` lists what can be added with the reason when unavailable; open tabs, active tab and maximized state are saved. File tabs: a reusable preview tab replaced by the next file, double-click or Keep open makes it permanent, Cmd+W closes and Cmd+Shift+T reopens, scroll position remembered per session. Later packages register their tab kinds here.
- Touches: packages/desktop/src/renderer (components/Stage.tsx, tabKinds.tsx, plugins/claude-code/tab/CodeSessionTab.tsx, Files.tsx, lib/stage.ts)
- Effort L | verify live | value medium | core yes | depends on: P31, P46
- Owner-decision conflict: DECISIONS answer 2 reverses "coding tab reduced to Diff and Files".

### P103 Proactive panels

- Rows (2): desktop-shell-19, git-review-14
- Build: Setting "Open pull requests, changes and subagents panels proactively" (T3 default off): Diff, PR and Subagents tabs open when a turn finishes or a subagent starts, refused if the owner chose a panel in the meantime, and not reopened until there is something new. Opens in the background so it never steals focus.
- Touches: packages/desktop/src/renderer/src/plugins/claude-code/sessions (autoOpen.ts, SessionAutoOpen.tsx), tab kinds from P102, settings-registry.ts
- Effort S | verify live | value low | core no | depends on: P102
- Owner-decision conflict: DECISIONS answer 2: coding tab no longer reduced; the background-open rule is kept by making it a setting that defaults off.

### P104 Subagent child-thread tabs and click-through

- Rows (2): providers-50, providers-51
- Build: Provider-native subagents (Claude, Codex, Grok, ACP agents) projected as read-only child threads; expanding a turn lists its subagents, selecting one opens its timeline as a tab in the right panel (modifier-click for the main view; the default is a Chat setting), and the "N agents" pill opens a list.
- Touches: packages/desktop/src/renderer/src/plugins/claude-code/tab (AgentsRunning.tsx, subagentModel.ts, components/SubagentTab.tsx), tab kinds from P102
- Effort M | verify live | value medium | core yes | depends on: P102
- Owner-decision conflict: DECISIONS answer 2 reverses "child-thread tabs widen the reduced coding tab".

### P105 Multi-repository projects and worktree threads

- Rows (3): threads-projects-57, git-review-34, terminal-files-60
- Build: A project may span several repos (discover up to two levels, add folders, `.code-workspace` scan, up to 8 selected by default, per machine). A worktree session gets a task folder holding one worktree per chosen repo on the session branch, with a repositories control and "add repo to a running session"; Git actions, commit, push and PR run per repository; rewind restores every repo. Tests use temporary repos.
- Touches: packages/server/src/plugins/claude-code (repos.ts, git.ts, ship.ts, checkpoint.ts, worktreefiles.ts), desktop NewTabCoding.tsx, Settings Projects page
- Effort L | verify live | value low | core no | depends on: P13, P37
- Owner-decision conflict: DECISIONS answer 2 reverses "one session, one repository".

### P106 Multi-repository diffs

- Rows (1): git-review-13
- Build: In a multi-repo project turn diffs group files by repository and a repository picker next to the scope picker selects which repo Uncommitted, Changes and Commits read ("All repositories" for turns).
- Touches: packages/desktop/src/renderer/src/plugins/claude-code (CodeDiff.tsx, diffModel.ts), packages/server/src/plugins/claude-code (routes.git.ts)
- Effort M | verify live | value low | core no | depends on: P08, P105
- Owner-decision conflict: none

### P107 Worktree layout commands and fast checkout

- Rows (3): git-review-31, git-review-35, threads-projects-58
- Build: `worktreeLayout.create` / `remove` in the project file from P12 build and tear down a session workspace with TABS_WORKTREE_* variables (10 minute timeout, serialised per project); the exact command strings need an owner approval per machine and again when they change, agents cannot approve. Labs switch (default off) for fast macOS checkout by APFS copy-on-write from a local cache, falling back to a normal checkout across drives, sparse checkouts and LFS repos.
- Touches: packages/server/src/plugins/claude-code (worktreefiles.ts, wtsafe.ts, project file reader from P12), desktop Settings Projects page
- Effort M | verify live | value low | core no | depends on: P12, P37
- Owner-decision conflict: Hooks stay off for agents; these are owner-approved commands, not agent hooks, so the "hooks disabled" rule does not apply.

### P108 PR extras: strip agent credits on merge, PR artifacts tab

- Rows (2): git-review-46, git-review-56
- Build: A setting (default off) that strips recognised agent co-author and generated-by trailers from GitHub merge and squash messages and keeps human co-authors; an Artifacts tab on a GitHub PR with Preview and Source. Fake `gh` in tests.
- Touches: packages/server/src/plugins/claude-code/forge (github.ts), the PR page from P29
- Effort M | verify fake_only | value low | core no | depends on: P29
- Owner-decision conflict: none

### P109 Stacked pull requests

- Rows (1): git-review-54
- Build: PR page shows a PR's stack, its layer position and navigation; Merge stack merges the PR and every open layer below it, Rebase stack updates remote branches bottom to top without touching the local checkout, auto-merge for a stack. GitHub only, fake `gh`.
- Touches: packages/server/src/plugins/claude-code/forge, PR page from P29/P30
- Effort L | verify fake_only | value low | core no | depends on: P29, P30
- Owner-decision conflict: none

### P110 MCP Apps inside coding sessions

- Rows (3): composer-chat-60, browser-preview-54, automation-60
- Build: The remaining part of P80 after MCP-APPS (chat and Stage for Bot MCP servers): serve the same sandboxed frame for Claude Code and Codex sessions from the Agent SDK `readMcpResource` and a raw mcp_call control request (PROTOCOLS MCPAPPS-2), rendered in the session transcript and as a panel tab; every app-initiated tool call goes through the session approval gate.
- Touches: packages/server/src/plugins/claude-code (runner.ts, sdkmsgs.ts), desktop renderer plugins/mcp (created by MCP-APPS), tab/Transcript.tsx
- Effort M | verify mixed | value low | core no | depends on: none
- Owner-decision conflict: none

### P111 Rich-text Markdown composer

- Rows (1): composer-chat-28
- Build: Live Markdown in the composer (reveal markers at the cursor, list/quote/heading/rule/code-fence triggers, Shift+Enter and Tab list handling, code-fence language picker); the agent receives exact Markdown. One switch on the Chat page turns it off and restores today's plain behaviour; the plain composer path stays covered by its existing tests.
- Touches: packages/desktop/src/renderer/src/components (Composer.tsx, ComposerShell.tsx, lib/mdShortcuts.ts, new RichComposer), plugins/claude-code/tab/Composer.tsx
- Effort L | verify live | value low | core no | depends on: P06
- Owner-decision conflict: Risk to plain composer behaviour is handled by the switch; default decided in the PR with the e2e results.

### P112 Prompt stash

- Rows (1): composer-chat-48
- Build: The stash chord (T3 uses mod+S; pick the final key through the conflict check in P18) stashes the current draft with attachments and chips; the same key in an empty composer restores it or opens the stash menu when there are several, with a count badge; up to 100 stored, stashed uploads expire after 24 hours with Attach again.
- Touches: packages/desktop/src/renderer (lib/composerDrafts.ts, Composer.tsx, tab/Composer.tsx)
- Effort S | verify live | value medium | core no | depends on: P18
- Owner-decision conflict: none

### P113 Attachment preview and extra file viewers

- Rows (6): composer-chat-33, terminal-files-46, terminal-files-47, terminal-files-49, terminal-files-50, terminal-files-51
- Build: Preview a draft or sent file chip (highlighted code and JSON, rendered or raw Markdown/HTML/CSV, audio, ZIP listing, Load anyway past the limit); password prompt for encrypted PDF, ZIP, Office and OpenDocument; EPUB reader; archive and disk-image listings (zip, jar, tar, gz, tgz, dmg) with in-place text and image open; read-only SQLite browser (50 rows per page); font specimen. Parsing runs in the server with size caps.
- Touches: packages/server/src/plugins/files (readable.ts, thumb.ts, pdf.ts and new viewer routes), desktop plugins/docs/FileViewer.tsx, components/viewer/*, Files.tsx
- Effort L | verify live | value low | core no | depends on: P46
- Owner-decision conflict: none

### P114 Thread tags and hidden tags

- Rows (1): threads-projects-63
- Build: Free-text tags (up to 64 characters) on coding sessions and Bot threads set from the thread menu, and a setting that hides threads carrying listed tags, with their subagents and side chats, from every client; default off.
- Touches: packages/server/src/plugins/claude-code (store.ts), plugins/botthreads, desktop Sidebar.tsx, settings-registry.ts
- Effort S | verify live | value low | core no | depends on: P39
- Owner-decision conflict: none

### P115 Sidebar: drag to resize and collapse, footer links, panel animation

- Rows (3): desktop-shell-20, threads-projects-51, desktop-shell-21
- Build: Drag the sidebar edge to resize, drag past the minimum to hide it and a handle at the window edge to bring it back, Cmd+B toggle, title bar content shifting for the window buttons, sheet on narrow widths; footer links to Settings, Pull requests, Issues and Usage (the last three hideable per device, added as P29 and P79 land); drop files on a thread row to attach them; Appearance setting "Panel animations" 0 to 400 ms that obeys reduced motion. Built on the G1 edge-to-edge native-vibrancy sidebar.
- Touches: packages/desktop/src/renderer/src/components (Sidebar.tsx, TopRail.tsx, Splitter.tsx, rail-*.css), lib/rail.ts, main/window.ts
- Effort M | verify live | value low | core no | depends on: none
- Owner-decision conflict: DECISIONS answer 2 reverses the sidebar-resize removal (fix-sidebar-no-resize).

### P116 Reset credits and external quota sources

- Rows (3): providers-56, providers-60, settings-misc-38
- Build: Limits shows banked Claude and Codex reset credits with a confirmed "Use reset" (reports reset, nothing to reset, no credit or already redeemed); "Add HTTP source" polls a user-hosted GET endpoint (optional bearer, sealed) returning accounts and quota windows, optionally bound to an engine profile; a CLIProxyAPI-style hub source pools accounts. Against fake servers; labelled unverified.
- Touches: packages/server/src/plugins/usage, plugins/providers, desktop Usage page and Settings Usage sources
- Effort M | verify fake_only | value low | core no | depends on: P24
- Owner-decision conflict: DECISIONS answer 3: external quota sources are built against fakes, off by default, unverified.

### P117 Secret providers (1Password) and secret references

- Rows (2): settings-misc-30, settings-misc-31
- Build: Settings > Secrets lists named 1Password accounts (op CLI, service account or Connect); credential fields get a source picker (literal, or provider plus reference such as op://vault/item/field) with a Check button that resolves once and never stores the value; removing a provider clears its fields. Runs against a fake `op`; the existing vault stays the default source.
- Touches: packages/server/src/plugins/secrets, plugins/vault (resolve.ts), desktop pages/settingRow.tsx credential rows
- Effort M | verify needs_account | value low | core no | depends on: P20
- Owner-decision conflict: DECISIONS answer 3: 1Password is built against a fake, off by default, unverified.

### P118 Resource monitor and OpenTelemetry export

- Rows (2): settings-misc-44, settings-misc-45
- Build: Diagnostics page: total footprint (CPU, resident memory, process count, disk I/O) split into server and agents, desktop and monitor, host state (power source, low power, thermal), a timeline and a live process tree by category; OTLP HTTP endpoints for traces, metrics and logs with a Test button, applied on restart, env vars win. Tested against a local fake collector.
- Touches: packages/server/src/plugins/health, plugins/activity, packages/desktop/src/main (host signals), desktop Diagnostics page
- Effort M | verify live | value low | core no | depends on: P73
- Owner-decision conflict: Diagnostics gating: see the P73 resolution (page stays behind Labs > Dev mode).

### P119 Linux memory-pressure protection for the daemon

- Rows (1): remote-devices-49
- Build: Run agent children at lower priority than the daemon (Nice, OOMScoreAdjust) and offer `tabs service protect` (sudo, --undo) that adds OOM-killer protection for the daemon unit and optionally Tailscale and SSH; the systemd unit generator already exists in service.ts. Verify on a container or the owner's Linux box.
- Touches: packages/daemon/src (service.ts systemdUnit, spawn.ts, cli.ts)
- Effort S | verify mixed | value low | core no | depends on: none
- Owner-decision conflict: none

### P120 Shared terminals and read-only viewers (off by default)

- Rows (1): terminal-files-22
- Build: Several clients attach to one PTY (single grid size, one viewer answers terminal queries, close syncs); connections without a terminal-operate scope see output read-only. Ships off by default behind an owner setting, uses the existing pairing and approval gates, and never exposes a shell to an agent or a paired device without the owner switch.
- Touches: packages/server/src/plugins/claude-code (term.ts, termroutes.ts, shell.ts), packages/protocol scopes, desktop tab/Terminal.tsx
- Effort M | verify mixed | value low | core no | depends on: P28, P45
- Owner-decision conflict: DECISIONS: shared terminals ship off by default, behind an explicit owner setting and the existing pairing and approval gates ("home-device only" no longer holds when the switch is on).

### P121 Remote device sources for the device panel

- Rows (1): remote-devices-43
- Build: Add a device source: a machine over SSH (connection test checks SSH, Node and SDK tools, helpers installed on first listing), cloud simulator sessions with session and idle caps, and device pools; "Check versions". Built against a fake SSH host and fake cloud API; labelled unverified.
- Touches: packages/server/src/plugins/devicepanel (from P65), plugins/devices
- Effort L | verify fake_only | value low | core no | depends on: P65, P78
- Owner-decision conflict: DECISIONS answer 3: SSH and cloud device sources are fakes, off by default, unverified.

### P122 Agent-made Home Screen widgets (iOS)

- Rows (1): remote-devices-38
- Build: A Bot or coding agent builds a widget (text, metric, gauge, checklist, counter, buttons, max 50) with widget_set/list/delete; a chat card offers "Add to Home Screen" on the phone; buttons open a URL, message the creating thread or run a scheduled task, and checklist and counter taps sync back. Gated by a server flag, default off. Simulator verifies the widget gallery only.
- Touches: ios/BoathouseControls and widget extension (new), packages/server (widgets tool in plugins/core/widgets.ts), packages/protocol
- Effort L | verify needs_account | value low | core no | depends on: P05a, P66
- Owner-decision conflict: none

### P123 Voice 1: dictation and local speech models

- Rows (1): settings-misc-50
- Build: Restore from tag archive/voice-2026-11-26: plugins/voice dictation route, composer dictation (chat, coding, new-session box, Cmd+D), live transcription and the Settings Voice page; add local speech model management (download, use existing file, filter by language, GPU/CPU, idle unload, Unload now, streaming while recording) on top of plugins/transcription. Remove `voice` from the GONE list in cutengines.test.ts and from stale-plugin id stripping.
- Touches: packages/server/src/plugins/voice (restore) and plugins/transcription, packages/protocol/src/voice, desktop renderer plugins/{voice,dictation}, main/{voice,voiceInput,voicePlugin}.ts, Settings Voice page
- Effort L | verify mixed | value medium | core no | depends on: P18
- Owner-decision conflict: DECISIONS answer 2 overrides the voice cut (2026-11-26).

### P124 Voice 2: Apple on-device speech, Dictate anywhere, instant commands

- Rows (1): desktop-shell-49
- Build: Restore native/stt, appleStt and dictationPlugin: on macOS 26 and later expose Apple's on-device recogniser (locale list, prepare, transcribe 16 kHz audio locally, restart audio service), plus Dictate anywhere and hold-fn instant commands. Start from the apple-ondevice branch spec and POC; the native/act collision with #509 needs a rebase.
- Touches: packages/desktop/native/stt (restore), main/{appleStt,appleSttWire,dictationPlugin,commands,actProc}.ts, renderer plugins/{dictation,commands}
- Effort L | verify mixed | value low | core no | depends on: P123
- Owner-decision conflict: DECISIONS answer 2 overrides the voice cut.

### P125 Voice 3: Talk mode, spoken replies and wake phrase

- Rows (0): none (restored from the archived voice code, DECISIONS answer 2)
- Build: Restore talk mode, push-to-talk, TTS spoken replies, the wake phrase, the /talk command and the Hands-free voice palette entry. No section-3 row; restored because DECISIONS answer 2 names the voice cut.
- Touches: packages/desktop/native/{ptt,wake}, main/{wake,ptt}.ts, renderer lib/talk, components/TalkProvider.tsx, packages/server/src/plugins/voice (speak route)
- Effort L | verify mixed | value low | core no | depends on: P123
- Owner-decision conflict: DECISIONS answer 2 overrides the voice cut.

### P126 Voice 4: iOS Talk, hands-free and Call Tabs control

- Rows (0): none (restored from the archived voice code, DECISIONS answer 2)
- Build: Restore ios/Boathouse/App/{VoiceSession,HandsFree,TalkIntent}.swift, Views/Chat/TalkView.swift, ios/BoathouseControls and the BoathouseKit voice endpoints. Simulator verifies the screens; microphone and Siri paths stay unverified without a device.
- Touches: ios/Boathouse, ios/BoathouseControls, ios/BoathouseKit
- Effort L | verify mixed | value low | core no | depends on: P05a, P125
- Owner-decision conflict: DECISIONS answer 2 overrides the voice cut.

### P127 Theme mode and theme set

- Rows (1): settings-misc-10
- Build: System / Light / Dark mode switch with a separate theme per mode (G1 brings back the System option; this package owns the picker), restore the removed theme ids (cream, solarized, nord, rose-pine, catppuccin, high-contrast; see REMOVED_THEMES) and add T3's five pairs (T3 Chat, Grove, Ocean, Ember, Iris), a theme picker chord and a mode-cycle chord. Regenerate the iOS and extension tables (themeSwift.ts, themeWeb.ts); keep theme-contrast tests at 4.5:1.
- Touches: packages/protocol/src/themes.ts, themeSwift.ts, themeWeb.ts, desktop lib/appearance.ts, context.tsx, styles.css, ios ThemeTokens.swift, clients/browser-extension/themes.js
- Effort L | verify live | value low | core no | depends on: none
- Owner-decision conflict: DECISIONS answer 2 overrides the trimmed theme set (b6f7b575e).

### P128 Custom theme editor, import and custom CSS

- Rows (3): settings-misc-11, settings-misc-12, settings-misc-14
- Build: "Create theme" side editor (name, base, two-colour quick mode or per-role colours with filter, live preview, Inspect, duplicate, export JSON, remove); import pasted or dropped T3 and VS Code theme JSON (VS Code also supplies syntax colours; Update existing or Keep both); per-theme custom CSS with `@import`, `image-set()` and non-data `url()` blocked and a recovery shortcut.
- Touches: desktop pages (Appearance), lib/appearance.ts, packages/protocol/src/themes.ts (token validation)
- Effort L | verify live | value low | core no | depends on: P127
- Owner-decision conflict: none

### P129 Open VSX themes, environment themes and agent restyle

- Rows (3): settings-misc-13, settings-misc-15, settings-misc-16
- Build: Search and install community themes from Open VSX (read-only network call, collections of variants); themes published from a server folder with an optional background image and `tabs theme set/clear/show` (P64); a Bot can publish a theme and switch connected clients, behind an owner approval card, and an owner manual edit always wins afterwards.
- Touches: desktop pages (Appearance), packages/server (themes route), packages/daemon/src/cli.ts
- Effort L | verify live | value low | core no | depends on: P128, P64
- Owner-decision conflict: DECISIONS answer 2 overrides the cut theme set; agent restyle goes through an approval card, not silently.

### P130 Interface language 1: string extraction tooling, picker and Settings

- Rows (1): settings-misc-09
- Build: Introduce a message catalog (English stays the default and the source), an extraction script and a lint ratchet that fails on new hard-coded renderer strings, a language picker on the S1 Appearance page, a pseudo-locale for tests, and extraction of the Settings, Library and menu strings. Runs last so earlier packages do not fight the extraction.
- Touches: packages/desktop/src/renderer (new lib/i18n, pages/Settings*.tsx), main/menuLogic.ts, scripts (extract)
- Effort L | verify live | value low | core no | depends on: P126, P129
- Owner-decision conflict: DECISIONS: build last as its own package; English stays the default.

### P131 Interface language 2: chat, coding and Bot surfaces

- Rows (1): settings-misc-09 (part)
- Build: Extract strings from the chat, composer, cards, coding session tab, sidebar and palette; server-originated user-facing strings (approval titles, notices) carry message ids instead of English text.
- Touches: packages/desktop/src/renderer (components, plugins/claude-code), packages/protocol, packages/server notices
- Effort L | verify live | value low | core no | depends on: P130
- Owner-decision conflict: none

### P132 Interface language 3: browser, Stage and remaining surfaces

- Rows (1): settings-misc-09 (part)
- Build: Extract the browser strip, toolbar, menus, new-tab page, Stage, meetings and onboarding strings, add dates, numbers and plural rules, and ship one real translation to prove the loop.
- Touches: packages/desktop/src/renderer (components, plugins), main/webMenu.ts, ios (separate catalog, out of scope)
- Effort L | verify live | value low | core no | depends on: P131
- Owner-decision conflict: none

## 2. Owner-decision conflicts of P01-P81, resolved

Twelve packages carried a conflict note; every other package says none and stays none.

| Package | Old note | Resolution (DECISIONS.md) |
|---|---|---|
| P12 | Terminal and scripts were Dev-only | Q3 is decided: terminal-dependent features work outside Dev mode. Build the runner as a non-terminal runner anyway (output lands in the session, works headless and on the daemon); no Dev gate on it. |
| P27 | strictMcpConfig was a deliberate security decision | Q5 is decided yes: strictMcpConfig stays the default; selected user MCP servers are added per session or project only behind an owner approval card that names the server and its tools, and a tainted session still asks per call. |
| P28 | Open owner call from run-survival-1117 | Q1 is decided yes: build the user service. It starts after A20 (resume paths) and A24 (daemon retry) land, and after PR #1518/#1519 are merged. |
| P42 | Coding timeline is being reworked in open PR #1518 | Answer 1: #1518 lands first; this package then builds on its timeline files with no further conflict. |
| P45 | Terminal is hidden outside Dev mode | Q3: the terminal tab, dock and its shortcuts work outside Dev mode as in T3; remove the devModeOn gate from the terminal surfaces. Shells stay home-device only except where P120 (off by default) opens them. |
| P52 | Certificate interstitial excluded (Electron #55799) | The certificate row moved to the P98 spike. Until P98 reports a safe path, keep certErrorGuard.test.ts and add no certificate-error listener; the rest of P52 builds. |
| P57 | New tab page dropped Recent by decision | Q6 is decided yes: the new tab page may show a Local servers block; Recent stays dropped. |
| P61 | External-scheme allowlist is deliberate (main/external.ts) | Keep the allowlist. The mailto and external-protocol prompt extends it (ask first, remember per scheme) and never bypasses it. |
| P63 | popout.ts excludes meetings and code sessions; single window for browser (cb-001) | No recorded owner decision forbids it and answer 2 (match T3) covers it: extend popout.ts to Bot chats, coding sessions and web tabs; the meetings exclusion stays; the second-window plumbing is shared with P87. |
| P67 | Open PR #1519 reworks the title bar and tabs | Answer 1 and Q9: #1519 lands first, then Chrome's numbers (232 px tabs, 34 px toolbar) win over current Tabs sizing, in Tabs's own colours. |
| P68 | Chat-width and corner-radius controls deleted on purpose; timestamps removed in #521 | Answer 2: build the width presets, timestamp format and font rows, defaults unchanged (no per-message time, tooltip only). Corner radius is not a setting: radii are the G1 token scale. Glass and contrast controls are G1's, so drop them from this package. |
| P73 | Diagnostics stays Dev-mode only; coding tab not extended | Diagnostics is not on the DECISIONS exception list, so the Diagnostics page stays behind Labs > Dev mode; the "coding tab not extended" clause is dropped by answer 2, so the pressure pill builds in Details and the sidebar. (Judgement call, reversible.) |

## 3. Section 3 rows: where each went

All 108 rows of "Recommended NOT building" are accounted for: 105 sit in a package below, 2 are excluded by DECISIONS (git-review-25, providers-44), 1 is part of S1 (settings-misc-54).

- Workflows and MCP: P82 automation-01, 02; P83 automation-06, 07; P84 automation-10, 11, 14; P85 automation-39; P86 automation-55, 57
- Browser and Chrome: P87 browser-preview-16, chrome-behavior-001; P88 browser-preview-44; P89 browser-preview-32; P90 browser-preview-35, 46; P91 browser-preview-38, 39; P93 browser-preview-20, 51, 52; P94 chrome-behavior-031, 076, 113, chrome-visual-091..095; P95 chrome-behavior-050, chrome-visual-047..054; P96 chrome-behavior-038, chrome-visual-013, 029; P97 chrome-behavior-002, 004, 005, 007, 011; P98 chrome-behavior-105
- Engines and coding: P99 providers-01; P100 providers-22, 24, 25, 26, 27; P101 providers-21; P102 desktop-shell-11, 17, terminal-files-33; P103 desktop-shell-19, git-review-14; P104 providers-50, 51; P105 threads-projects-57, git-review-34, terminal-files-60; P106 git-review-13; P107 git-review-31, 35, threads-projects-58; P108 git-review-46, 56; P109 git-review-54
- Composer, viewers, sidebar: P92 composer-chat-32; P111 composer-chat-28; P112 composer-chat-48; P113 composer-chat-33, terminal-files-46, 47, 49, 50, 51; P114 threads-projects-63; P115 desktop-shell-20, 21, threads-projects-51
- Settings, devices, voice, themes: P116 providers-56, 60, settings-misc-38; P117 settings-misc-30, 31; P118 settings-misc-44, 45; P119 remote-devices-49; P120 terminal-files-22; P121 remote-devices-43; P122 remote-devices-38; P123 settings-misc-50; P124 desktop-shell-49; P127 settings-misc-10; P128 settings-misc-11, 12, 14; P129 settings-misc-13, 15, 16; P130-P132 settings-misc-09

## 4. Dependency table (all packages)

Gates: S1 = Settings rebuild, G1 = glass foundation, PR1519 = title bar, tab strip, tab animation and toolbar metrics, PR1518 = coding tab files, PR1512 = local models. "Overlaps" are content overlaps with A01-A36 and the MCP packages (MCP-OAUTH, MCP-ELICIT, MCP-APPS); "land first" means the A package edits the same lines and should merge before this one. "Same files" are adjacent edits that only need ordering. "Covered" lists what already does part of the package. Serialise in the hot files: tab strip (P67, P49, P47, P48, P32, P96, P95, then P94/P69), diff (P08, P02, P30, P106), keybinding then palette (P18, P16, P97), Composer.tsx (P06, P20, P38, P74, P111, P112, P123), Sidebar.tsx (P14, P15, P39, P115, P114), Stage.tsx/tabKinds.tsx (P29, P102, P65).

| ID | Title | Gates | Package deps | Overlaps (A, MCP) | Same files | Covered |
|---|---|---|---|---|---|---|
| P01 | Keep the Mac awake while work runs | S1 | - | - | A35 (main/) | - |
| P02 | Inline review comments from diff and files to the agent | PR1518 | P08 | - | A34 (CodeDiff.tsx, Files.tsx, Transcript.tsx) | - |
| P03 | Richer picked-element context for the agent | - | - | - | A04, A21 (boathouse-browser tool.ts, session.ts) | - |
| P04 | PR watching, agent PR/CI tools and forge status | S1, PR1518 | - | A05 (watches tools/engine/poll: land first); A16 (verifyPr repository check: reuse) | - | - |
| P05a | iOS coding: session transcript, per-call approval cards, composer | - | - | A19 (iOS ApprovalButtons.swift rule button: land first) | A08 (ios Parity.swift copy) | - |
| P05b | iOS coding: diff and file review | - | P05a | - | - | - |
| P05c | iOS coding: PR list and read-only browser tab view | - | P05a, P30 | - | - | - |
| P06 | Chat settings: send shortcut, tool visibility, streaming mode, large paste | S1 | - | A03 (steer/queue semantics: default steer-vs-queue lands after) | A33 (Composer.tsx) | - |
| P07 | Desktop lifecycle: window restore, quit confirm, recovery | - | - | - | A35 (main/server.ts, control.ts) | - |
| P08 | Diff scopes, options and navigation | S1, PR1518 | - | A34 (patch cut flag and on-demand fetch over 200 KB; refresh diff on code:update) | A34 (CodeDiff.tsx, claude-code/git.ts) | A34 |
| P09 | Checkpoint coverage and rewind to a chosen message | PR1518 | - | - | A06 (checkout edits in Auto mode), A16 (worktree delete) | - |
| P10 | Live git status, pull, branch picker | PR1518 | - | A34 (polling, ref-counted session timers, refresh on code:update) | A34 (claude-code/git.ts) | A34 |
| P11 | Commit dialog, AI-written commit/PR/branch text, action progress | S1, PR1518 | - | A34 (commit sheet shows the draft file list) | A34 | A34 |
| P12 | Project actions, project file and setup/settle scripts | S1 | - | - | A16 (runner.ts, start card) | - |
| P13 | Start-thread options and thread lineage | - | - | - | A15 (botthreads), A16 (DELETE worktree, start summary) | - |
| P14 | Sidebar rows: pills, unread, drafts, notifications | S1, G1 | - | - | - | - |
| P15 | Snooze, auto-settle, archive and settled sections | S1 | P14 | - | A15 (botthreads) | - |
| P16 | Command palette, quick open and recent-thread switcher | - | P18 | - | - | - |
| P17 | Go to file and project content search | PR1518 | - | - | A10 (files/disk.ts), A34 (Files.tsx) | - |
| P18 | Keybinding rules, rebinding page and default set | S1 | - | - | A25 (webMenuLogic chord rules), A33 (approve key) | - |
| P19 | Find in thread | PR1518 | - | - | A32 (Chat.tsx), A34 (Transcript.tsx) | - |
| P20 | Pasted API key protection | S1 | - | - | A33 (Composer.tsx), A18 (vault/resolve.ts) | - |
| P21 | Question panel and secret-request cards for coding sessions | PR1518 | - | MCP-ELICIT and MCP-OAUTH (sign-in notice card is the same card family; coding sessions keep claude-code/elicit.ts) | A16 (claude-code tools.ts), A06 (prompts) | - |
| P22 | Scheduled task fields and destinations | PR1518 | - | A05 (routine tools scope: land first); A26 (routines/triggers.ts: land first) | - | - |
| P23 | Model picker, options and fallback | PR1512, PR1518, S1 | - | A22 (local models, background picker: depends on PR1512); A17 (effort clamp to supported efforts); A02 (plan exhaustion error mapping: land first) | - | - |
| P24 | Usage, limits and prices | S1 | - | - | - | - |
| P25 | Add a project: clone, create, publish, init, folder drop | - | - | - | A16 (start card) | - |
| P26 | Open in editor and file links in replies | PR1518 | - | A34 (copy path and open in editor) | - | A34 |
| P27 | MCP server management for coding sessions | S1 | - | MCP-OAUTH (per-server OAuth sign-in state: automation-54 is theirs); A16 (userMcpServers reads project and plugin servers: land first); A31 (servers.ts) | A06 (runner.ts), A17 (browsermcp.ts) | MCP-OAUTH |
| P28 | Background service and run survival | S1 | - | A20 (resume paths, recovery journal: land first); A24 (daemon reconnect); A27 (tmux handles, terminal sessions) | A35 (main/server.ts) | - |
| P29 | Pull requests page, summary and PR actions | - | P04 | - | A34 (Stage.tsx) | - |
| P30 | PR code review and agent hand-off | PR1518 | P08, P29 | - | - | - |
| P31 | Files tree | PR1518 | - | A34 (bounded Expand all, copy path) | A34 (Files.tsx) | A34 |
| P32 | Tab hover card | PR1519, G1 | - | - | - | - |
| P33 | Find bar | G1 | - | - | A25 (webMenu) | - |
| P34 | Zoom steps, indicator and persistence | S1 | - | A25 (zoom in popups) | - | - |
| P35 | Link status bubble, infobar and toast | G1 | - | - | - | - |
| P36 | Page, link, image, selection and field context menus | - | - | A25 (webMenu/webMenuLogic fixes: land first) | - | - |
| P37 | Worktree lifecycle, setup progress and cleanup | S1 | - | A16 (DELETE runs removeWorktree and branch -d: that is the delete-with-session row); A27 (backup, health: storage retention) | - | A16 |
| P38 | Send variants: send-and-next and same prompt to several models | - | P39 | - | A33 (Composer.tsx) | - |
| P39 | Project grouping, scoping and bulk actions | S1 | - | - | - | - |
| P40 | Per-project defaults and settings inheritance | S1 | - | - | A16 (project MCP servers) | - |
| P41 | Reply rendering and message actions | PR1518 | - | - | A32 (Markdown.tsx), A34 (long assistant text expander) | - |
| P42 | Timeline dividers, run lifecycle rows and turn navigation | PR1518 | - | A34 (memoise settled rows, re-pull after a gap, usage-limit wait text); A20 (interrupted runs) | - | A34 |
| P43 | Skills in the composer and Bot chat | S1, PR1518 | - | - | - | - |
| P44 | Visual replies: html_preview self-check | - | - | - | A11 (genui deck tools) | - |
| P45 | Terminal usability and management | PR1518, S1 | - | A34 (ordered keystroke queue); A27 (terminal sessions) | - | A34 |
| P46 | File viewer and editing | PR1518 | - | A34 (beforeunload on dirty Files) | A10 (files/disk.ts) | A34 |
| P47 | Browser tab management and per-tab utilities | PR1519 | - | - | A04 (tab leak), A14 | - |
| P48 | Tab loading, audio, crash and alert indicators | PR1519 | - | A14 (render-process-gone Reload card, failure overlay) | - | A14 |
| P49 | Tab strip behaviour and animation | PR1519 | P67 | - | - | - |
| P50 | Omnibox behaviour | S1 | - | - | - | - |
| P51 | Site info bubble, security label and permissions UI | PR1519, G1 | - | A14 (popup grants, hidden-tab prompts); A25 (sitePermsMain display-media) | A08 (permission comment) | - |
| P52 | Page dialogs, auth, beforeunload and error pages | - | - | A14 (will-prevent-unload on guests); A25 (basic-auth and client-cert prompts) | - | A14, A25 |
| P53 | Back/forward history, swipe and history page | - | - | - | - | - |
| P54 | App menus, chords and context menus | - | P36 | A25 (Cmd+P print, webMenu) | - | A25 |
| P55 | Import signed-in sessions from other browsers | S1 | - | - | - | - |
| P56 | Device toolbar and capture | G1 | - | - | A21, A04 (boathouse-browser tool.ts, session.ts) | - |
| P57 | Dev servers list and remote localhost | - | - | - | A13 (plugins/devices) | - |
| P58 | SnapShots: capture any window into the draft | S1 | - | - | - | - |
| P59 | Agent tools for threads, typed results and outside-agent access | - | - | A19 (code-scope tokens in http.ts: land first); A17 (outside.ts); PROTOCOLS OUTSIDE-BOTS (later, same hook) | - | - |
| P60 | Connection diagnostics and environments page | S1 | - | A13 (devices pairing, consent); A24 (daemon transport): land first | - | - |
| P61 | Default browser, link routing and deep links | S1 | - | A25 (confirm then openExternalSafe for mailto/tel) | - | A25 |
| P62 | Annotation editor for browser tabs | G1 | P03 | - | A04 | - |
| P63 | Pop-out windows for chats, sessions and tabs | - | - | - | - | - |
| P64 | Command line: serve, thread, project, usage, doctor | S1 | - | - | - | - |
| P65 | Simulator/phone panel and agent device tools | PR1518 | P102 | - | - | - |
| P66 | iOS Live Activities, widgets and OS entry points | - | P05a | - | - | - |
| P67 | Tab strip metrics and shape (after PR #1519) | PR1519, G1 | - | - | - | - |
| P68 | Display and accessibility settings | S1, G1 | - | G1 (Glass slider, Reduce Transparency, Increase Contrast: do not duplicate) | - | G1 |
| P69 | Browser toolbar and omnibox polish | PR1519, G1 | P67 | - | - | - |
| P70 | Downloads bubble, row and page | PR1519, G1, S1 | - | - | A04 (blocked downloads) | - |
| P71 | Mission step contracts and resume | - | - | A07 (missions stop/pause/budget, Mission UI: land first); A15 (worker wakes to the starting thread) | - | - |
| P72 | Provider accounts, env and subagent approvals | S1 | - | - | A16 (profiles), A17 (codex profile) | - |
| P73 | Host pressure, background profiles and diagnostics | S1, PR1518 | - | - | - | - |
| P74 | @ mentions, model chips, thread and PR references | - | - | - | A33 (Composer.tsx) | - |
| P75 | Updates, About and provider CLI maintenance | S1 | - | - | PR1517 (packaging) | - |
| P76 | Webhook hardening | - | - | A36 only touches the /hooks limiter and audit volume; all 4 P76 rows remain. A26 touches routines/triggers.ts (land first) | A26 (routines/triggers.ts) | A36 |
| P77 | Streamed browser tabs for phone/other desktops | - | P05c | - | - | - |
| P78 | SSH-managed environments and remote server update | S1 | - | A13 (consent, labels, minted kind: land first) | A24 | - |
| P79 | Issues page and session links | S1, PR1518 | P29 | MCP-OAUTH (Linear hosted MCP sign-in) | - | - |
| P80 | MCP Apps inline | - | - | Fully covered by MCP-APPS (Bot MCP servers in chat and Stage). Remaining: P110 | - | MCP-APPS |
| P81 | Multi-machine delegation and load balancing | - | P60 | A13, A24 (bridge, daemon: land first) | - | - |
| P82 | Durable workflow runtime (Labs, off by default) | S1 | P71 | A07 (missions store/runner/stop semantics: land first), A20 (recovery journal) | A26 (scheduler) | - |
| P83 | Workflow signals, durable store and concurrency pools | - | P82 | - | - | - |
| P84 | Workflows page, definitions editor and authoring skill | S1 | P82, P83 | A07 (the new Mission UI and denyNonApp routes: build this page on A07's view, do not add a second mission surface) | - | - |
| P85 | Claude native workflow display and stop | PR1518 | - | - | A34 (Transcript.tsx) | - |
| P86 | MCP gateway and agent-added MCP servers (Labs, off by default) | S1 | P27 | MCP-OAUTH (the gateway reuses its sign-in and sealed tokens), A31 (servers.ts session map race and scope guard: land first) | - | - |
| P87 | Browser profiles, Private windows and a second window | PR1519, S1 | P63 | A14 (main/web.ts session handling), A04 (popups.ts) | P55 (import per profile) | - |
| P88 | Bot browser downloads, file pickers and page dialogs | - | P52 | A04 (reports blocked downloads in the action result; popups), A21 (tool.ts/session.ts/botRelay.ts) | - | - |
| P89 | Floating preview over chat | G1, S1 | - | - | - | - |
| P90 | Browser screen recording (owner and Bot) | S1 | P56 | A21 (tool.ts) | - | - |
| P91 | Annotation extras: live style tweaks and voice notes | G1 | P123, P62 | - | - | - |
| P92 | Draw on attached images | G1 | P62 | - | A33 (Composer.tsx) | - |
| P93 | Preview tunnel, port forwarding and terminal-opened pages | S1 | P57, P64 | A13 (plugins/devices pairing; land first) | - | - |
| P94 | Bookmarks: star, bar, menu and manager | PR1519, G1, S1 | P67, P69 | - | - | - |
| P95 | User tab groups | PR1519, G1 | P47, P49, P67 | - | - | - |
| P96 | Pinned tabs in the strip | PR1519 | P67 | - | - | - |
| P97 | Context-sensitive Chrome chords | - | P18 | - | A25 (webMenuLogic chord rules), A33 (approve key) | - |
| P98 | Certificate interstitial: investigate electron#55799, build only if safe | - | - | - | P52 (error pages), A25 (client-cert prompts) | - |
| P99 | ACP engine and registry (OpenCode, and the long tail) | S1 | - | A17 (list_engines attended-only, Stop races, effort clamp: land first) | - | - |
| P100 | ACP vendor profiles: Antigravity, Pi, Kiro, Muse, fx | S1 | P99 | - | - | - |
| P101 | Cursor SDK engine (Grok Build) | S1 | - | A17 (cursor-cli/grok-cli Stop races), A01 (cli-chat config isolation) | - | - |
| P102 | Coding right panel: tab host, file tabs and preview vs kept tabs | PR1518 | P31, P46 | A34 (Stage.tsx, Files, polling: land after A34) | - | - |
| P103 | Proactive panels | PR1518, S1 | P102 | - | - | - |
| P104 | Subagent child-thread tabs and click-through | PR1518, S1 | P102 | - | A34 | - |
| P105 | Multi-repository projects and worktree threads | S1, PR1518 | P13, P37 | A16 (worktree delete, start card), A34 (claude-code/git.ts) | - | - |
| P106 | Multi-repository diffs | PR1518 | P08, P105 | - | - | - |
| P107 | Worktree layout commands and fast checkout | S1 | P12, P37 | - | - | - |
| P108 | PR extras: strip agent credits on merge, PR artifacts tab | S1 | P29 | - | - | - |
| P109 | Stacked pull requests | - | P29, P30 | - | - | - |
| P110 | MCP Apps inside coding sessions | PR1518 | - | MCP-APPS (host, CSP, bridge: reuse, do not fork) | A06 | MCP-APPS |
| P111 | Rich-text Markdown composer | S1 | P06 | - | A33 (Composer.tsx) | - |
| P112 | Prompt stash | - | P18 | - | - | - |
| P113 | Attachment preview and extra file viewers | PR1518 | P46 | - | A10 (files/disk.ts) | - |
| P114 | Thread tags and hidden tags | S1 | P39 | - | - | - |
| P115 | Sidebar: drag to resize and collapse, footer links, panel animation | G1, S1 | - | - | P14, P39 (Sidebar.tsx) | - |
| P116 | Reset credits and external quota sources | S1 | P24 | - | - | - |
| P117 | Secret providers (1Password) and secret references | S1 | P20 | - | A18 (vault/resolve.ts) | - |
| P118 | Resource monitor and OpenTelemetry export | S1 | P73 | - | - | - |
| P119 | Linux memory-pressure protection for the daemon | - | - | - | A24 (daemon reliability) | - |
| P120 | Shared terminals and read-only viewers (off by default) | S1, PR1518 | P28, P45 | A13 (pairing consent), A27 (terminal sessions) | - | - |
| P121 | Remote device sources for the device panel | S1 | P65, P78 | - | - | - |
| P122 | Agent-made Home Screen widgets (iOS) | - | P05a, P66 | - | - | - |
| P123 | Voice 1: dictation and local speech models | S1 | P18 | - | A33 (Composer.tsx) | - |
| P124 | Voice 2: Apple on-device speech, Dictate anywhere, instant commands | S1 | P123 | - | - | - |
| P125 | Voice 3: Talk mode, spoken replies and wake phrase | S1 | P123 | - | - | - |
| P126 | Voice 4: iOS Talk, hands-free and Call Tabs control | - | P05a, P125 | - | - | - |
| P127 | Theme mode and theme set | S1, G1 | - | G1 (System follow-OS option, Glass slider, midnight tint) | - | - |
| P128 | Custom theme editor, import and custom CSS | S1, G1 | P127 | - | - | - |
| P129 | Open VSX themes, environment themes and agent restyle | S1 | P128, P64 | - | - | - |
| P130 | Interface language 1: string extraction tooling, picker and Settings | S1 | P126, P129 | - | - | - |
| P131 | Interface language 2: chat, coding and Bot surfaces | - | P130 | - | - | - |
| P132 | Interface language 3: browser, Stage and remaining surfaces | - | P131 | - | - | - |

## 5. Build list in recommended order

Order: value, then centrality to a Grok-like Bot that orchestrates T3-style coding sessions and browses like Chrome (the `core` flag from section 2, extended to the new packages), then live-verifiable before mixed, fake-only and needs-account, then smaller first; a package moves after its package dependencies. Interface language (P130-P132) is forced last. P80 is omitted (covered by MCP-APPS).

```json
[
 {
  "id": "P01",
  "title": "Keep the Mac awake while work runs",
  "effort": "S",
  "value": "high",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/main (power), packages/server/src/plugins/activity (active-run count event), settings registry page \"General/Advanced\" in packages/protocol + desktop settings pages",
  "hot": [
   "settings-registry.ts"
  ]
 },
 {
  "id": "P03",
  "title": "Richer picked-element context for the agent",
  "effort": "M",
  "value": "high",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "packages/server/src/plugins/boathouse-browser (pick tool + inject script), desktop renderer browser tab pick overlay, composer chip type",
  "hot": [
   "boathouse-browser/tool.ts"
  ]
 },
 {
  "id": "P05a",
  "title": "iOS coding: session transcript, per-call approval cards, composer",
  "effort": "L",
  "value": "high",
  "verify": "mixed",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "ios/Boathouse (Views/Chat, App), ios/BoathouseKit; no server change expected",
  "hot": []
 },
 {
  "id": "P05b",
  "title": "iOS coding: diff and file review",
  "effort": "L",
  "value": "high",
  "verify": "mixed",
  "deps": [
   "P05a"
  ],
  "gates": [],
  "covered": [],
  "touches": "ios/Boathouse (new Views/Code), ios/BoathouseKit",
  "hot": []
 },
 {
  "id": "P04",
  "title": "PR watching, agent PR/CI tools and forge status",
  "effort": "L",
  "value": "high",
  "verify": "fake_only",
  "deps": [],
  "gates": [
   "S1",
   "PR1518"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/code (pr watcher, tools), plugins/watches, protocol PR types, Details panel row in desktop CodeSessionTab",
  "hot": [
   "CodeSessionTab.tsx",
   "watches/tools.ts"
  ]
 },
 {
  "id": "P06",
  "title": "Chat settings: send shortcut, tool visibility, streaming mode, large paste",
  "effort": "S",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "desktop Composer + settings Chat page, protocol settings registry",
  "hot": [
   "Composer.tsx",
   "settings-registry.ts"
  ]
 },
 {
  "id": "P07",
  "title": "Desktop lifecycle: window restore, quit confirm, recovery",
  "effort": "S",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "packages/desktop/src/main (window state, quit, startup), renderer title sync",
  "hot": [
   "main/server.ts"
  ]
 },
 {
  "id": "P08",
  "title": "Diff scopes, options and navigation",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1",
   "PR1518"
  ],
  "covered": [
   "A34"
  ],
  "touches": "packages/desktop/src/renderer/src/components/CodeDiff.tsx, CommitsPane, packages/server/src/plugins/code (git.ts diffFiles, routes.sessions.ts), settings page Diffs",
  "hot": [
   "CodeDiff.tsx"
  ]
 },
 {
  "id": "P02",
  "title": "Inline review comments from diff and files to the agent",
  "effort": "M",
  "value": "high",
  "verify": "live",
  "deps": [
   "P08"
  ],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer/src/components (CodeDiff.tsx, Files.tsx, composer chips, Transcript.tsx selection menu), packages/protocol chip types, packages/server/src/plugins/code (message context)",
  "hot": [
   "CodeDiff.tsx",
   "Files.tsx",
   "Transcript.tsx",
   "Composer.tsx"
  ]
 },
 {
  "id": "P09",
  "title": "Checkpoint coverage and rewind to a chosen message",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "packages/server/src/checkpoint.ts, rewind.ts, plugins/code, Transcript.tsx",
  "hot": [
   "Transcript.tsx",
   "claude-code/checkpoint.ts"
  ]
 },
 {
  "id": "P10",
  "title": "Live git status, pull, branch picker",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [
   "A34"
  ],
  "touches": "packages/server/src/plugins/code/git.ts, desktop Details panel and branch chip in CodeSessionTab",
  "hot": [
   "CodeSessionTab.tsx",
   "claude-code/git.ts"
  ]
 },
 {
  "id": "P11",
  "title": "Commit dialog, AI-written commit/PR/branch text, action progress",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1",
   "PR1518"
  ],
  "covered": [
   "A34"
  ],
  "touches": "packages/server/src/plugins/code (git actions, helper model call via low model), desktop commit dialog, settings Source control page",
  "hot": [
   "CommitSheet.tsx",
   "claude-code/git.ts"
  ]
 },
 {
  "id": "P12",
  "title": "Project actions, project file and setup/settle scripts",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/code (project config + runner), shell.ts, desktop project settings page, plugins/boathouse-browser (auto-open)",
  "hot": [
   "claude-code/runner.ts"
  ]
 },
 {
  "id": "P13",
  "title": "Start-thread options and thread lineage",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "desktop NewTabCoding.tsx, packages/server/src/plugins/code (session create, move), plugins/botthreads",
  "hot": [
   "NewTabCoding.tsx"
  ]
 },
 {
  "id": "P14",
  "title": "Sidebar rows: pills, unread, drafts, notifications",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1",
   "G1"
  ],
  "covered": [],
  "touches": "desktop sidebar (Rail/TopRail components), main (badge, window title), plugins/notify, composerDrafts store",
  "hot": [
   "Sidebar.tsx"
  ]
 },
 {
  "id": "P15",
  "title": "Snooze, auto-settle, archive and settled sections",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P14"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "plugins/code session state + routes, plugins/botthreads, desktop sidebar sections, settings Threads page",
  "hot": [
   "Sidebar.tsx"
  ]
 },
 {
  "id": "P17",
  "title": "Go to file and project content search",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "plugins/code (search routes), plugins/files index, desktop Files.tsx + palette",
  "hot": [
   "Files.tsx"
  ]
 },
 {
  "id": "P18",
  "title": "Keybinding rules, rebinding page and default set",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/protocol shortcuts.ts, desktop shared/appChords.ts, lib/shortcuts.ts, settings Keybindings page, main menuLogic.ts",
  "hot": [
   "appChords.ts",
   "menuLogic.ts",
   "settings-registry.ts"
  ]
 },
 {
  "id": "P16",
  "title": "Command palette, quick open and recent-thread switcher",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P18"
  ],
  "gates": [],
  "covered": [],
  "touches": "desktop palette component and shared/appChords.ts, protocol shortcuts.ts",
  "hot": [
   "appChords.ts",
   "lib/palette.ts"
  ]
 },
 {
  "id": "P19",
  "title": "Find in thread",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "desktop Transcript.tsx and chat view, server rows search route",
  "hot": [
   "Transcript.tsx",
   "Chat.tsx"
  ]
 },
 {
  "id": "P20",
  "title": "Pasted API key protection",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "desktop Composer paste handler, plugins/secrets (vault), plugins/vault, server message sanitiser",
  "hot": [
   "Composer.tsx"
  ]
 },
 {
  "id": "P21",
  "title": "Question panel and secret-request cards for coding sessions",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "desktop QuestionCard in coding transcript, plugins/code tool set (delegate.ts ORCH), plugins/secrets",
  "hot": [
   "QuestionCard.tsx",
   "claude-code/tools.ts"
  ]
 },
 {
  "id": "P22",
  "title": "Scheduled task fields and destinations",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "plugins/routines, plugins/code delegate.ts, desktop Routines page and session Details",
  "hot": [
   "routines/triggers.ts"
  ]
 },
 {
  "id": "P23",
  "title": "Model picker, options and fallback",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1512",
   "PR1518",
   "S1"
  ],
  "covered": [],
  "touches": "plugins/providers, desktop ModelChip, plugins/code engines, protocol model options",
  "hot": [
   "ModelChip.tsx",
   "protocol/index.ts"
  ]
 },
 {
  "id": "P24",
  "title": "Usage, limits and prices",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "plugins/usage, desktop Usage page",
  "hot": [
   "Usage.tsx"
  ]
 },
 {
  "id": "P28",
  "title": "Background service and run survival",
  "effort": "L",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/daemon (service), packages/desktop/src/main (server spawn), plugins/code resume, shell.ts",
  "hot": [
   "main/server.ts"
  ]
 },
 {
  "id": "P25",
  "title": "Add a project: clone, create, publish, init, folder drop",
  "effort": "M",
  "value": "medium",
  "verify": "mixed",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "packages/server/src/plugins/code (projects routes), desktop NewTabCoding and Welcome pages, main drag-drop handler",
  "hot": [
   "NewTabCoding.tsx"
  ]
 },
 {
  "id": "P26",
  "title": "Open in editor and file links in replies",
  "effort": "M",
  "value": "medium",
  "verify": "mixed",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [
   "A34"
  ],
  "touches": "desktop main ipc.ts (editor arg), Files.tsx, markdown link component, Session header",
  "hot": [
   "Files.tsx",
   "main/openInEditor.ts"
  ]
 },
 {
  "id": "P29",
  "title": "Pull requests page, summary and PR actions",
  "effort": "L",
  "value": "medium",
  "verify": "fake_only",
  "deps": [
   "P04"
  ],
  "gates": [],
  "covered": [],
  "touches": "new plugin plugins/pulls (gh/glab adapters), desktop PR page and Stage tab",
  "hot": [
   "Stage.tsx",
   "tabKinds.tsx"
  ]
 },
 {
  "id": "P30",
  "title": "PR code review and agent hand-off",
  "effort": "L",
  "value": "medium",
  "verify": "fake_only",
  "deps": [
   "P08",
   "P29"
  ],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "plugins/pulls, CodeDiff.tsx reuse, plugins/code session create",
  "hot": [
   "CodeDiff.tsx"
  ]
 },
 {
  "id": "P05c",
  "title": "iOS coding: PR list and read-only browser tab view",
  "effort": "L",
  "value": "high",
  "verify": "mixed",
  "deps": [
   "P05a",
   "P30"
  ],
  "gates": [],
  "covered": [],
  "touches": "ios/Boathouse, ios/BoathouseKit, packages/protocol (shared types only)",
  "hot": []
 },
 {
  "id": "P99",
  "title": "ACP engine and registry (OpenCode, and the long tail)",
  "effort": "L",
  "value": "medium",
  "verify": "fake_only",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/acp-engine (restore), plugins/builtin.ts, plugins/claude-code/engines.ts, packages/protocol/src/index.ts (CODE_ENGINES), plugins/cutengines.test.ts, desktop plugins/acp-engine (restore AcpSettings.tsx)",
  "hot": [
   "claude-code/engines.ts",
   "protocol/index.ts"
  ]
 },
 {
  "id": "P27",
  "title": "MCP server management for coding sessions",
  "effort": "M",
  "value": "medium",
  "verify": "needs_account",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [
   "MCP-OAUTH"
  ],
  "touches": "plugins/mcp, plugins/claude-code browsermcp.ts (strictMcpConfig), desktop Settings Tools page",
  "hot": [
   "claude-code/runner.ts",
   "claude-code/browsermcp.ts",
   "mcp/servers.ts"
  ]
 },
 {
  "id": "P112",
  "title": "Prompt stash",
  "effort": "S",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P18"
  ],
  "gates": [],
  "covered": [],
  "touches": "packages/desktop/src/renderer (lib/composerDrafts.ts, Composer.tsx, tab/Composer.tsx)",
  "hot": [
   "Composer.tsx",
   "appChords.ts"
  ]
 },
 {
  "id": "P31",
  "title": "Files tree",
  "effort": "S",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [
   "A34"
  ],
  "touches": "desktop Files.tsx and tree component, plugins/code file RPC",
  "hot": [
   "Files.tsx"
  ]
 },
 {
  "id": "P32",
  "title": "Tab hover card",
  "effort": "S",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1519",
   "G1"
  ],
  "covered": [],
  "touches": "desktop BrowserStrip.tsx, ui tooltip component",
  "hot": [
   "BrowserStrip.tsx"
  ]
 },
 {
  "id": "P33",
  "title": "Find bar",
  "effort": "S",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "G1"
  ],
  "covered": [],
  "touches": "desktop browser find bar component, main menu",
  "hot": [
   "menuLogic.ts",
   "WebTab.tsx"
  ]
 },
 {
  "id": "P34",
  "title": "Zoom steps, indicator and persistence",
  "effort": "S",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "desktop browser zoom handler and settings, lib/browserTabs.ts",
  "hot": [
   "WebTab.tsx",
   "lib/browserTabs.ts"
  ]
 },
 {
  "id": "P35",
  "title": "Link status bubble, infobar and toast",
  "effort": "S",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "G1"
  ],
  "covered": [],
  "touches": "desktop browser tab component (webview events), ui toast",
  "hot": [
   "WebTab.tsx"
  ]
 },
 {
  "id": "P36",
  "title": "Page, link, image, selection and field context menus",
  "effort": "S",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "packages/desktop/src/main (context-menu), plugins/boathouse-browser, renderer text field menu",
  "hot": [
   "main/webMenu.ts"
  ]
 },
 {
  "id": "P37",
  "title": "Worktree lifecycle, setup progress and cleanup",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [
   "A16"
  ],
  "touches": "packages/server/src/plugins/code (worktrees, cleanup rule), health/backup plugins for storage, desktop settings Worktrees page",
  "hot": [
   "claude-code/worktreefiles.ts"
  ]
 },
 {
  "id": "P39",
  "title": "Project grouping, scoping and bulk actions",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "desktop sidebar components and context menu, plugins/code projects, settings project page (icon/pin/archive)",
  "hot": [
   "Sidebar.tsx"
  ]
 },
 {
  "id": "P38",
  "title": "Send variants: send-and-next and same prompt to several models",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P39"
  ],
  "gates": [],
  "covered": [],
  "touches": "desktop composer + NewTabCoding.tsx, plugins/code session create (batch), sidebar group row",
  "hot": [
   "NewTabCoding.tsx",
   "Composer.tsx"
  ]
 },
 {
  "id": "P40",
  "title": "Per-project defaults and settings inheritance",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/protocol settings registry, plugins/code project store, desktop Settings rows (ui), plugins/mcp for overrides",
  "hot": [
   "settings-registry.ts"
  ]
 },
 {
  "id": "P41",
  "title": "Reply rendering and message actions",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "desktop renderer markdown components (Markdown.tsx, code block, table, mermaid), Transcript.tsx message footer, media viewer",
  "hot": [
   "Markdown.tsx",
   "Transcript.tsx"
  ]
 },
 {
  "id": "P42",
  "title": "Timeline dividers, run lifecycle rows and turn navigation",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [
   "A34"
  ],
  "touches": "desktop Transcript.tsx, plugins/code event rows, protocol event types",
  "hot": [
   "Transcript.tsx",
   "timeline.ts"
  ]
 },
 {
  "id": "P43",
  "title": "Skills in the composer and Bot chat",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1",
   "PR1518"
  ],
  "covered": [],
  "touches": "desktop composer, plugins/packages (skills), plugins/code slash command source",
  "hot": [
   "Composer.tsx"
  ]
 },
 {
  "id": "P44",
  "title": "Visual replies: html_preview self-check",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "plugins/genui, plugins/boathouse-browser (offscreen render), desktop reply renderer",
  "hot": []
 },
 {
  "id": "P45",
  "title": "Terminal usability and management",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518",
   "S1"
  ],
  "covered": [
   "A34"
  ],
  "touches": "desktop Terminal.tsx, dock.ts, keys.ts, plugins/code shell.ts",
  "hot": [
   "Terminal.tsx",
   "tab/dock.ts"
  ]
 },
 {
  "id": "P46",
  "title": "File viewer and editing",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [
   "A34"
  ],
  "touches": "desktop FileViewer, plugins/files viewers, plugins/code file RPC",
  "hot": [
   "Files.tsx"
  ]
 },
 {
  "id": "P102",
  "title": "Coding right panel: tab host, file tabs and preview vs kept tabs",
  "effort": "L",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P31",
   "P46"
  ],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer (components/Stage.tsx, tabKinds.tsx, plugins/claude-code/tab/CodeSessionTab.tsx, Files.tsx, lib/stage.ts)",
  "hot": [
   "Stage.tsx",
   "CodeSessionTab.tsx",
   "tabKinds.tsx",
   "Files.tsx"
  ]
 },
 {
  "id": "P104",
  "title": "Subagent child-thread tabs and click-through",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P102"
  ],
  "gates": [
   "PR1518",
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer/src/plugins/claude-code/tab (AgentsRunning.tsx, subagentModel.ts, components/SubagentTab.tsx), tab kinds from P102",
  "hot": [
   "CodeSessionTab.tsx",
   "Transcript.tsx"
  ]
 },
 {
  "id": "P47",
  "title": "Browser tab management and per-tab utilities",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1519"
  ],
  "covered": [],
  "touches": "desktop BrowserStrip.tsx, lib/browserTabs.ts, Stage.tsx, main menuLogic.ts",
  "hot": [
   "BrowserStrip.tsx",
   "menuLogic.ts",
   "Stage.tsx",
   "lib/browserTabs.ts"
  ]
 },
 {
  "id": "P48",
  "title": "Tab loading, audio, crash and alert indicators",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1519"
  ],
  "covered": [
   "A14"
  ],
  "touches": "desktop BrowserStrip.tsx chips, plugins/boathouse-browser webContents events, main (render-process-gone)",
  "hot": [
   "BrowserStrip.tsx",
   "main/web.ts"
  ]
 },
 {
  "id": "P50",
  "title": "Omnibox behaviour",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "desktop omnibox component, plugins/boathouse-browser search resolution",
  "hot": [
   "Omnibox.tsx"
  ]
 },
 {
  "id": "P51",
  "title": "Site info bubble, security label and permissions UI",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1519",
   "G1"
  ],
  "covered": [],
  "touches": "desktop BrowserToolbar, plugins/boathouse-browser permission handler (#931 prompts)",
  "hot": [
   "main/sitePermsMain.ts",
   "WebToolbar.tsx"
  ]
 },
 {
  "id": "P52",
  "title": "Page dialogs, auth, beforeunload and error pages",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [
   "A14",
   "A25"
  ],
  "touches": "plugins/boathouse-browser (webContents events), main login handler, desktop error page component",
  "hot": [
   "main/web.ts",
   "main/popups.ts"
  ]
 },
 {
  "id": "P88",
  "title": "Bot browser downloads, file pickers and page dialogs",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P52"
  ],
  "gates": [],
  "covered": [],
  "touches": "packages/server/src/plugins/boathouse-browser (tool.ts, session.ts, policy.ts), packages/desktop/src/main (web.ts, downloads.ts, botRelayShim.ts), packages/protocol/src/botRelay.ts",
  "hot": [
   "boathouse-browser/tool.ts",
   "main/web.ts"
  ]
 },
 {
  "id": "P53",
  "title": "Back/forward history, swipe and history page",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "desktop browser toolbar, lib/browserTabs.ts, plugins/favicon/history store, main menu",
  "hot": [
   "WebToolbar.tsx",
   "lib/browserTabs.ts",
   "menuLogic.ts"
  ]
 },
 {
  "id": "P54",
  "title": "App menus, chords and context menus",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P36"
  ],
  "gates": [],
  "covered": [
   "A25"
  ],
  "touches": "packages/desktop/src/main (menu, context-menu, menuLogic.ts), plugins/boathouse-browser, renderer menus",
  "hot": [
   "menuLogic.ts",
   "main/webMenu.ts"
  ]
 },
 {
  "id": "P55",
  "title": "Import signed-in sessions from other browsers",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/chromeimport",
  "hot": [
   "chromeimport/index.ts"
  ]
 },
 {
  "id": "P56",
  "title": "Device toolbar and capture",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "G1"
  ],
  "covered": [],
  "touches": "desktop browser tab component, plugins/boathouse-browser (emulation, capture)",
  "hot": [
   "WebTab.tsx"
  ]
 },
 {
  "id": "P57",
  "title": "Dev servers list and remote localhost",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "plugins/code (servers), desktop browser Servers popover, plugins/devices tunnel",
  "hot": [
   "NewTabPage.tsx"
  ]
 },
 {
  "id": "P58",
  "title": "SnapShots: capture any window into the draft",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/main (capture), plugins/capture, macOS helper in clients/macos",
  "hot": []
 },
 {
  "id": "P59",
  "title": "Agent tools for threads, typed results and outside-agent access",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "plugins/mcp, plugins/code delegate.ts, auth scopes, packages/protocol",
  "hot": [
   "claude-code/outside.ts",
   "claude-code/delegate.ts"
  ]
 },
 {
  "id": "P60",
  "title": "Connection diagnostics and environments page",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "plugins/devices, daemon mesh.ts, desktop Settings Connections page",
  "hot": [
   "plugins/devices/index.ts"
  ]
 },
 {
  "id": "P97",
  "title": "Context-sensitive Chrome chords",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P18"
  ],
  "gates": [],
  "covered": [],
  "touches": "packages/desktop/src/shared/appChords.ts, main/web.ts, main/appKeys.ts, main/menuLogic.ts, renderer Stage.tsx, lib/shortcuts.ts, packages/protocol/src/shortcuts.ts",
  "hot": [
   "appChords.ts",
   "Stage.tsx",
   "menuLogic.ts"
  ]
 },
 {
  "id": "P62",
  "title": "Annotation editor for browser tabs",
  "effort": "L",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P03"
  ],
  "gates": [
   "G1"
  ],
  "covered": [],
  "touches": "desktop browser annotation overlay, plugins/boathouse-browser",
  "hot": [
   "PickOverlay.tsx"
  ]
 },
 {
  "id": "P63",
  "title": "Pop-out windows for chats, sessions and tabs",
  "effort": "L",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "packages/desktop/src/main popout.ts and renderer entry",
  "hot": [
   "main/popout.ts"
  ]
 },
 {
  "id": "P64",
  "title": "Command line: serve, thread, project, usage, doctor",
  "effort": "L",
  "value": "medium",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/daemon (cli.ts), packages/desktop/src/main (shim install), packages/server routes (reuse HTTP API)",
  "hot": [
   "daemon/src/cli.ts"
  ]
 },
 {
  "id": "P65",
  "title": "Simulator/phone panel and agent device tools",
  "effort": "L",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P102"
  ],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "new plugin plugins/devicepanel, desktop panel view",
  "hot": [
   "CodeSessionTab.tsx",
   "tabKinds.tsx"
  ]
 },
 {
  "id": "P87",
  "title": "Browser profiles, Private windows and a second window",
  "effort": "L",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P63"
  ],
  "gates": [
   "PR1519",
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/main (webGuard.ts, web.ts, window.ts, popout.ts), renderer BrowserStrip.tsx, WebTab.tsx, Browser settings page, plugins/chromeimport (import into a chosen profile)",
  "hot": [
   "BrowserStrip.tsx",
   "main/web.ts"
  ]
 },
 {
  "id": "P61",
  "title": "Default browser, link routing and deep links",
  "effort": "M",
  "value": "medium",
  "verify": "mixed",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [
   "A25"
  ],
  "touches": "main (protocol client, open-url), electron-builder config, desktop link router",
  "hot": [
   "main/external.ts"
  ]
 },
 {
  "id": "P123",
  "title": "Voice 1: dictation and local speech models",
  "effort": "L",
  "value": "medium",
  "verify": "mixed",
  "deps": [
   "P18"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/voice (restore) and plugins/transcription, packages/protocol/src/voice, desktop renderer plugins/{voice,dictation}, main/{voice,voiceInput,voicePlugin}.ts, Settings Voice page",
  "hot": [
   "Composer.tsx",
   "settings-registry.ts"
  ]
 },
 {
  "id": "P66",
  "title": "iOS Live Activities, widgets and OS entry points",
  "effort": "L",
  "value": "medium",
  "verify": "needs_account",
  "deps": [
   "P05a"
  ],
  "gates": [],
  "covered": [],
  "touches": "ios/ (ActivityKit, WidgetKit, extensions), server push events",
  "hot": []
 },
 {
  "id": "P67",
  "title": "Tab strip metrics and shape (after PR #1519)",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1519",
   "G1"
  ],
  "covered": [],
  "touches": "desktop BrowserStrip.tsx + stage.css/styles.css (do not delete shared selectors), main window config",
  "hot": [
   "BrowserStrip.tsx",
   "styles.css",
   "stage.css"
  ]
 },
 {
  "id": "P49",
  "title": "Tab strip behaviour and animation",
  "effort": "M",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P67"
  ],
  "gates": [
   "PR1519"
  ],
  "covered": [],
  "touches": "desktop BrowserStrip.tsx, motion.css",
  "hot": [
   "BrowserStrip.tsx",
   "motion.css"
  ]
 },
 {
  "id": "P103",
  "title": "Proactive panels",
  "effort": "S",
  "value": "low",
  "verify": "live",
  "deps": [
   "P102"
  ],
  "gates": [
   "PR1518",
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer/src/plugins/claude-code/sessions (autoOpen.ts, SessionAutoOpen.tsx), tab kinds from P102, settings-registry.ts",
  "hot": [
   "settings-registry.ts"
  ]
 },
 {
  "id": "P114",
  "title": "Thread tags and hidden tags",
  "effort": "S",
  "value": "low",
  "verify": "live",
  "deps": [
   "P39"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/claude-code (store.ts), plugins/botthreads, desktop Sidebar.tsx, settings-registry.ts",
  "hot": [
   "Sidebar.tsx",
   "settings-registry.ts"
  ]
 },
 {
  "id": "P68",
  "title": "Display and accessibility settings",
  "effort": "S",
  "value": "low",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1",
   "G1"
  ],
  "covered": [
   "G1"
  ],
  "touches": "desktop settings Appearance page, styles.css tokens",
  "hot": [
   "styles.css",
   "settings-registry.ts"
  ]
 },
 {
  "id": "P85",
  "title": "Claude native workflow display and stop",
  "effort": "S",
  "value": "low",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer/src/plugins/claude-code/tab (Transcript.tsx, AgentsRunning.tsx), packages/server/src/plugins/claude-code (event rows, stop route)",
  "hot": [
   "Transcript.tsx"
  ]
 },
 {
  "id": "P98",
  "title": "Certificate interstitial: investigate electron#55799, build only if safe",
  "effort": "S",
  "value": "low",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "packages/desktop/src/main/web.ts, main/certErrorGuard.test.ts, renderer fail overlay (WebTab.tsx)",
  "hot": []
 },
 {
  "id": "P107",
  "title": "Worktree layout commands and fast checkout",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [
   "P12",
   "P37"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/claude-code (worktreefiles.ts, wtsafe.ts, project file reader from P12), desktop Settings Projects page",
  "hot": []
 },
 {
  "id": "P115",
  "title": "Sidebar: drag to resize and collapse, footer links, panel animation",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [],
  "gates": [
   "G1",
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer/src/components (Sidebar.tsx, TopRail.tsx, Splitter.tsx, rail-*.css), lib/rail.ts, main/window.ts",
  "hot": [
   "Sidebar.tsx",
   "styles.css"
  ]
 },
 {
  "id": "P69",
  "title": "Browser toolbar and omnibox polish",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [
   "P67"
  ],
  "gates": [
   "PR1519",
   "G1"
  ],
  "covered": [],
  "touches": "desktop BrowserToolbar/Omnibox components and styles",
  "hot": [
   "WebToolbar.tsx",
   "Omnibox.tsx",
   "AddressBar.tsx"
  ]
 },
 {
  "id": "P94",
  "title": "Bookmarks: star, bar, menu and manager",
  "effort": "L",
  "value": "medium",
  "verify": "live",
  "deps": [
   "P67",
   "P69"
  ],
  "gates": [
   "PR1519",
   "G1",
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/bookmarks (new), packages/desktop/src/renderer (WebToolbar.tsx, AddressBar.tsx, new BookmarksBar.tsx, manager page), main/menuLogic.ts, main/chromeOwner.ts",
  "hot": [
   "WebToolbar.tsx",
   "menuLogic.ts",
   "appChords.ts"
  ]
 },
 {
  "id": "P70",
  "title": "Downloads bubble, row and page",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [],
  "gates": [
   "PR1519",
   "G1",
   "S1"
  ],
  "covered": [],
  "touches": "plugins/boathouse-browser downloads, desktop downloads popover and page",
  "hot": [
   "main/downloads.ts",
   "DownloadsButton.tsx"
  ]
 },
 {
  "id": "P71",
  "title": "Mission step contracts and resume",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "plugins/missions",
  "hot": [
   "missions/runner.ts"
  ]
 },
 {
  "id": "P72",
  "title": "Provider accounts, env and subagent approvals",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "plugins/providers, plugins/claude-code and codex-cli, desktop Settings Providers page",
  "hot": []
 },
 {
  "id": "P73",
  "title": "Host pressure, background profiles and diagnostics",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1",
   "PR1518"
  ],
  "covered": [],
  "touches": "plugins/health, plugins/activity, desktop Details panel and Settings Diagnostics (Dev-gated)",
  "hot": [
   "Details.tsx"
  ]
 },
 {
  "id": "P118",
  "title": "Resource monitor and OpenTelemetry export",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [
   "P73"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/health, plugins/activity, packages/desktop/src/main (host signals), desktop Diagnostics page",
  "hot": []
 },
 {
  "id": "P89",
  "title": "Floating preview over chat",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [],
  "gates": [
   "G1",
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer/src/components (Stage.tsx, BotWebHost.tsx, new FloatingPreview.tsx)",
  "hot": [
   "Stage.tsx"
  ]
 },
 {
  "id": "P91",
  "title": "Annotation extras: live style tweaks and voice notes",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [
   "P123",
   "P62"
  ],
  "gates": [
   "G1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer/src/components (PickOverlay.tsx, annotation overlay from P62), packages/server/src/plugins/boathouse-browser",
  "hot": []
 },
 {
  "id": "P92",
  "title": "Draw on attached images",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [
   "P62"
  ],
  "gates": [
   "G1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer/src/components (Composer.tsx attachment chip, plugins/claude-code/tab/Lightbox.tsx, annotation canvas)",
  "hot": [
   "Composer.tsx"
  ]
 },
 {
  "id": "P96",
  "title": "Pinned tabs in the strip",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [
   "P67"
  ],
  "gates": [
   "PR1519"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer (BrowserStrip.tsx, lib/browserTabs.ts, lib/pinnedSites.ts)",
  "hot": [
   "BrowserStrip.tsx"
  ]
 },
 {
  "id": "P105",
  "title": "Multi-repository projects and worktree threads",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P13",
   "P37"
  ],
  "gates": [
   "S1",
   "PR1518"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/claude-code (repos.ts, git.ts, ship.ts, checkpoint.ts, worktreefiles.ts), desktop NewTabCoding.tsx, Settings Projects page",
  "hot": [
   "NewTabCoding.tsx",
   "claude-code/git.ts"
  ]
 },
 {
  "id": "P106",
  "title": "Multi-repository diffs",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [
   "P08",
   "P105"
  ],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer/src/plugins/claude-code (CodeDiff.tsx, diffModel.ts), packages/server/src/plugins/claude-code (routes.git.ts)",
  "hot": [
   "CodeDiff.tsx"
  ]
 },
 {
  "id": "P111",
  "title": "Rich-text Markdown composer",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P06"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer/src/components (Composer.tsx, ComposerShell.tsx, lib/mdShortcuts.ts, new RichComposer), plugins/claude-code/tab/Composer.tsx",
  "hot": [
   "Composer.tsx"
  ]
 },
 {
  "id": "P113",
  "title": "Attachment preview and extra file viewers",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P46"
  ],
  "gates": [
   "PR1518"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/files (readable.ts, thumb.ts, pdf.ts and new viewer routes), desktop plugins/docs/FileViewer.tsx, components/viewer/*, Files.tsx",
  "hot": [
   "Files.tsx"
  ]
 },
 {
  "id": "P127",
  "title": "Theme mode and theme set",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [],
  "gates": [
   "S1",
   "G1"
  ],
  "covered": [],
  "touches": "packages/protocol/src/themes.ts, themeSwift.ts, themeWeb.ts, desktop lib/appearance.ts, context.tsx, styles.css, ios ThemeTokens.swift, clients/browser-extension/themes.js",
  "hot": [
   "themes.ts",
   "styles.css"
  ]
 },
 {
  "id": "P128",
  "title": "Custom theme editor, import and custom CSS",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P127"
  ],
  "gates": [
   "S1",
   "G1"
  ],
  "covered": [],
  "touches": "desktop pages (Appearance), lib/appearance.ts, packages/protocol/src/themes.ts (token validation)",
  "hot": [
   "themes.ts",
   "styles.css"
  ]
 },
 {
  "id": "P129",
  "title": "Open VSX themes, environment themes and agent restyle",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P128",
   "P64"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "desktop pages (Appearance), packages/server (themes route), packages/daemon/src/cli.ts",
  "hot": []
 },
 {
  "id": "P77",
  "title": "Streamed browser tabs for phone/other desktops",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P05c"
  ],
  "gates": [],
  "covered": [],
  "touches": "plugins/boathouse-browser (screencast), protocol, ios client",
  "hot": [
   "boathouse-browser/relay.ts"
  ]
 },
 {
  "id": "P90",
  "title": "Browser screen recording (owner and Bot)",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P56"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer (WebTab.tsx recorder), packages/server/src/plugins/boathouse-browser (tool.ts), plugins/capture",
  "hot": [
   "boathouse-browser/tool.ts",
   "WebTab.tsx"
  ]
 },
 {
  "id": "P95",
  "title": "User tab groups",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P47",
   "P49",
   "P67"
  ],
  "gates": [
   "PR1519",
   "G1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer (BrowserStrip.tsx, lib/browserTabs.ts, browserstrip.css, new GroupBubble.tsx)",
  "hot": [
   "BrowserStrip.tsx"
  ]
 },
 {
  "id": "P119",
  "title": "Linux memory-pressure protection for the daemon",
  "effort": "S",
  "value": "low",
  "verify": "mixed",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "packages/daemon/src (service.ts systemdUnit, spawn.ts, cli.ts)",
  "hot": []
 },
 {
  "id": "P110",
  "title": "MCP Apps inside coding sessions",
  "effort": "M",
  "value": "low",
  "verify": "mixed",
  "deps": [],
  "gates": [
   "PR1518"
  ],
  "covered": [
   "MCP-APPS"
  ],
  "touches": "packages/server/src/plugins/claude-code (runner.ts, sdkmsgs.ts), desktop renderer plugins/mcp (created by MCP-APPS), tab/Transcript.tsx",
  "hot": [
   "Transcript.tsx"
  ]
 },
 {
  "id": "P120",
  "title": "Shared terminals and read-only viewers (off by default)",
  "effort": "M",
  "value": "low",
  "verify": "mixed",
  "deps": [
   "P28",
   "P45"
  ],
  "gates": [
   "S1",
   "PR1518"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/claude-code (term.ts, termroutes.ts, shell.ts), packages/protocol scopes, desktop tab/Terminal.tsx",
  "hot": [
   "Terminal.tsx"
  ]
 },
 {
  "id": "P74",
  "title": "@ mentions, model chips, thread and PR references",
  "effort": "M",
  "value": "low",
  "verify": "mixed",
  "deps": [],
  "gates": [],
  "covered": [],
  "touches": "desktop composer mention extension, protocol mention types, plugins/code delegate_task args",
  "hot": [
   "Composer.tsx",
   "lib/mentions.ts"
  ]
 },
 {
  "id": "P75",
  "title": "Updates, About and provider CLI maintenance",
  "effort": "M",
  "value": "low",
  "verify": "mixed",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/main (updater), plugins/providers CLI probes, desktop Settings About page",
  "hot": [
   "main/updater.ts"
  ]
 },
 {
  "id": "P124",
  "title": "Voice 2: Apple on-device speech, Dictate anywhere, instant commands",
  "effort": "L",
  "value": "low",
  "verify": "mixed",
  "deps": [
   "P123"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/native/stt (restore), main/{appleStt,appleSttWire,dictationPlugin,commands,actProc}.ts, renderer plugins/{dictation,commands}",
  "hot": []
 },
 {
  "id": "P125",
  "title": "Voice 3: Talk mode, spoken replies and wake phrase",
  "effort": "L",
  "value": "low",
  "verify": "mixed",
  "deps": [
   "P123"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/native/{ptt,wake}, main/{wake,ptt}.ts, renderer lib/talk, components/TalkProvider.tsx, packages/server/src/plugins/voice (speak route)",
  "hot": []
 },
 {
  "id": "P126",
  "title": "Voice 4: iOS Talk, hands-free and Call Tabs control",
  "effort": "L",
  "value": "low",
  "verify": "mixed",
  "deps": [
   "P05a",
   "P125"
  ],
  "gates": [],
  "covered": [],
  "touches": "ios/Boathouse, ios/BoathouseControls, ios/BoathouseKit",
  "hot": []
 },
 {
  "id": "P108",
  "title": "PR extras: strip agent credits on merge, PR artifacts tab",
  "effort": "M",
  "value": "low",
  "verify": "fake_only",
  "deps": [
   "P29"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/claude-code/forge (github.ts), the PR page from P29",
  "hot": []
 },
 {
  "id": "P116",
  "title": "Reset credits and external quota sources",
  "effort": "M",
  "value": "low",
  "verify": "fake_only",
  "deps": [
   "P24"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/usage, plugins/providers, desktop Usage page and Settings Usage sources",
  "hot": []
 },
 {
  "id": "P76",
  "title": "Webhook hardening",
  "effort": "M",
  "value": "low",
  "verify": "fake_only",
  "deps": [],
  "gates": [],
  "covered": [
   "A36"
  ],
  "touches": "plugins/routines (webhook route), plugins/watches",
  "hot": [
   "routines/triggers.ts"
  ]
 },
 {
  "id": "P93",
  "title": "Preview tunnel, port forwarding and terminal-opened pages",
  "effort": "M",
  "value": "low",
  "verify": "fake_only",
  "deps": [
   "P57",
   "P64"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/devices (tunnel), packages/daemon/src (cli.ts shim), plugins/claude-code/term*.ts, desktop Servers popover",
  "hot": []
 },
 {
  "id": "P100",
  "title": "ACP vendor profiles: Antigravity, Pi, Kiro, Muse, fx",
  "effort": "L",
  "value": "low",
  "verify": "fake_only",
  "deps": [
   "P99"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/acp-engine (profiles/*), desktop plugins/acp-engine, model picker groups (plugins/claude-code/tab/ModelChip.tsx)",
  "hot": []
 },
 {
  "id": "P101",
  "title": "Cursor SDK engine (Grok Build)",
  "effort": "L",
  "value": "low",
  "verify": "fake_only",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/cursor-engine (restore), packages/server/package.json, plugins/builtin.ts, desktop plugins/cursor-engine (restore)",
  "hot": []
 },
 {
  "id": "P109",
  "title": "Stacked pull requests",
  "effort": "L",
  "value": "low",
  "verify": "fake_only",
  "deps": [
   "P29",
   "P30"
  ],
  "gates": [],
  "covered": [],
  "touches": "packages/server/src/plugins/claude-code/forge, PR page from P29/P30",
  "hot": []
 },
 {
  "id": "P78",
  "title": "SSH-managed environments and remote server update",
  "effort": "L",
  "value": "low",
  "verify": "fake_only",
  "deps": [],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "plugins/devices, packages/daemon",
  "hot": [
   "plugins/devices/index.ts"
  ]
 },
 {
  "id": "P121",
  "title": "Remote device sources for the device panel",
  "effort": "L",
  "value": "low",
  "verify": "fake_only",
  "deps": [
   "P65",
   "P78"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/devicepanel (from P65), plugins/devices",
  "hot": []
 },
 {
  "id": "P79",
  "title": "Issues page and session links",
  "effort": "L",
  "value": "low",
  "verify": "fake_only",
  "deps": [
   "P29"
  ],
  "gates": [
   "S1",
   "PR1518"
  ],
  "covered": [],
  "touches": "plugins/pulls or new plugins/issues, plugins/mcp connectors",
  "hot": []
 },
 {
  "id": "P82",
  "title": "Durable workflow runtime (Labs, off by default)",
  "effort": "L",
  "value": "low",
  "verify": "fake_only",
  "deps": [
   "P71"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/workflows (new), reuse plugins/missions/runner.ts and plugins/recovery/journal.ts; packages/protocol; Labs row in settings-registry.ts",
  "hot": [
   "settings-registry.ts"
  ]
 },
 {
  "id": "P83",
  "title": "Workflow signals, durable store and concurrency pools",
  "effort": "M",
  "value": "low",
  "verify": "live",
  "deps": [
   "P82"
  ],
  "gates": [],
  "covered": [],
  "touches": "packages/server/src/plugins/workflows (new, same plugin as P82)",
  "hot": []
 },
 {
  "id": "P84",
  "title": "Workflows page, definitions editor and authoring skill",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P82",
   "P83"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer/src/plugins/workflows (new), pages (Labs), packages/server/src/plugins/workflows, plugins/packages (skill)",
  "hot": []
 },
 {
  "id": "P117",
  "title": "Secret providers (1Password) and secret references",
  "effort": "M",
  "value": "low",
  "verify": "needs_account",
  "deps": [
   "P20"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/secrets, plugins/vault (resolve.ts), desktop pages/settingRow.tsx credential rows",
  "hot": []
 },
 {
  "id": "P122",
  "title": "Agent-made Home Screen widgets (iOS)",
  "effort": "L",
  "value": "low",
  "verify": "needs_account",
  "deps": [
   "P05a",
   "P66"
  ],
  "gates": [],
  "covered": [],
  "touches": "ios/BoathouseControls and widget extension (new), packages/server (widgets tool in plugins/core/widgets.ts), packages/protocol",
  "hot": []
 },
 {
  "id": "P81",
  "title": "Multi-machine delegation and load balancing",
  "effort": "L",
  "value": "low",
  "verify": "needs_account",
  "deps": [
   "P60"
  ],
  "gates": [],
  "covered": [],
  "touches": "plugins/devices, plugins/code delegate.ts, bridgePlacement.ts",
  "hot": [
   "claude-code/delegate.ts"
  ]
 },
 {
  "id": "P86",
  "title": "MCP gateway and agent-added MCP servers (Labs, off by default)",
  "effort": "L",
  "value": "low",
  "verify": "needs_account",
  "deps": [
   "P27"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/server/src/plugins/mcp (servers.ts, new gateway.ts), plugins/claude-code/browsermcp.ts, desktop Labs page",
  "hot": [
   "mcp/servers.ts",
   "claude-code/browsermcp.ts"
  ]
 },
 {
  "id": "P130",
  "title": "Interface language 1: string extraction tooling, picker and Settings",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P126",
   "P129"
  ],
  "gates": [
   "S1"
  ],
  "covered": [],
  "touches": "packages/desktop/src/renderer (new lib/i18n, pages/Settings*.tsx), main/menuLogic.ts, scripts (extract)",
  "hot": [
   "styles.css",
   "settings-registry.ts"
  ]
 },
 {
  "id": "P131",
  "title": "Interface language 2: chat, coding and Bot surfaces",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P130"
  ],
  "gates": [],
  "covered": [],
  "touches": "packages/desktop/src/renderer (components, plugins/claude-code), packages/protocol, packages/server notices",
  "hot": [
   "Transcript.tsx",
   "Composer.tsx",
   "Sidebar.tsx"
  ]
 },
 {
  "id": "P132",
  "title": "Interface language 3: browser, Stage and remaining surfaces",
  "effort": "L",
  "value": "low",
  "verify": "live",
  "deps": [
   "P131"
  ],
  "gates": [],
  "covered": [],
  "touches": "packages/desktop/src/renderer (components, plugins), main/webMenu.ts, ios (separate catalog, out of scope)",
  "hot": [
   "BrowserStrip.tsx"
  ]
 }
]
```
