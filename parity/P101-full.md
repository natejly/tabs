# P101 Cursor SDK engine (Grok Build): full pass

Row built: providers-21 (no earlier PR existed; whole package built on feat/parity-p101).

- Restored `plugins/cursor-engine` (server + desktop card), `fakesdk.mjs`, `docs/cursor-engine.md`, `scripts/cursor-stage.mjs` and packaging staging from `faadcdfcc^` / `2b1234996^`; `@cursor/sdk` 1.4.1 pinned in packages/server.
- Engine id `cursor` (label "Cursor SDK"); routes `/api/cursor-sdk/*`; Settings row `models.cursor-sdk`. Beside cursor-cli and grok-cli, which are unchanged.
- Added on top: image attachments, mid-turn steering (Run.steer, decline falls back to next turn; Send now cancels), checkpoint rewind (worker `rewind` op + `rec.cursorRuns/cursorKeep` + rewind.ts), read-only `task` helpers shown as sub-agent cards, sandbox on in every mode but bypass, SDK plan mode, thinking blocks.
- Settings added: `models.cursor-sdk` (plugin switch, default OFF; Unverified badge). No other settings.
- Tests: cursor.test.ts (70 tests, scripted SDK), cutengines/stalepluginids/settings-registry updated on purpose (cursor-engine is a plugin again; Skip floors changed upstream so three old floor tests were rewritten).
- Typecheck: protocol, server, desktop show only the baseline errors (cli-chat/client.test.ts x17, ModelSelect.tsx x1).
- Left out: nothing. Profiles/Engine accounts for the SDK engine were not restored (not part of providers-21).

QA later: sign in with a real Cursor account and confirm hook loading, steer outcomes, rewind head move (`createAgentPlatform` store API on 1.4.1), `task` helper tool names, sandbox start; packaged app staging (`pnpm package` not run); Settings card look.
