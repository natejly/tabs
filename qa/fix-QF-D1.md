# QF-D1: MCP apps and views (taint, Skip, links, SSRF, secrets)

Branch fix/qa-qf-d1, worktree wt.noindex/qf-qf-d1. Findings from audit-1219/qa/sec-3.md, checked against the code.

## Fixed

| id | what was wrong | fix | test |
|---|---|---|---|
| sec-3-01 | A view's `ui/update-model-context` text went into the Bot's system prompt as plain prose with no fence and no taint. | `appContext` (plugins/mcp/app.ts) fences it in `<mcp-view-context server="...">`, escapes any open or close tag inside it and names the server. The `/context` route (plugins/mcp/approutes.ts) calls `ctx.loop.taintChat` for the Bot chat that will read it, with the server's plugin id as source. | mcp-apps.test.ts "view model context is fenced ... and taints the chat" |
| sec-3-02 | The coding-session copy of that text rode the owner's next message with the session still marked clean. | `taintFromView` (claude-code/routes.mcpapps.ts) sets `tainted` and a `mcp-app:<server>` taint source on the live session record when text is stored, and when a `ui/message` is sent. | claude-code/viewsec.test.ts "a view's model context or message taints the session" |
| sec-3-03 | Under Skip, a coding view's tool calls and `ui/message` ran with no card (the message then read "approved by the owner"). | `ask()` (claude-code/prompts.ts) takes `view: true`: Skip, the session allow list, "approved at start", Auto rules and the gate's own Skip (`skip: false`) never waive it; turning Skip on later does not approve a pending view card. Both view routes pass it. The Bot's own calls are unchanged. | viewsec.test.ts "Skip waives the Bot's own MCP call but not the same call asked for by an app view" (fails on the old prompts.ts) |
| sec-3-04 | `ui/open-link` opened the default browser at once. | The card shows "<server> wants to open <full URL>" with Open and Not now; Open opens the page in the app's own browser (`openWebTab`). One question at a time, a second request is refused. host.ts also refuses non-http(s), URLs with a login, non-strings and anything over 2048 characters. | desktop test/mcpHost.test.ts "open-link takes http and https only" (extended) |
| sec-3-05 | Package server first connect and Accept changes skipped the public-host check. | `pkgGuard` runs `assertPublicHost` in `connectFirst`, `peekRec` and `session()`; `peek` passes `strict` (no redirects) for package servers. | mcppkgguard.test.ts: private address refused before any request leaves (fails on the old code) for connect and accept; redirect not followed |
| sec-3-06 | Shared code-mcp servers (with tokens) went to Bot-started and tainted sessions. | `sessionServers` takes `trusted`; the runner passes `originOf(s) === 'user' && !s.tainted`. An untrusted session gets only servers the owner switched on for that session by hand (the per-thread switch is the ask); a note says why a server was left out. | code-mcp.test.ts "a Bot-started or tainted session gets a shared server only when ..." |
| sec-3-09 | The elicitation secret filter read field names only; http link cards were allowed. | One shared `secretish` and `elicitUrl` (claude-code/elicit.ts), used by the MCP path and the coding-session path. Form refused when the message, a name, title, description, enum label or choice says password/key/token/PIN/OTP/code/payment (camelCase, snake, kebab, width and zero-width spellings), or when any default, example or choice is shaped like a key. Links must be https, or http to localhost, 127.0.0.1 or [::1], with no login. The URL on the card is no longer cut off. | mcp/elicit.test.ts (two new tests, real server); viewsec.test.ts unit test for both helpers |
| sec-3-10 | Imported entries kept secrets in `args` and the URL, stored them unsealed and sent them to the page. | New code-mcp/lift.ts finds `--token x`, `--api-key=x`, `Authorization: Bearer x`, `X-Api-Key: x`, bare `Bearer x`, key-shaped values, `user:pw@` and `?key=x` in a URL. Import (found.ts) leaves the secret behind as `${MCP_SECRET_..}` and adds it to "enter again". Saving (model.ts `parse`) seals it in `secrets`, keeps `${TABS_SECRET_n}` in the text, fills it in for the session (`ownRefs`, also for sign-in and Check again) and never sends it to the page. | code-mcp.test.ts two new tests |
| sec-3-11 | CSP domain check let `https://*.com` and `http://localhost.evil.com` through. | `domainOk`: https/wss need a dotted host and a wildcard needs a name behind it; http/ws only exactly localhost or 127.0.0.1; ports <= 65535. | mcp-apps.test.ts "declared domains are exact origins" |

## Left out
- sec-3-07, sec-3-08: not in this package's list.
- Limits worth knowing: the package-server check resolves the name once and `connectClient` resolves again, so a rebinding window remains (the streaming transport cannot use `guardedFetch`, which buffers whole responses). The MCP SDK already refuses cross-origin redirects, so the `strict` flag is belt and braces (the redirect test passes on the old code too). Rows saved before this change keep secrets they already hold in args or URL; only new saves and imports are sealed.

## What the QA round should check
- A real MCP app view in a Bot chat and in a coding session: context taints, Open prompt appears and opens in the app's browser, Not now rejects.
- Skip on: a coding view's tool call and message still raise a card; the Bot's own MCP call still skips.
- Tools page: import from Claude/Codex/Cursor shows the "enter again" list for args and URL secrets; saving a server with a token in args shows `${TABS_SECRET_1}` after reload and the session still connects.
- A Bot-started coding session: shared servers absent until switched on in its Tools menu.

## Review round 2
- sec-3-01 (blocking): `appContext` now returns the stored view text only for the chat it tainted (record's session equals the Bot's current session, never in a side thread), and the mcp plugin's `onChatCut` (Start fresh) clears the stored text. Test: mcp-apps.test.ts "view model context is read only by the chat it tainted ...".
- Elicit: `key`, `apikey`, `credentials`, `auth`, `bearer`, `code`, `authenticator` now count as secret words (messages like "enter your key" too); nested objects, array items and anyOf/oneOf/allOf branches are walked (viewsec.test.ts).
- lift.ts: `--pat`, `--pw`, `--jwt`, `#token=` fragments and percent-encoded names are sealed; `--key-file`/`--path`/`--dir` style flags are not (code-mcp.test.ts). Not done: `-p`, secrets inside URL paths and JSON bodies.
- sec-3-05: strict now also wraps a function `auth` (OAuth fetch) with `redirect: 'manual'`. The redirect test still passes on the old code because the MCP SDK refuses the redirect itself, so it is belt and braces; no failing-before test exists. DNS rebinding window unchanged.
- domainOk: `https://*.co.uk`-style registry suffixes and IP literals over https are refused.
- ui/open-link opens in the Bot that owns the card (`agentId` now in the view GET), falling back to the Bot on screen for coding views.

QA-prep fix package; adversarial review before merge, full QA round before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Review round 2
- sec-3-01: /context taints rec.sessionId (host reader) instead of the guest-keyed session; test added (fails before, passes after).
- Not fixed: routine/other-session reads of main-chat view text lack own taint (hook gets no reading session; low impact).
