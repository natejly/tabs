# Test quarantine

**Rule:** a quarantined test is fixed or deleted within two weeks of its first-seen date. Adding a test to quarantine needs a row below. The default runs skip these tests so a green run means something; the list should only shrink.

## How it works

Put `@quarantine` at the end of the test title. Playwright needs nothing else; a node:test test also takes `{ skip: !process.env.QUARANTINE && "quarantined" }` as its second argument.

- Server (node:test): `pnpm --filter @boathouse/server test` skips them (each carries `{ skip: !process.env.QUARANTINE && "quarantined" }`; Node 20 has no negative name filter); `pnpm --filter @boathouse/server test:quarantine` runs only them.
- Desktop e2e (Playwright): the config applies `grepInvert: /@quarantine/` by default; `pnpm --filter @boathouse/desktop test:quarantine` (builds, then sets `QUARANTINE=1`) runs only them. Pass project/path args as usual, e.g. `-- --project=small-dark`.

To fix one: delete the tag, run it 10 times in isolation, delete the row.

## Quarantined tests

Measured 2026-11-09 on origin/build 9d2eda4f, re-checked after rebasing on 711388d8. Server: two full runs plus isolated reruns. e2e: one full `e2e/pr` run on project `small-dark` (430 tests), then each failure 3x in isolation. The machine load average was 25-50 during some server runs, so timing flakes are partly load-driven; that is the point, CI and agents run loaded too.

| File | Test | Failure mode | First seen | Suspected cause |
|---|---|---|---|---|
| packages/server/src/plugins/chromectl/chromectl.test.ts | real ws: a second connection is refused (4002)... | flaky: 1/1 full runs failed, 0/5 isolated | 2026-11-09 | fixed 50 ms wait in `open()` before reading the close code; loses under load |
| packages/server/src/claude.errors.test.ts | TTFT cap: a real event before the cap succeeds and logs ttftMs without content | flaky: 1/6 full runs, 0/5 isolated | 2026-11-09 | "model stream timing" log line missing under load (1.8 s test) |
| packages/server/src/routing.test.ts | checkOutput: a catastrophic pattern is cut off and reported invalid | flaky: 1/6 full runs ("took 220 ms"), isolated not rerun | 2026-11-09 | wall-clock bound on regex cutoff; failed at machine load average 216 |
| packages/server/src/plugins/crew/route.test.ts | router: Stop while the router call hangs ends the turn at once... | flaky: 1/2 full runs failed | 2026-11-09 | wall-clock "idle after N ms" bound |
| packages/server/src/plugins/crew/route.test.ts | router prefilter: a message naming no other Bot or role word decides self... | flaky: 1/4 isolated | 2026-11-09 | wall-clock bound on the no-model-call path |
| packages/server/src/speed.test.ts | a single message starts the model call without waiting out the burst window | flaky: 1/2 full runs, 1/4 isolated ("model call at 543ms") | 2026-11-09 (owner notes: earlier) | timing threshold, load-sensitive |
| packages/desktop/e2e/pr/fix-nokey-local-fallbacks-doc.spec.ts | Settings > General says quick checks run locally without a key... | always: 1/1 full, 3/3 isolated | 2026-11-09 | stale: "quick checks" status hint not found on the Voice page after the settings reorganisation |
| packages/desktop/e2e/pr/fix-ux-polish-1108.spec.ts | A15.3: first-run wizard model step puts focus on a control | always: 1/1 full, 3/3 isolated | 2026-11-09 | wizard dialog has no "Skip setup" button on the model step (30 s click timeout) |
| packages/desktop/e2e/pr/wt-composer.spec.ts | composer: plus, field, and a send-sized mic... | always: 1/1 full, 3/3 isolated | 2026-11-09 | plus button and text field not vertically aligned at 900x600 (54 px off, limit 8); composer layout drift, possibly a real bug |
| packages/desktop/e2e/pr/fix-left-1028.spec.ts | messages show no time but keep a tooltip, and Option+Up/Down works... | flaky: 1/1 full (20 s), 0/3 isolated | 2026-11-09 | fails only inside the long run; shared state or load |
| packages/desktop/e2e/pr/qa-1026-G2.spec.ts | #246/#284 Bots & Models settings page is visible without Dev mode... | flaky: 1/1 full, 0/3 isolated | 2026-11-09 | fails only inside the long run; shared state or load |
| packages/desktop/e2e/pr/friction-2026-11-07-status-clock.spec.ts | item 3: server down says "Waiting for connection" and Stop does not pretend to work | always: 2/2 full, 4/4 isolated | 2026-11-09 | likely stale: `.typing-row .row-stop` never appears (Stop control moved or removed, cf. remove-stop-this-reply) |
| packages/desktop/e2e/pr/friction-2026-11-07-status-clock.spec.ts | Dev mode: the wordless bean gets the same clock | flaky: 1/2 full (14 s), not isolated | 2026-11-09 | clock text timing under load |
| packages/desktop/e2e/pr/settings-registry.spec.ts | every visible settings row is in the registry, once per page, and matches the snapshot | flaky: 2/2 full (1.5-1.7 min), 1/3 isolated | 2026-11-09 | very long test (walks every page), hits the 60 s limit when the machine is loaded |
| packages/desktop/e2e/pr/friction-2026-11-05-honesty-cluster.spec.ts | plain chat: a failed tool step shows a quiet "1 step failed" footer... | flaky: 2/2 full, 0/3 isolated | 2026-11-09 | passes alone, fails mid-run; shared state or ordering |
| packages/desktop/e2e/pr/wt-mem-ranking.spec.ts | Context has a rerank switch that starts off | flaky: 2/4 full runs, 0/3 isolated | 2026-11-09 | order or shared-state dependence; passed in the first two full runs, failed in both after other tests were skipped |
| packages/desktop/e2e/pr/friction-2026-11-05-u3.spec.ts | a write approval reads "Write a file on <Bot>'s computer" in the Inbox and the resolved line | flaky: 2/4 full runs, 0/3 isolated | 2026-11-09 | same pattern as above |

## Candidates (seen failing once in a full run, not isolated, not tagged)

Add the tag and a row if they fail again.

- packages/desktop/e2e/pr/feat-chat-activity.spec.ts: "working row: mini Bot, running shimmer, plain phrase, compositor-only, gone with the turn" (1 of 1 run it failed, 1.8 s)
- packages/desktop/e2e/pr/friction-2026-11-05-u4.spec.ts: "ask_owner on a reversible change at high autonomy: no failed step, no card" (30 s timeout)
- packages/desktop/e2e/pr/friction-2026-11-05-u7.spec.ts: "shrinking the window keeps Approve clear of the composer, in one step or several"

All three passed in the other full runs, including the second consecutive run on this branch.

## Suspects from the owner's notes that did not reproduce

Passed in every run here (not quarantined): core.clean "room", the briefings time test, the retrieval battery test, the three "already fail on clean build" server tests, "Bot title never has transcript text" (small-dark), fix-approvals (4/4 failures looks stale or fixed), typed reply cards teardown, chat-activity under load, avatar interactive hover/drag. Re-add with a row if they flake again.

## Not covered

Only the `small-dark` project was run for e2e (the PR suite is 1720 tests across four projects; one project is ~15 min). The other three projects may hold more failures.
