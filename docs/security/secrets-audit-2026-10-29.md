# Secrets audit — 2026-10-29

Branch `harden/secrets`. Scope: every place keys, tokens, OAuth creds, vault values, home-dir paths and provider request ids can leave the process — server logs, transcript, exports, OS/push notifications, crash dialogs and reports, the browser extension, iOS logs, and agent child processes (Claude Code, Codex, Cursor, MCP).

## One redactor

`packages/protocol/src/redact.ts` (`@boathouse/protocol/redact`). It is pure, with no node imports, so the server, Electron main, preload and renderer all share it.

| Function | Hides | Used for |
|---|---|---|
| `redactSecrets(text)` | remembered exact values (`rememberSecret`) + key shapes | transcript, tool output, model-facing child output, exports |
| `redact(text)` | the above + `/Users/<name>` / `/home/<name>` → `~` + request ids | logs, errors, crash reports and dialogs, notifications, API error payloads |
| `redactDeep(v, fn)` | `fn` over every string in an object (Errors become `{name, message, stack}`) | log fields, error fields |

**Shapes covered:**
- **AI providers:** `sk-` (incl. `sk-ant-`, `sk-proj-`, admin keys; no longer matches inside words such as `task-…`), xAI, Groq, Fireworks, Firecrawl.
- **Cloud and code hosts:** Google `AIza`/`GOCSPX-`, AWS `AKIA` plus a labelled secret access key, GitHub `gh?_` and `github_pat_`.
- **Payments, chat and packages:** Stripe `sk|rk|pk_live|test_`, Slack `xox[abprse]-` and `xapp-`, npm `npm_`.
- **Credential formats:** PEM private keys, JWTs, `Bearer …`.
- **In URLs and text:** URL basic-auth, secret query params (`key`, `k`, `token`, `access_token`, `api_key`, `sig`, `code`, `client_secret` …), and `password=` / `api_key:` style assignments.

**Exact values:** these are remembered at startup or load time, so even odd-shaped keys are hidden:
- every env var matching `SECRET_ENV_NAME`
- provider keys, the vault, backup, Google and ChatGPT session values (server)
- the server auth token and updater token (desktop main)

**Copies outside TypeScript:** the extension (`clients/browser-extension/redact.js`, a classic script exposing `globalThis.bhRedact`) and iOS (`BoathouseKit/Redact.swift`) can't import TS. Both are held to the protocol version by one fixture file, `clients/browser-extension/redact.fixtures.json`, which the protocol, extension and Swift tests all assert.

**Policy:** the model's own message history keeps original text so tools keep working. Redaction applies to what is stored, shown, logged or sent.

## Findings and fixes

Severity: H high, M medium, L low.

### Child processes
| # | Sink | Finding | Sev | Fix |
|---|---|---|---|---|
| 1 | `plugins/cursor/run.ts` pipe fallback | cursor-agent inherited the full `process.env`, which held every provider key | H | `cursorEnv()` = `childEnv()` + `CURSOR_API_KEY` only |
| 2 | `plugins/claude-code/term.ts` `spawnNodePty` | node-pty children got `{...process.env}`; Cursor reached it directly | H | `ptyEnv()` from `childEnv()`; explicit `env` param for callers |
| 3 | Cursor tmux fallback | a tmux session inherits the tmux server's env | M | `tmuxEnvCmd()` wraps in `env -i` and never puts `SECRET_ENV_NAME` vars on argv, so `ps` can't see them |
| 4 | cursor/codex `reportOf` + stderr tails, code sandbox stderr, claude-code failure text | raw child output went into task summaries and the transcript | M | `redactSecrets` (paths kept, since the model needs them) |

Claude Code (`runner.ts`) and Codex already used `env -i` + `childEnv()`. Claude Code `apiKey` mode keeps `ANTHROPIC_API_KEY` off the pty and argv. MCP is HTTP-only (no stdio children), and URLs with credentials are rejected.

### Server
| # | Sink | Finding | Sev | Fix |
|---|---|---|---|---|
| 5 | `plugins/notify/push.ts` `post()` | title and body went to ntfy (public topics) unredacted | M-H | `redact` |
| 6 | `http.ts` `app.onError` | `HttpError`/`SlotError` messages, often upstream text, were returned raw. This covers backup, mcp, meetings, vault, voice and google callers | M | `redact` at the one chokepoint |
| 7 | backup `lastRuns`, google outbox failed status, audit log and retry | stored error text was returned later | M | `redact` |
| 8 | `errors.ts`, `log.ts` | secrets were redacted, but `/Users/<name>` paths and request ids were kept | M | `redact` / `redactDeep` |
| 9 | `/api/loop-log` | raw trace lines | L | `redact` per line |
| 10 | `claude.ts` `safeProviderText` | `request_id: req_…` survived inside provider messages | L | `redact` |
| 11 | `plugins/computer/tool.ts` | raw `console.error` bypassed `log.ts` | L | `log.warn` |

