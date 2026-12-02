# Features

A running list of Boathouse features: what is planned for later and why. Specs for features in progress live in `docs/superpowers/specs/`.

Testing: per-PR scoped QA and the nightly full suite are described in [docs/testing.md](testing.md).

All UI work must follow the [UI design rules](ui-rules.md).

## Next

- **Slash commands in the ⌘T search bar**: typing `/` in the ⌘T search runs the same commands as the chat composer, so you don't have to click into a chat first.
  - Must accept: `/code`, `/library` (alias `/lib`), `/details`, `/knowledge`, `/computer`, `/memory`, `/guide`, `/dev`, `/help`, plus plugin commands. Pane commands open that tab of the right pane for the current Bot (`PANE_TABS` in `lib/paneTabs.ts`: Details, Meetings, Subagents, Coding, Library, Computer, Context).
  - Show matching commands with their descriptions as you type; prefix matching (`/li` suggests `/library`); Enter runs the command; Escape returns to normal search. Text not starting with `/` still searches as now.
  - Reuse the composer's registry (`lib/commands.ts`, `lib/pluginCommands.ts`) instead of a second list. Commands that need a chat (`/clear`, `/stop`, `/model`, `/plan`) act on the current Bot's chat, or are hidden if no chat is open.
  - Add aliases to the registry where missing (`library` → `lib`; check that `details`, `knowledge`, `computer` exist as commands, since the guide lists `/knowledge` and `/computer` but `commands.ts` may only have some of them).
  - Where: the ⌘T search UI (probably `components/Switcher.tsx`; the ⌘T handler wasn't found by grep, so confirm first).
  - Done when: `/lib` + Enter in ⌘T opens the Library tab, `/code` opens Coding, unknown `/xyz` shows "No command", and a unit test covers parsing and aliases.
- **Standalone terminal tab**: a plain shell tab you can open any time, like the ⌘J terminal in a coding session but without starting a coding session.
  - Opens a login shell (zsh on the Mac, the default shell on Linux) on a chosen computer, in a chosen folder (default: home, or the current repo).
  - Several terminals at once, each its own tab; closing the tab ends the shell (with a confirm if a process is running).
  - Reuse the existing pieces: `plugins/coding/TermView.tsx` (xterm over a pty websocket) and the tab handling in `plugins/coding/CodingTerminals.tsx`; the server already runs ptys for coding sessions.
  - Open it from ⌘T (`/terminal`), a keyboard shortcut, and a "New terminal" entry in the New tab.
  - Safety: it's a full shell under the owner's account, so it's owner-only (Bots can't type into it unless it's handed over the same way browser tabs are), and it works on a paired remote computer only after that computer is approved.
  - Done when: open terminal, run `ls` and `vim`, resize the window and the shell reflows, and close it with no orphaned process left behind.
- **Chat window controls in fullscreen**: the Bot chat that sits over a fullscreen view gets back a way to expand it, more see-through, and a position you choose.
  - Expand handle (pick one, or both behind a setting): bring back the **side tab on the right edge** that expands the chat window, or bring back the **center pill** that does the same. Either works with mouse and keyboard and shows its state (collapsed or expanded).
  - Opacity: in fullscreen, turn the chat window's background down a bit so the page behind shows through (start around 85-90%, like `.chat-float .btn` already uses `color-mix(... 88%, transparent)` in `styles.css`). Text stays fully opaque and readable; it goes back to full opacity on hover or focus.
  - Position setting: new option in Settings for where the chat window sits in fullscreen (e.g. bottom right, bottom left, bottom center, right edge). Remembered across restarts; the side tab or pill follows the chosen side.
  - Where: chat is `components/Chat.tsx` (top-right toggle in `.chat-float`, `styles.css` ~506-511 and 2146), fullscreen overlay is `components/FullView.tsx` (`.fullview`, z-index 60, `styles.css` 192). The overlaid chat window and the removed side tab and pill weren't found by grep (searched pill, overlay, float, edge), so look in git history for the removal commit first and restore from there.
  - Done when: in fullscreen the chat is see-through at rest and solid on hover, the side tab or pill expands and collapses it, and changing the position setting moves it right away and survives a restart.
- **⌘O opens files in a tab, and a new key map for switching and fullscreen**: open any file (md, pdf, images, code, csv) in a Boathouse tab with ⌘O, retire ⌘U / ⌘I / ⌘O as switch keys, and make ⌘I cycle normal → split → fullscreen.
  - ⌘O: a file picker (plus recent files) on the current computer opens the file in a tab, using the existing `Viewer` (md, pdf, canvas, text and code already render there). Paired remote computers work too, by browsing that machine. Dragging a file onto the window does the same.
  - Retire ⌘U / ⌘I / ⌘O as switch keys. Checked in this checkout (`plans-background-work`, Nov 30): only ⌘I is bound (`components/Chat.tsx:110`, toggles the right pane); ⌘U and ⌘O aren't bound anywhere in `packages/desktop`, so find where the switch behavior lives (another branch or the Tabs stage) before removing it.
  - Switching instead. Keys already in use: ⌘1-9 Bots, Ctrl-Tab recent Bots, ⌘⌥↑/↓ next or previous Bot, ⌘←/→ neighboring pane, Ctrl-1-9 sections, ⌘K switcher. Use the browser standard **⌘⇧[ / ⌘⇧]** for previous or next tab and **⌘W** to close a tab; all are free today.
  - ⌘I cycles the view: normal (chat only) → split (chat plus the right pane) → fullscreen (`FullView`) → normal. With three views you're never more than two presses away. Each press briefly shows a small pill naming the view ("Split", "Fullscreen") so you know where you are in the cycle.
  - Esc always goes back to normal from split or fullscreen, so you never cycle around to get out. ⌘⇧I stays as a direct jump to fullscreen (unused now). Leave ⌃⌘F to macOS for full-screening the whole window. Open question: if the usual move is normal ↔ split, cycling into fullscreen will feel wrong; fall back to ⌘I as a split toggle plus ⌘⇧I for fullscreen.
  - Put every binding in one table (extend `keyAction` in `lib/keynav.ts`) and show it in Settings and `/help`, so keys can't collide again.
  - Done when: ⌘O opens a .md and a .pdf in tabs, ⌘⇧[ / ] move between them, ⌘I cycles normal → split → fullscreen → normal with the pill showing, ⌘⇧I jumps to fullscreen, Esc returns to normal from either, ⌘U does nothing, and a keynav unit test covers each key.

- **Token and cost telemetry**: see what each turn and each tool call costs, so expensive habits (browser clicking, big file reads) are visible instead of guessed at.
  - Per turn: input, cached input, output tokens, estimated cost, and model. Per tool result: size in tokens and which tool produced it.
  - Per Bot and per day: totals, cache hit rate, and the top tools by tokens. Show it in dev mode (⌘⇧T) and as a small line on each turn; full table in Settings.
  - Record it from the provider's usage fields (don't estimate when real numbers exist); check first whether usage is already stored somewhere in the server.
  - Done when: a turn shows its tokens and cost, a tool result shows its size, and a per-Bot daily total matches the provider's reported usage.

