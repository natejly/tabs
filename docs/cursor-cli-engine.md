# Cursor CLI as a coding engine

Plugin `plugins/cursor-cli/`, plugin id `cursor-cli`, engine id `cursor-cli`, label "Cursor". It drives the `cursor-agent` binary in print mode. It adds no dependency and does not use `@cursor/sdk`.

The ids `cursor` and `cursor-engine` belong to the cut SDK-based engine (commit faadcdfcc). Agents migrate still strips both from Bot plugin lists, and `cutcursorcodex.test.ts` / `cutengines.test.ts` pin that. A stored record with engine `cursor` stays "removed" (`knownEngine('cursor')` is undefined) because the new id is different.

## Touch points

Server and protocol (done in this change):

| File | Why |
| --- | --- |
| `packages/protocol/src/index.ts` | `CODE_ENGINES` gains `'cursor-cli'`; `CODE_ENGINE_LABELS`; `CursorStatus` type next to `CodexStatus`; comment about removed engines. |
| `packages/protocol/src/codeSession.ts` | `CODE_ENGINE_ATTACH` is a `Record<CodeEngineId, ...>` (exhaustive); `engineShipsItself` is false for Cursor too (Tabs does the git). |
| `packages/protocol/src/settings-registry.ts` | The "Removed" entry no longer lists Cursor (the settings rows themselves are for the desktop agent: a row needs a desktop surface). |
| `packages/server/src/plugins/cursor-cli/*` | The plugin (cli, status, models, args, parse, query, index, tests, fixtures, fake binary). |
| `packages/server/src/plugins/builtin.ts` | Registers the manifest the way `codexCli` is. |
| `packages/server/src/plugins/claude-code/intent.ts` | `mapEngine`: "cursor", "cursor cli", "cursor-agent", "cursor agent" select `cursor-cli`. |
| `packages/server/src/plugins/claude-code/startengines.ts` | The start-box fingerprint lists plugin switches that are off; `cursor-cli` joins `claude-code` and `codex-cli`. |
| `packages/server/src/plugins/claude-code/handoff.test.ts` | Stubs the cursor-cli engine as not installed: the real one finds a Cursor CLI on a dev machine and joined the Continue on list. |
| `packages/server/src/plugins/claude-code/ship.ts` | `contractFor` told only Codex "do not commit"; it now asks `engineShipsItself`, so it covers Cursor. |

Where Codex is registered or handled and Cursor deliberately does NOT follow (checked, left alone):

- `claude-code/modelswitch.ts` (mid-session model switch is Claude Code and Codex only; Cursor gets the existing "use Continue on" refusal).
- `claude-code/profiles.ts`, `profileauth.ts`, `protocol/engineProfiles.ts` (engine accounts: Claude Code and Codex only).
- `claude-code/import.ts`, `nativesessions.ts`, `protocol/codeImport.ts` (importing native sessions).
- `claude-code/browsermcp.ts` (the session tool host goes to Claude Code, Codex and ACP; Cursor gets no MCP servers, see "Tabs' own tools" below).
- `claude-code/prompts.ts` line "rec.engine === 'codex' ... read-only command" (Codex asks for every command; Cursor never asks).
- `claude-code/runner.ts` (`s.engine === 'codex'` steer/echo special cases; Cursor takes the generic path: a message while a turn runs waits in the prompt queue).
- `usage.ts`, `plugins/usage/range.ts` already accept ledger source `cursor` (historical); the engine records usage under it when the CLI reports tokens.
- `agents/index.ts` `gone` set: must NOT change.

Desktop (for a later agent, NOT edited here). Every file that names `codex` or iterates the engine ids:

