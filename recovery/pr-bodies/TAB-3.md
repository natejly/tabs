# TAB-3: the inline-complete server plugin

Server only. Stacked on TAB-2 (`feat/tab-2-server-hooks`), so the diff against `build` also shows TAB-2 until that merges. Merge TAB-2 first.

## What changed and why
- New always-on, hidden plugin `packages/server/src/plugins/inline-complete/` with three owner-only routes (each also refuses the `tabs` command token):
  - `POST /api/complete`: the pipeline from the spec (surface switch, model choice, slow pause, daily cap, budget pre-check, privacy filters, abort by `streamId`, shared in-flight calls, one `ctx.claude.complete` call under a 2.5 s timeout, post-processing). Answers `200 { text, model, strategy, ms }`, `204`, or `429 { paused, until? }`.
  - `GET /api/complete/models`: model rows with `where`, `speed`, `reason` and `reasonKey`, `auto`, `suggest`, and today's `usage`.
  - `POST /api/complete/test`: the "Test this model" measurement.
- `Usage.spentBySource(source, day?)` (own commit): generic ledger read, spend and call count for one source and day.
- One import and one entry in `plugins/builtin.ts` (own commit).
- Settings keys (fixed so TAB-4 to TAB-8 and the registry rows agree; TAB-6 may add copy but must not rename a key): `editors`, `composers`, `terminals`, `model`, `speed`, `lines`, `acceptKey`, `dailyUsd`, `neverIn`, `announce`.

## Findings
1 plugin shape and owner check (confirmed); 2 `Usage.spentBySource` (confirmed gap, added); 3 native fill-in-the-middle (moved to TAB-2b; the plugin passes `prefix` as `prompt` and `suffix` and lets the client choose the wire); 4 secret-path copy with parity test (the design's `isSecretPath` name was wrong, it lives in `routes.git.ts`); 5 `SILENT_BUDGET_SOURCES` added at `start`, removed by the stopper.

## Tests and proof
Eleven new test files beside the code (81+ node:test cases) on a fake client with an injected clock, plus `usage.test.ts` additions. See the spec, Round 1, for commands and counts.
Proof of failure: the parent versions of `usage.ts` and `builtin.ts` checked out over the branch make 9 of 25 tests in `usage.test.ts`, `index.test.ts` and `spend.test.ts` fail (missing method, plugin not registered); restored with `git checkout HEAD --`. The plugin's own files do not exist at the parent.

## Behaviour the owner will notice
None on its own: no desktop change. Nothing completes until TAB-4 to TAB-8 call the route. With no local model running, Auto finds nothing and the route answers `429 off`. A hosted model is used only when the owner picks it in the `model` setting. The default cap is US$1 a day (0 turns the dollar cap off); 1,500 requests a day always applies.

## Round 2
Review fixes, test-only: the two complete routes are classified `owner` in routeclass.test.ts, and slots.test.ts ignores the always-on plugins. Scoped run: 565 pass, 2 timing flakes that pass alone. Proof on the parent usage.ts and builtin.ts: 37 tests fail.

## Round 4 (merge round)
TAB-3 is now stacked on INT-3b (which contains INT-3a): it lands after INT-3a and INT-3b. Merged origin/build 64e5c75a4 and origin/feat/int-3b-connect 50671b35c (slots.test.ts takes build's generic alwaysOn filter; builtin.ts keeps INT-3b's list plus inlineComplete last). isSecretPath now normalises names (NFC, NUL and zero-width stripped, segments trimmed) and treats any `.env` segment as secret; 3 new tests, which fail on the old filters.ts. strategy.test.ts failure was the test server choking on TAB-2b's body-less probe GETs; fixed, 3 of 3 runs pass. Only remaining red test: coreimports (two entries from build, none TAB-3's).

## Known base failures (not from this change)
`contract.test.ts` (d) and (e), `coreimports.test.ts` 42 and 43, and three `plugins/boot` slot tests already fail on the stacked base; the BG-SV2 and BG-SV3 lists own them. `pnpm i18n:check` failed on the base too; round 3 ran `node scripts/i18n.mjs extract` and committed `packages/desktop/i18n/en.json` (3 keys from stacked QF-I/TAB-2 desktop changes), and the check now passes. The one new line the capability scan found in this plugin's test fake was fixed.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
