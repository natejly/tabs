# QF-L: CLI adapter drift

## What changed and why
Findings cli-01, 02, 03, 07, 09, 11 (audit-cli.verified.md). Server only, plus docs/cli-manifest.json.

- cli-01: the compatibility manifest (bundled and repository copy, identical) had bounds that could never trigger (testedThrough 2.99.99, 0.999.0, 2099.1.1). Now claude testedThrough 2.1.327; codex min 0.150.0, testedThrough 0.172.99; cursor testedThrough 2026.12.99; grok min 2.0.0, testedThrough 2.0.99. The Limited and Unsupported advisories are now reachable.
- cli-02: Codex 0.172 has no `thread/rollback`. A rewind now reads the turns (`thread/read`), calls `thread/revert` with the first dropped turn id, and falls back to `thread/rollback` only on method-not-found. If it still fails, the session shows "The files were rewound, but the Codex conversation was not" (before, stderr only).
- cli-07: unknown Codex notices are dropped, and the first unknown method name is written once per run to stderr.
- cli-09: the isolated Codex server also gets `--disable computer_use` (probed on 0.172: it stayed on with plugins disabled).
- cli-03, cli-11: comment corrections only (grok edit rule; Codex version 0.172). The grok argv test already existed.
- Not changed: cli-04, 05, 06, 08, 10 (need the real CLIs).

## Tests
Server `codex.test.ts` (97 pass, fakecodex gained `thread/read`, `thread/revert` and a mode file), `providerupdates.test.ts` and `grok.test.ts` (first run: 129 of 131 pass, the two failures were `disabled` list expectations, updated; the codex file then passed 97 of 97). `pnpm typecheck` in packages/server passes.
Proved failing on the parent's query.ts, cli.ts and manifest.ts: P09 (revert), cli-02 notice, cli-07, cli-09 and cli-01 fail (5 of 6). The cli-02 fallback test passes there, because the old code only used `thread/rollback`; it guards the new fallback path.

## Owner will notice
- Codex older than 0.150.0 shows Unsupported; a CLI newer than the tested range shows Limited.
- A failed Codex conversation rewind now says so in the session.
- Codex computer use is off in isolated sessions.
- Round 2 (cli-07): the "ignored an unknown notice" stderr line now appears only for methods outside Codex 0.172's schema list (codex-cli/notices.ts), so normal runs stay quiet. Test: "QF-L cli-07: a normal run ... leaves no unknown-notice line".

🤖 Generated with [Claude Code](https://claude.com/claude-code)