- Settings page and API client: `plugins/codex-cli/` is the model (`CodexSettings.tsx`, `api.ts`, `index.ts`, `surfaces.tsx`, `app.tsx`, `CodexAppView.tsx`); a `plugins/cursor-cli/` renderer plugin is needed for a status card (`GET /api/cursor/status`), plus `pluginModules.test.ts` if it lists modules.
- `plugins/claude-code/api.ts`, `tab/model.ts`, `tab/ModelChip.tsx`, `tab/labels.ts`, `tab/Composer.tsx`, `tab/Handoff.tsx`, `tab/PlanCard.tsx`, `tab/QuestionCard.tsx`, `tab/WorkRows.tsx`, `tab/gitCommands.ts`, `sessions/active.ts`, `sessions/SessionsPanel.tsx`, `sessions/ImportPane.tsx`, `ReposSettings.tsx`, `ProfilesCard.tsx`, `OutsideAgents.tsx`, `widgets.tsx`: engine-specific labels, icons, model chips, commands.
- `components/NewTabCoding.tsx`, `components/CodingAgents.tsx`, `components/apps/AppIcon.tsx`, `pages/Settings.tsx`, `pages/Usage.tsx`, `lib/makerOf.ts`, `lib/modelDisplay.ts`, `lib/usageView.ts`, `styles.css`.
- `main/previewGuard.ts`.
- Desktop done: `plugins/cursor-cli/` (status card on Settings > Models > Coding agents, `data-setting="models.cursor"`, Refresh calls `?fresh=1`; no app page since sign-in is `cursor-agent login`), `tab/model.ts` `enforcesAsk` is false for `cursor-cli`, ModelChip icon and WorkRows icon, registry row `models.cursor`. Engine pickers, Bot editor, default-engine select and the New-tab picker already loop over `CODE_ENGINES` or the server's engine views (model list and the Agent decides chip come from there). The model chip cannot switch mid-session (server `modelswitch.ts` allows only Claude Code and Codex). Spec: `e2e/pr/feat-cursor-cli-engine.spec.ts` (fake binary set in `e2e/fixtures.ts`).
- Tests that pin the engine list: `codeTabParity`, `codeSessionsList`, `codeStartOptions`, `codeSettingsParity`, `codeR6Fix`, `codePlan`, `codeMentions`, `makerOf`, `modelDisplay`, `noticeBlock`, `swrCell`.

## Design

One `cursor-agent` process per user message, in the session's folder, in its own process group:

```
cursor-agent -p --output-format stream-json [--trust] [--workspace dir] [--mode ask | --force] [--model m] [--resume id] -- "<prompt>"
```

`args.ts` builds argv. `--trust`, `--workspace`, `--mode` and `--force` are passed only when `cursor-agent --help` lists them (read once per binary fingerprint; `--yolo` is the fallback name for force; help text that merely mentions a flag does not count). The child's cwd is always the session folder.

`parse.ts` maps each stream-json line to SDK-shaped messages, so the runner, cards and Computer tab need no new path. Tool kinds map to Read, Write, Edit, Bash, Grep, Glob, LS, TodoWrite; delete becomes Bash `rm <abs path>`; anything else becomes `mcp__cursor__<name>`. A `completed` event becomes a `tool_result` (`is_error` for error or rejected results). The `result` line becomes the SDK result. `session_id` is captured from the first event that carries it and goes out on the `system init` message, which is how the runner stores `sdkSessionId`; the next turn passes `--resume <id>` (also when the record already has one after a restart).

Env: the same `childEnv` Codex uses (drops anything with KEY/TOKEN/SECRET in its name), plus every `CURSOR_*` variable. The owner's own `cursor-agent login` is the credential. `CURSOR_API_KEY` is never passed, so the engine is `attendedOnly: true` (owner-sent turns only).

Flags: `enforcesAsk: false` (the CLI decides; the app shows its one owner card at start and no standing allow-always), `shipsItself: false` (Tabs commits and opens the PR through shipself), `attendedOnly: true`.

Status (`GET /api/cursor/status`, owner only): `--version`, `status` ("Not logged in" means signed out), models from `cursor-agent models` or `--list-models`, parsed defensively, fallback `[{ id: 'auto', label: 'Auto' }]`. Cached 60 s. Not installed or signed out give plain sentences that say to run `curl https://cursor.com/install -fsS | bash` and `cursor-agent login`.

