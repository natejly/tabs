# QF-D2: MCP packages and probe

Branch fix/qa-qf-d2, worktree /Users/natejly/Desktop/personal-agent/wt.noindex/qf-qf-d2.

## Findings

| id | what was wrong | fix | test |
|---|---|---|---|
| mcp-packages-01 | Local-server seatbelt profile left signals, LaunchServices and cfprefsd open (a sandboxed `kill -9` killed an owner process; `open` and `defaults read` worked). | `sandbox.ts`: `(deny signal (target others))` then allow self and own process group; `(deny lsopen)`; `(deny user-preference-write)`; LaunchServices (`launchservicesd`, `lsd.*`) and `cfprefsd.daemon/agent` added to the denied mach names. | `stdio.test.ts`: profile text test, and a real run of the stdio fixture under the profile: cannot signal a detached owner process or Tabs, can kill its own child, `open -b` fails, `defaults write`/`read` of another domain fail, normal tools still work. |
| mcp-packages-02 | A remote MCP URL with a key in its query went out as the app `homepage` (GET /api/apps, open to paired devices) and in the add-flow review. | `servers.ts` `homepage: shown(rec.url)`; `index.ts` review and sign-in answers return `shown(url)`. `shown` keeps origin and path only (no userinfo, query, fragment). | `mcp-qfd2.test.ts` mcp-packages-02. |
| mcp-packages-03 | Outside-agent "3 live starts then ask": check-then-act race (create awaits git work). | `outside.ts`: per-token `starting` count added to live; check and reserve with no await between; released in `finally`. | `outside.test.ts` mcp-packages-03: 8 parallel auto starts, cap 2, exactly 2 admitted, 1 card; slot released afterwards. |
| mcp-packages-04 = mcp-probe-02 | `closeSession` cleared the 30/min window. | The window is dropped only in `forget()`. | mcp-qfd2 mcp-probe-01/02. |
| mcp-packages-05 | Duplicate tool names gave duplicate model tool names. | `listTools` keeps the first and reports the repeat in `skipped`; `toolNames` and `manifestFor` also keep one mapping per name (old stored records), and suffix collisions loop until unique. | mcp-qfd2 mcp-packages-05. |
| mcp-packages-06 | Integrity re-hashed on every status. | `store.ts` `intact`: cache keyed by package and approved hash, valid while a signature of every file's size, ctime, mtime, inode and the directory times is unchanged (ctime cannot be set back). Audit-on-flip kept. | packages-signing.test.ts mcp-packages-06: 25 statuses read no package file; an append is still caught. |
| mcp-packages-07 | Stdout buffer grew without limit. (SDK 1.32.1 already throws at 10 MB, but the throw was uncaught in a data handler.) | `stdio.ts`: `ReadBuffer` capped at `stdioLimits.maxMessage` (8 MB), overflow caught, process group SIGKILLed, reason "sent a message larger than N" shown as the stop reason, data dropped. | stdio.test.ts flood test (cap lowered to 256 KB). |
| mcp-packages-08 | Boot and the crash-retry hook ignored the app's off switch. | `index.ts` start skips `mcp:<id>` that is off; `servers.ts` retry hook checks `isOff`. | mcp-qfd2 (boot, HTTP) and stdio.test.ts (backoff). |
| mcp-packages-09 | Accept did not echo the reviewed hash. | `acceptChanges(ctx, id, hash)` refuses unless hash equals `pending.hash`; the detail route returns `pendingHash` and AppDetail sends it. | mcp-qfd2 mcp-packages-09 (no hash, an older hash, garbage, then the right one). Existing tests updated to send the hash. |
| mcp-packages-10 | Package hooks skipped the Ask policy. | `hooks.ts`: skipped unless the tool's policy is Allow (a hook cannot show a card). | mcphooks.test.ts: Ask is not called; other tests set Allow. |
| mcp-packages-11 | Tab-cap count taken before the approval wait. | `browsermcp.ts`: recount after approval, plus an in-flight `opening` counter held until the tab exists. | browsermcp.test.ts mcp-packages-11. |
| mcp-packages-12 | `.mcp.json` custom auth headers became a Bearer token. | New `auth: 'header'` with `auth_header` (package manifest, store, `McpServer.authHeader`, connect dialog label). The value is entered by the owner and sent in exactly that header. Authorization `Bearer ...` stays bearer. Several custom headers, protocol-owned headers (Host, Content-Type, Mcp-Session-Id, ...) and invalid names are skipped with a reason. | packages-signing.test.ts mcp-packages-12; mcp-qfd2 sends `X-API-Key` and no Authorization. |
| mcp-probe-01 | Any non-abort error closed the shared session. | `transportFailure()`: only ConnectionClosed, network or spawn errors, HTTP 404/5xx end it; JSON-RPC errors (incl. timeouts) do not. Used by `run` and `callHook`. | mcp-qfd2 mcp-probe-01 (a slow call on the same session finishes after another errors). |
| mcp-probe-03 | One bad outputSchema broke listTools for the whole server. | Client gets a tolerant JSON-schema validator; the tool stays, its schema is unchecked and named in `skipped` with a warning. | mcp-qfd2 mcp-probe-03. |
| mcp-probe-04 | outputSchema tools without structuredContent, and task-required tools, failed. | `callRaw`: plain `request` (text-only accepted, structuredContent validated when present, mismatch is an error on a live session); tools with `execution.taskSupport: required` go through `experimental.tasks.requestStream`. | mcp-qfd2 mcp-probe-04 (live) and a stub-stream test for tasks. |
| mcp-probe-05 | Lists over 100 cut silently. | Follow nextCursor to the end; cap 500 tools / 100 pages; the cut is added to `skipped`. All pages feed the SDK metadata cache. | mcp-qfd2 mcp-probe-05 (150 across pages, 520 reports 20 cut). |
| mcp-probe-06 | Thrown server error text reached the model unwrapped. | `run` wraps McpError and HTTP error text with `wrapResult`. | mcp-qfd2 mcp-probe-06. |
| mcp-probe-07 | Remote sessions never terminated. | `endClient()` sends `terminateSession()` (DELETE) with a 2 s cap before close; used by closeSession and the add-flow look. | mcp-qfd2 mcp-probe-07 (DELETE count equals sessions opened). |

