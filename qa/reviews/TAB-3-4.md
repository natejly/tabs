# TAB-3 review 4 (feat/tab-3-complete-server, c89dbb664)
Verdict: pass.

Base: origin/build is 0 behind, 15 ahead. `git merge-tree --write-tree --name-only origin/build HEAD` is clean. Stack order (TAB-2, TAB-2b, INT-3a, INT-3b before TAB-3) still applies.

## Closed
- Review 3 had no blocking items. Round 4 changed: merges of build and INT-3b, `isSecretPath` normalisation, `strategy.test.ts`.
- builtin.ts: the INT-3b `integrations` entry and `inlineComplete` (last) are both in the list; no entry lost. No new coreimports entry in the diff.
- isSecretPath: all review 3 minor gaps are closed (trailing space, NUL, zero-width, `.env/` folder). Probes pass: `.env.`, `.env/`, `/.env/`, NBSP, ideographic space, fullwidth `.env`, `.ＥＮＶ`, zero-width inside a segment, `a/./.env`, `.env\n`, `.env\r`, `a/.git /config`, `.aws /credentials`. Allowed correctly: `.env.example`, `.env.sample`, `environment.ts`, `.venv/...`, `docs/env/x.md`, `env.ts`, `.envoy.yaml`.
- Proof of failure, filters: parent `filters.ts` (caf9485bd^) over HEAD gives 6 pass, 3 fail; restored.
- Proof of failure, strategy: parent `strategy.test.ts` (c89dbb664^) gives 2 pass, 1 fail on my run (the handoff says 3 of 3); it fails without the fix. HEAD passes (probe run: 13 pass, 0 fail with filters.test.ts).
- Typecheck: server tsc exit 0.
- `pnpm test:scoped --no-e2e`: 187 tests, 187 pass, 0 fail, 0 skipped, exit 0.

## Blocking
None.

## Minor
- Format characters not stripped by isSecretPath: soft hyphen U+00AD, bidi override U+202E, Mongolian vowel separator U+180E. They give a different file name on disk, so no real bypass; add them to the strip class for consistency.
- Windows trailing dot (`id_rsa.`, `k.pem.`) is not matched, and `.env::$DATA` (NTFS stream) is not. Windows only.
- A filters.test.ts title lost a space ("`?,base name`"): cosmetic.
- Still open from review 3: dedupe key omits the surface, `rows()` 5 s memo on error, sticky `slow` pause (TAB-6), `en.json` stacked keys.
- Handoff claim "3 of 3 fail before the fix" for strategy.test.ts reproduced as 1 of 3 here; the test still fails without the fix.

## Commands (logs in /private/tmp/claude-501/s/466517303421/scratchpad/t34)
- `heavy.sh pnpm -C packages/server exec tsc --noEmit -p tsconfig.json`: exit 0 (tsc.log).
- `heavy.sh pnpm test:scoped --no-e2e`: 187/187 (scoped.log).
- Probe (file deleted) plus strategy and filters tests: 13 pass (probe.log).
- Proof runs: proof.log (6 pass, 3 fail), proof2.log (2 pass, 1 fail). Tree restored; `git status --short` is empty.