Models: the wanted model (session or Bot) is used only when the CLI lists it; a `cursor:` prefix is stripped; Claude aliases, `anthropic:` and `openai:` ids fall back to the CLI's default.

## Permissions: what is and is not enforced

### What reaches the engine (traced)

- The runner always passes `permissionMode: 'default'` to `CodeEngine.query` (`runner.ts:1236`). It overrides that with `bypassPermissions` only when `rec.bypassPermissions` survives `bypassProblem` (`runner.ts:1220`, `:1243`), and `bypassProblem` refuses every non-Claude engine (`bypass.ts:19`). So for Cursor the bypass branch is unreachable today.
- An owner-started session of a "decides" engine gets no `startMode`: `startModeFor(..., decides)` returns undefined (`ownerstart.ts:114`, `protocol/codeMode.ts:15`). The mode chip refuses a session without one (`ownerstart.ts:135`).
- A delegated child copies its parent's `startMode` (`delegate.ts:131`), and `create` stores it on the record (`runner.ts:1628`), so an explicit `ask`, `review`, `act` or `skip` can still arrive on `rec.startMode`. A continue/handoff to a "decides" engine does not carry one (`handoff.ts:243`).
- The Bot's own autonomy level (`levelOf`) is not read: it governs cards this engine cannot show.

### The mapping (`accessOf` in `query.ts`, `buildArgs` in `args.ts`)

| Reaches the engine | Access | argv |
| --- | --- | --- |
| `rec.startMode` ask or review, or `options.permissionMode` plan | read-only | `--mode ask` (the turn is refused, CLI not started, if help lists no `--mode`) |
| nothing, or `act` (the normal case) | Cursor's print-mode default | no `--mode`, no `--force` |
| `rec.startMode` skip, `rec.bypassPermissions`, or bypass with `allowDangerouslySkipPermissions` | everything | `--force` (`--yolo` when only that is listed) |

Cursor's print-mode default, checked live (cursor-agent 2026.12.02): file edits APPLY, and a shell command is rejected unless the owner's own Cursor allowlist permits it. The docs' "no force means no writes" is wrong for this version.

### Tripwire (every mode)