**Settings and API responses:** reviewed, nothing returns secret values.
- `/api/settings` has no secret fields.
- `/api/providers` returns `last4` and source only.
- The MCP server GET omits the token.
- Google account DTOs have no tokens.
- The notify view masks the topic.
- The backup view omits the passphrase.
- Vault lists names only.

**Intentional exceptions:**
- `/api/devices/phone` returns the ntfy topic, which the phone needs to subscribe.
- Vault reveal returns the value only after Touch ID.
- Routine webhook URLs (`?k=`) go to the owner, who has to copy them.

### Desktop (Electron)
| # | Sink | Finding | Sev | Fix |
|---|---|---|---|---|
| 12 | `main/crashes.ts` | fallback `logs/errors.jsonl` got raw msg and stack when the server was down | M | `redact` before both post and append |
| 13 | `main/crashes.ts` | the Dev-mode `showErrorBox` showed the raw stack | L | `redact` |
| 14 | `main/logic.ts` `notificationFor` | OS notifications showed assistant, tool and subagent text on the lock screen | M | `redact` title and body |
| 15 | `main/paths.ts` packaged server and daemon logs | child stdout/stderr were piped raw into `server.log` / `daemon.log` | L-M | `redactLines()` line-wise Transform |
| 16 | `main/updater.ts` | only the exact token was stripped | L | `rememberSecret(token)` + `redact` |
| 17 | `main/jsonFile.ts`, `events.ts`, `daemon.ts` | raw error objects went to the console | L | `redact` |
| 18 | renderer `reportError.tsx`, `api.ts` `errText`, ErrorBoundary | raw text in Dev mode and in console fallbacks | L | `redact` client-side |
| 19 | `main/exportdoc.ts` (md/html/pdf chokepoint) | exported docs could carry pasted keys | L | `redactSecrets`, so the user's own paths in the doc are kept |

The dev-mode server spawn keeps the log file fd instead of a pipe. The app reattaches to a running server by pidfile, and a piped child would die of EPIPE when Electron exits. The server's own `log.ts` already redacts. The dev daemon log is the same (a detached fd).

### Browser extension
| # | Sink | Finding | Sev | Fix |
|---|---|---|---|---|
| 20 | `background.js`, `control.js`, `sidepanel.js`, `onboarding.js` | server-supplied `error` text and `e.message` were logged and shown raw | L | `bhRedact` |

Tokens stay out of URLs: the side panel trades the device token for a 30 s single-use SSE ticket, and the pairing token goes in the WS hello. The extension reads no cookies.

### iOS
| # | Sink | Finding | Sev | Fix |
|---|---|---|---|---|
| 21 | `Visibility.swift` `NSLog("Hidden error: %@")` | raw server error text went to the device console and sysdiagnose | L-M | `Redact.redact` |
| 22 | 12 alert sites using raw `error.localizedDescription` (Shared, FilesView, EntryRow, ViewerSheet, SettingsPagesView, TerminalPanel) | bypassed `Visibility.errorText` | L | routed through `errorText`, which now also redacts |
| 23 | `Outbox.swift` persisted `lastError` | raw error text was stored | L | `Redact.redact` |

The iOS app has no `print`, `os_log` or `Logger` calls. The terminal token goes in the WS subprotocol, not the URL.

## Regression guard

`packages/server/src/secrets-canary.test.ts` seeds fake keys:
- one env secret with no recognisable shape, caught only by exact-value memory
- Anthropic, GitHub, Slack, JWT, AWS and Bearer shapes
- a provider key saved through the real key store
- a fake home path and a request id

It pushes them through each sink: logs (file + console), `recordError` + `GET /api/errors` + `errors.jsonl`, HttpError responses, ntfy push (mocked fetch), inbox, transcript tool/assistant entries and the SSE hub events, `/api/loop-log`, and `/api/settings` / `/api/providers` / `/api/plugins` / `/api/agents`. It asserts that no canary appears (failures print the label, never the value) and that each sink actually produced redacted output. Mutation check: removing the `redact` call from `app.onError` or `push.post` fails exactly that sink's canary.

Per-fix unit tests:
- protocol `redact.test.ts`
- server: `notify`, `errors`, `term`, `cursor/run`, `codex/run`
- desktop: `redactSinks`, `crashes`, `mdexport`
- extension `redact.test.mjs`
- iOS `RedactTests`

## Not covered / follow-ups
- The canary skips vault (Keychain-backed key) and exports (covered by the desktop `mdexport` test).
- The live pty stream (`termAppend`) is the owner's own terminal and is not redacted. Child envs are scrubbed, so `printenv` there no longer shows provider keys.
- `childEnv()` filters by name. Credentials hidden inside other names (for example `DATABASE_URL=postgres://u:p@…`) still reach children, though `redact` hides them in any output.
- Nothing was tested live: no Electron, extension or iOS device run. The iOS app builds for the simulator (`xcodebuild … generic/platform=iOS Simulator`), and BoathouseKit's `RedactTests` and `VisibilityTests` pass.