- **Compact read for the browser**: a `read_page` / `get_text` mode that drops what the Bot rarely needs: site navigation, sidebars, footers, cookie banners, repeated menus (e.g. Canvas's left nav and course menu on every page).
  - Keep the main content and the interactive elements inside it; say what was dropped ("nav and sidebar hidden, 84 elements") so the Bot can ask for the full page.
  - Default to compact; full read on request. Prefer a page's JSON API when one exists (Canvas `/api/v1/...`), since it's smaller than any page.
  - Done when: a Canvas assignment page read is measurably smaller (use the telemetry above) with the same task still doable.

- **Context stripping that respects prompt caching**: remove what's no longer needed from a Bot's context (old tool results, page dumps, file reads that were already saved to a file, superseded versions of a document) without throwing away the provider's prompt cache.
  - Providers cache the prompt from the start up to a point; changing anything earlier invalidates everything after it. So: strip **before** a result enters context (compact at insertion, cap size, keep a handle like `output_read` to fetch the rest), which never breaks the cache.
  - For older content, strip in **batches at the same moments context is already folded** (summary blocks), not one message at a time, so the cache is rebuilt once instead of on every turn.
  - Keep the stable parts at the top and unchanged turn to turn (system prompt, tool list, memory block), and put changing blocks (jobs, computers, viewing) as late as possible so they don't break the cached prefix.
  - Rules for what's strippable: tool results older than N turns whose content was saved elsewhere or summarized; repeated status blocks (only the latest one matters); large raw outputs once a smaller answer was derived from them.
  - Done when: telemetry shows a lower average input per turn and an equal or higher cache hit rate on a long chat like this one.

- **Subscription usage monitors in Settings**: a Usage section in Settings showing how much of each AI subscription and API account the app is using, so Nate can see limits coming before a Bot or coding session stops mid-task.
  - One card per account the app runs on (e.g. Claude, Codex/ChatGPT, API keys), including each profile when there are several (work, personal).
  - For plan subscriptions: usage against the current window's limit (e.g. the 5-hour and weekly limits), percent used, and when it resets. For pay-as-you-go API keys: spend this day and month in dollars.
  - Split by Bot, coding session and routine, so it's clear what is using it up (reuse the token telemetry above).
  - Optional alerts at a set level (e.g. 80%), and when a limit is hit, say which account and when it resets instead of a generic error.
  - Use the provider's own reported usage or rate-limit headers where available; show "estimated" when the number is computed locally.
  - Done when: Settings shows each connected account with current usage, its limit or spend, and reset time, and the numbers match the provider's own usage page.

- **Autofill for logins**: saved logins fill in on their own, like a password manager, both in the owner's browser tabs and in a Bot's tabs, so a sign-in wall doesn't stop work or need Nate to type it again.
  - Save: offer "Save login?" after Nate signs in on a site in a Tabs browser tab; store username and password encrypted in the vault (same place as other saved secrets), keyed by site (eTLD+1, e.g. `instructure.com`). Import from the macOS Keychain / iCloud Passwords or a password-manager CSV as a later step.
  - Fill: on a login form for a saved site, the owner's tab shows a fill suggestion on the username field; in a Bot's tab it fills automatically only for sites Nate has shared with that Bot (reuse the existing `request_login` / "Always" sharing list). The password goes from the vault straight into the page; it never enters the Bot's context, tool results, logs or screenshots.
  - Never fill on a different domain than the one saved (phishing guard), on http pages, or inside cross-origin iframes. Bank and payment sites stay excluded for Bots, like hand-over is today.
  - Duo / 2FA / captchas are still handed back to Nate (`handoff`); autofill only removes the typing step. Passkeys are a later step.
  - Manage in Settings: list of saved logins per site, which Bots may use each, last used, edit and delete.
  - Done when: sign in to a site once and save it; a new Bot tab on a shared site reaches the 2FA step (or signs in) with no typing; the password doesn't appear in the Bot's transcript or logs; an unshared Bot gets the `request_login` card instead; and a lookalike domain gets no fill.

- **Drag files out of the browser's Downloads**: each item in the Tabs browser's downloads list can be dragged like a file in Finder.
  - Drop targets: Finder or the desktop (copies the file), a chat composer (attaches it), a Bot's Files / Library (uploads it), and other apps (Mail, Preview) through the normal OS file drag (Electron `webContents.startDrag` with the downloaded file's path and its icon).
  - An unfinished or failed download can't be dragged; show it as not draggable.
  - Where: the downloads list wasn't found by grep on `download` in `components/` (Nov 30), so find the browser's downloads panel first.
  - Done when: a finished PDF drags from Downloads to the Desktop, into a chat as an attachment, and into a Bot's Files, and an in-progress one doesn't drag.