For every started `tool_call` the engine calls `afterTheFact.needsHuman(ctx, rec, toolName, input)` (the approval policy's own question). On a reason it kills the whole process group at once and the turn fails with "Tabs killed it as soon as it noticed, but the call may already have run." Checked live: an `Edit` of a file outside the session folder produced `a rule asks for it (writes outside the worktree ...)`, the process was killed, and the turn failed (the file had not been written by then; that is luck of timing, not a guarantee).

### Honest limits

- `options.canUseTool` is NOT called. The CLI has no pre-execution hook. Edits are not pre-approved; they are only checked after the fact, and a call that is already running can finish before the kill lands.
- In the default mode, edits inside the folder apply with no card, shell is limited only by the owner's own Cursor allowlist, and the CLI does not confine edits to the session folder (the tripwire is what notices one outside it).
- In `--force` mode shell, edits and the owner's `~/.cursor` MCP servers all run; Tabs does not isolate the owner's Cursor config.
- Sessions run on the owner's Cursor sign-in, never an API key (`CURSOR_*`, and anything with KEY or TOKEN in its name, is stripped from the child env); hence `attendedOnly`.
- The start card ("agent decides") is the app's one consent for this engine (`enforcesAsk: false`).

## On another computer

Cursor can run on a paired computer (the Computer picker in the coding start box, or a Bot's `code start` with a `machine`), through that computer's Boathouse daemon over the bridge. Tabs on this server still decides and gates; the CLI and its sign-in are that computer's.

- Needs `cursor-agent` on that computer (probed with `command -v`; the start is refused naming the computer if it is missing). Start-engines asks that computer (its own server when linked, else the daemon probe); models come from `cursor-agent models` run there, flags from its own `--help`.
- Each turn is a `remote.spawn` of `cursor-agent` with `lookup: true` and no replay; the env is scrubbed (no PATH, no `CURSOR_*`, no KEY/TOKEN/SECRET) and uses that computer's HOME and TMPDIR. Authorization is `approval` for an owner start and `standing` for a Bot start (source `user`).
- The tripwire is the same as here (after the fact); a trip kills the REMOTE process. There is no pre-approval hook there either.
- A Bot whose coding engine is Cursor (`Agent.codingEngine`, or the global default) spawns `cursor-agent` there when the start names no engine. Attended-only is unchanged: a routine, heartbeat or agent turn cannot start or message it.
- A server restart stops the remote process (the daemon kills spawns no server wants) and the session reads as idle; Resume starts a new process. An engine account (`profile`) lives on this server and is refused for a remote start, and scratch folders and new worktrees stay server-only: the session runs in the folder itself.

## Verified live and still unverified

A real `cursor-agent` 2026.12.02 was installed on the dev machine, so these were checked against it (read-only calls and a handful of tiny runs in throwaway folders and a throwaway git repo, on the owner's sign-in):

- `--version`, `--help` (flags `-p/--print`, `--output-format`, `--stream-partial-output`, `--mode`, `--resume`, `--model`, `--list-models`, `-f/--force`, `--yolo`, `--trust`, `--workspace`), `status` ("Not logged in" when signed out, exit 0; "Logged in as <email>" signed in), `models` and `--list-models` ("Available models", then `id - Label (default)` lines).
- Stream shapes, from real captures in `fixtures/stream.live.*.jsonl`: a read call, an applied edit, a rejected shell command, usage keys (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`), a text-only turn, its resumed second turn, and an edit outside the folder (killed mid-run, so no `result`). The `init` event's `model` is a display name, so the engine reports its own model id to the runner.
- `--resume <session_id>` through the engine: the second turn answered from the first (it knew the word PINEAPPLE), and both turns carry the same chat id.
- The tripwire against real events (edit outside the folder, above).
- An unknown `--model` is not a stream at all: exit 1, empty stdout, one stderr line ("Cannot use this model: ... Available models: ..."). The engine ends that turn with the stderr text; the model matcher normally keeps an unlisted model from being passed.
- `agent` and `cursor-agent` are the same script under `~/.local/share/cursor-agent/versions/...`; its help says `Usage: agent`, so the name alone proves nothing and resolution checks the real path.

Still unverified, or only covered by the fake binary:

- Behaviour under `--force` (never run live: it would execute commands).
- `is_error` / `subtype: "error"` result lines, usage-limit and sign-in failures from a real run. `fixtures/stream.synthetic.jsonl` (a shell `error` result) and `fixtures/stream.error.synthetic.jsonl` (an error result) are SYNTHETIC, built from the documented format.
- Whether `--mode ask` stops tool use at the tool level or only through the model (the model declined to try).
- Which shell commands the owner's Cursor allowlist lets through in the default mode.

## Tabs' own tools (browser, delegate, send a file): off

`hostTools` is unset, so a Cursor session gets no tool host.

- **No way to add one server for one run.** `cursor-agent` takes MCP servers from `~/.cursor/mcp.json` and `<folder>/.cursor/mcp.json`; no flag we know of adds one. Cursor chat (`cli-chat/clis.ts`) writes that file, plus an allow rule in `.cursor/cli.json`, into an empty temp folder. A coding session's folder is the owner's repo: the file would put the bearer token in the repo (and Tabs commits this engine's work), and sit beside the repo's own servers.
- **The owner's and the repo's servers would load with it**, and `--approve-mcps`, which chat passes, approves all of them, not just ours.
- **No pre-run hook.** After a page read the session is tainted and its shell must ask; print mode cannot ask. The tripwire only notices after a command has started.

Not rechecked against a newer CLI: Cursor's CLI docs could not be read when this was written (2026-12-25).
