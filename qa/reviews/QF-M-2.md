# QF-M review 2 (fix/qa-qf-m, f2eca387d708cb301b548c0cddabf5ef2a5ce7cb)
Verdict: pass.

Review 1's one blocking item (show that the red full server suite is not from this branch) is closed by a parent-versus-HEAD comparison that I ran myself. No source change was needed. HEAD is the merge of origin/build 2548415c6 into the branch.

## Base
- origin/build (2548415c6) is an ancestor of HEAD, so the branch is current.
- `git merge-tree --write-tree --name-only origin/build HEAD` printed a tree id and no conflict lines.

## Closed items
- Review 1 blocking item (red full suite): closed. Method below; no failing name is caused by this branch.
- sec-4-02: `ownerFields.ts` in protocol is imported by http.ts and scope.ts, which hold no copy. The guard handles nested keys and the per-plugin allow (`packages` writes only `pluginCatalog`). Nothing in plugins declares a settings field key from the widened list, so `unsafeName` in settings.ts flags no built-in. contract (d) fails at the parent and passes at HEAD.
- sec-4-06: `backendFor` never installs unless `install` is true, and only the owner routes pass true. Every tool.ts call uses the default. The security.test.ts sec-4-06 test fails at the parent.
- sec-4-07: audit row without text, 429 on the 31st input, frame limit. The test fails at the parent.
- sec-7-07: pins are server-owned. My probe of the config PUT route passed: a client-sent `projectScriptHashes` is dropped while scripts are off, on or already on. Switching off to on pins only the automatic commands in the file now. A plain save keeps the old pins when the file changed. `runAutomatic` skips unpinned commands with one note. The approve route is owner-only. projectscripts.test.ts fails at the parent (2 of 3 tests; the approve route test is new code).
- sec-7-08: `scheduleCall` is async and asks through `ctx.gate.ask` on create and update. The only caller (delegate.ts:227) passes the signal and returns the promise. schedtools tests fail at the parent.
- sec-7-09: the card lists workspace and baseRef. `workspaceProblem` refuses a path that is missing, outside every project and the Bot home, or a symlink out. The plan check already requires an absolute path or `~/`. missions.test.ts and workspace.test.ts pass at HEAD.

## Blocking
None.

## Minor
- Carried over from review 1, all unchanged and harmless: the contract (e) ratchet gains a `schedtools.ts` gate line; the sec-7-07 pin covers the command text, not the trigger; `settings.setHalted` is outside the backstop; a device that PUTs `capabilities` now gets 403 where it was silently dropped; the phone limit also applies to an owner using the phone route; the `hits` map in devicepanel routes is never pruned.
- A workspace without `baseRef` (no worktree) is not checked by `workspaceProblem`. That is outside sec-7-09, which is about worktrees.

## Commands and results
- Typechecks, via heavy.sh, all finished: protocol `tsc --noEmit` exit 0, server `tsc --noEmit` exit 0, desktop `tsc --noEmit -p tsconfig.web.json` exit 0.
- `pnpm test:scoped --no-e2e`: 123 tests, 119 pass, 4 fail.
  - The failures are 3 `audit: ... owed wake` tests in delegate.test.ts (a `waitFor` timeout) and contract (e). Contract (e) was red on origin/build (its import-closure list contains many existing entries).
  - The owed-wake tests: with the six touched test files run together, one still failed. With the owed/low-memory tests run alone at the parent, 6 of 6 passed. At HEAD alone, 6 of 6 passed. They are timing flakes under load (heavy.sh reported pressure level 2); `delegate.ts` changed by one line.
- Probe (written, run, deleted): config PUT pin handling, 1 test, pass. `git status` is clean.
- Full server suite at HEAD (`pnpm test` in packages/server): 6588 tests, 6486 pass, 60 fail.
- Full server suite at the parent. I ran `git checkout origin/build --` over the 30 modified files of the branch; the new test files stayed. 6608 tests, 6512 pass, 55 fail. The tree was then restored with `git checkout HEAD --` and `git status` is clean.
  - Names failing only at the parent: the new tests, as expected: contract (d), sec-4-06, sec-4-07, sec-7-08 (2), projectscripts.test.ts, plus the owed-wake test and a docx conversion test.
  - Names failing only at HEAD: 15. I re-ran their 12 files alone at HEAD: 6 fail in that run (B12 twice, latency twice, status 13, and `plugins: built-ins...`, which also fails at the parent). The B12, latency and status files pass at the parent (26 of 26) and pass at HEAD alone (26 of 26), so they are load flakes. The two whole-file 120 s timeouts (missions.test.ts, python.test.ts) pass at HEAD alone (60 of 60).
  - The remaining 40-odd failures are the same at the parent: approval table golden, prompt budget, core-imports and WeakMap ratchets, snapshot golden, canvas and files migrations, ownergate device settings (400 versus 403), routeclass, contract (e), and the rest.
- Net: this branch adds no failing test in the full server suite.