- **Tab strip fits every tab**: when there are too many tabs, they shrink to fit the strip instead of overflowing or scrolling, like Chrome.
  - Tabs share the width equally, down to a minimum (about icon plus a few characters); the title truncates with an ellipsis, and below the minimum only the favicon shows. The active tab keeps its close button; others show it on hover.
  - While closing tabs with the mouse, don't re-expand the rest until the pointer leaves the strip, so the next close button stays under the cursor.
  - Done when: open 30 tabs and all are visible with no horizontal scroll, titles truncate cleanly, and closing several in a row keeps the close button under the pointer.

- **Tab strip cleanup**:
  - Remove the tab-switcher drop-down arrow to the right of the "+" (new tab) button. Switching stays on the keyboard and ⌘K / ⌘T.
  - The horizontal "⋯" menu that sits to the right of "+" (and of that drop-down) becomes a vertical "⋮" button in the same spot, right after "+", with the same menu items.
  - Done when: no drop-down arrow next to "+", the "⋮" sits right after "+" with the same menu, it works by keyboard (focusable, Enter opens), and the tabs do not shift otherwise.

## Frictions

Things in the app that don't work or that Nate disagrees with. Newest first. Add the date, what happened, and what it should do instead.

- **2026-11-30: Library shows folders twice.** A Bot's Library has a grid of rounded folder cards on top (e.g. `runs/run-mwkyyequ`, "Empty folder") and then a collapsible **Folders** tree below with the same folders, each closed behind its own chevron. Run folders that hold nothing still get a card each. Should: drop the rounded folder cards; show one folder tree that is always expanded (no "Folders" disclosure, folders open by default); hide empty folders, or clean up empty `runs/` folders automatically. Likely in `components/BotFiles.tsx`.
- **2026-11-30: Session-end lines in chat show debug text.** When the Kigo session ended, the chat got a collapsed raw line, `▶ Claude Code finished "Kigo: review unmerged product-write-in branch" (f26-Kigo · kigo-review-unmerged-product-…`, cut off mid-word with repo and worktree names. The answer echo under the question card was also doubled ("✓ what do you suggest / what do you suggest"). Should: hide the raw line and have the Bot say in one or two plain sentences what the session found and what's left. Show each answer once.
- **2026-11-30: Shells started by the app get a bare PATH.** Coding sessions and the Bot's `host_shell` on the Mac only get `/usr/bin:/bin:/usr/sbin:/sbin`, so Homebrew, nvm and `~/.local/bin` tools look missing: `gh` (installed at `/opt/homebrew/bin/gh` and logged in as natejly), `uv`, `pnpm`, `node`. The Bot told Nate "`gh` isn't installed" when it was, and the Kigo session spent turns hunting for tools. Should: start shells with the user's login PATH (e.g. run through `zsh -lc`, or read it once from the login shell and pass it on), on every paired computer.
- **2026-11-30: "Cut short" in a coding session is unclear.** Nate sent a long message into the Kigo session mid-turn. The bubble showed his text clipped mid-word ("...should sh") with a grey "Cut short" under it, so it looked like his message was truncated. Most likely the label meant the session's running turn was interrupted by his message, but nothing says which. Should: never clip the owner's own message (show it in full, or with a "Show more"), and replace "Cut short" with plain words next to the right thing, e.g. "Stopped to read your message" on the session's turn.
- **2026-11-30: A coding session can't be opened in a folder without sending it a prompt.** To just look at a repo (e.g. view a branch's diff in `~/f26-Kigo`), a session has to be started with a brief, so it goes off and does work. Should: open a coding session in any folder idle, showing the files, diff and terminal, with no prompt sent until Nate types one.
- **2026-11-30: Opening a new folder in a coding session needs an Allow tap.** Asking the Bot to open `~/f26-Kigo` (a git repo on the Mac) in a coding session stopped on an "Allow f26-Kigo" card, even with Act on its own turned on. Should: when Act on its own is on, open any existing folder on a paired computer without a card. Keep the card only for the actions that still need Nate (sending as him, payments, force pushes or hard resets, saved secrets).
- **2026-11-30: Bots can't see Claude Code started from a terminal.** A `claude` run in a terminal (including the coding tab's terminal) is invisible to Bots. They can't read or type into it unless it's imported. Should: show running terminal sessions in `code_status` and let the owner hand one to a Bot in one click.
- **2026-11-30: A server restart killed a running coding session.** The ad-blocker session was "interrupted by a server restart" overnight, with no automatic resume. Should: resume, or at least say what was lost.
- **2026-11-29: The code tool couldn't open a repo that exists on the Mac.** Starting a session on `~/Desktop/Thesis` failed four times. The tool checked sliger and the approved-repo list, said "not a git repo" (wrong: it is one on the Mac), and the Bot couldn't pick the machine. Should: find the folder on whichever paired computer has it, and give an accurate error.
- **2026-11-29: Bots get "you said you would act" nags when they're only waiting on the owner.** A turn that's correctly waiting for a reply gets re-prompted, which leads to repeated messages. Should: recognize an explicit "waiting on you" ending.