## Left out
None.

## Checks
- Server, protocol and daemon typecheck clean. Desktop typecheck: only the 2 errors origin/build already has (`renderer/plugins/claude-code/sessions/actions.ts`, duplicate `t`).
- Passing: stdio, mcp, mcphooks, mcp-qfd2 (new), packages, packages-edge, packages-net, packages-signing, oauth, elicit, outside.
- Already failing on origin/build, not touched: stdio.test "creation paths" (lists code-mcp and recommended plugins), packages-install "global disable also works for built-ins", browsermcp "wiring" and "browser tool off" (a `continue_on_machine` tool was added to the host).
- Each new test was shown failing on the old code (servers.ts, store.ts, browsermcp.ts and outside.ts restored from HEAD in turn). The sandbox hole was reproduced with sandbox-exec before the change.

## What the QA round should check
- Real MCP servers that need LaunchServices or preferences (npx, uvx servers) still start under the profile. Python via the Xcode shim already fails under the old profile too (xcrun).
- A task-required tool against a real task-capable server (only a stub stream was tested), and a server that really lists a 500+ tools.
- Remote server session end against a hosted server that returns 405 for DELETE (treated as fine by the SDK).
- The desktop Accept button on a real review, the header-value field in the package connect dialog, and the "skipped or limited" notice text.
- Hooks: a package that relied on hooks running with the default Ask policy now needs the tool set to Allow in Apps.

QA-prep fix package; adversarial review before merge, full QA round before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Review round 2
- Review round 2: connect/list error text and hook output are wrapped as untrusted data (closing tag escaped); `skipped` is capped at 50 plus 'and N more'; a flooded stdio server's reason says whether it restarts. Dropping duplicate tool names changes the tools hash for a server that already listed duplicates, so it parks once as 'changed'. Known: task-required tools tested only against a stub stream; mcphooks 'hanging hook' timing flake under load; 'creation paths' failure is on base.
