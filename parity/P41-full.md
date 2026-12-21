## P41 Reply rendering and message actions (rest)

**Rows built in this pass** (on top of #1552: wrap toggle, markdown preview, Mermaid Retry, table copy menu, alerts)
- composer-chat-06: heading ids and `#` anchors (also `#slug` links scroll in the reply); Claude "Insight" fences as a callout; thread chips (`boathouse://thread/<bot>/<session>`); `t3-citation://` quote chips; Codex `::artifact-template{}` cards with Use template (Bot composer and coding composer); right-click menu on every link (Open, Open beside, system browser, Copy link); selection copy keeps Markdown (plain text and HTML); per-block `dir="auto"` for right-to-left text. Coding replies (PlainMarkdown) now get the same code blocks, tables, callouts and headings, with no network fetches.
- composer-chat-07: word wrap follows P68's "Wrap long code lines" setting; "Run" on shell blocks in a coding tab (pastes into the tab's dock terminal).
- composer-chat-09: Copy as image (PNG, drawn on a canvas).
- composer-chat-12: shared image viewer (zoom by click, Ctrl+scroll, pinch, +/-/0, drag pan, Save, Copy image, Copy path or link, Add to chat, right-click menu, previous/next) used by the coding lightbox, message thumbnails and images in replies; inline video and audio in replies; video/audio Retry in both Bot replies and coding media rows.
- composer-chat-13: hover footer with Read aloud (system voice), a time following P68's Time format setting, "(empty response)", Copy message and Fork from this response in coding replies.
- composer-chat-14: sender labels (Agent, Automation) with Open automation, Copy prompt and time on coding prompts, Steer / "Steer, waiting to be read" labels (Bot and coding).
- composer-chat-08: already complete (Show code, Open larger, Retry).

**Left out**
- composer-chat-13 Fork in Bot chats: T3 offers it only where the provider forks; a Bot has one chat, so no provider supports it (coding replies have it).
- composer-chat-06 PR link/unlink: the pull-request link card (PrLink) exists; link/unlink is owned by the pulls package and was not touched.

**Settings added**: none (P68's Time format and Wrap long code lines are used).

**Tests changed on purpose**: sendState (steer now has a label, T3), codeTab rows carry `at`.

**QA later**: each link/context menu; Insight fence from Claude; a template line from Codex; image viewer zoom/pan/Save/Copy/Add to chat in Bot chat and coding; video Retry on a broken clip; Run on a bash block pastes into the dock; Read aloud; time format; selection copy paste; coding code blocks in light/dark/glass; Copy as image pastes.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