## Later

- **Hosted Boathouse server**: deploy a Boathouse server to online hosting so bots, routines and tasks keep running asynchronously when the main Mac is asleep or offline. Later goal, not for now.
  - Considerations: the hosted server would take the hub role (and needs a clean way to move it between the Mac and the host); secrets and the vault key (`secrets.key`) would have to live on or be unsealed by the host; bot computers (Docker display, Chromium, VNC) would run on the host.
  - It conflicts with the iOS spec's no-cloud rule (no relay, cloud component or account), which would need revisiting.
- **Self-hosted ntfy for phone push**: the Mac runs ntfy (`brew install ntfy`) listening on its tailnet address with `upstream-base-url: https://ntfy.sh`. Only a tiny wake-up poll request (a topic hash) goes through ntfy.sh so Apple push can deliver background alerts on iPhone; the message content stays on the Mac and the ntfy app fetches it over Tailscale. The phone's ntfy app subscribes to the Mac's address. Effort: under an hour.
  - Boathouse changes: point the notify server setting at the Mac's ntfy, and fix the hardcoded `ntfy://ntfy.sh` link in `packages/server/src/plugins/devices/index.ts`.
  - Unknown: whether the ntfy iOS app accepts a plain-HTTP server, since HTTPS certificates are off on Kyle's tailnet. If not, the fix is asking Kyle to enable tailnet HTTPS certificates.
  - Separately, later: Boathouse's own in-app push via APNs, which needs a paid Apple developer account (M to L).
- **Recursive self-improvement**: a loop where the agent reviews its own performance, spots weaknesses, writes fixes or new skills, tests them against recorded runs, and merges the ones that pass into its own prompt or codebase.
  - Guardrails: it cannot rewrite its safety rules or delete its own memory, and every self-change is logged and reversible.
  - Hard problem: telling real improvement apart from overfitting to recent tasks.
