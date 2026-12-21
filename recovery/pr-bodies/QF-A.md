QF-A: command safety (wrappers, Bot computer policy, noSandbox, containers)

## Summary

- One wrapper table and one `peel` function in `packages/server/src/destructive.ts` now sit behind the destructive floors, the force-push, merge and repo-delete floors, the Bot computer policy, the Claude Code rules and the session Always-allow keys. Findings agent-internals-01, 02, 05, 06 and 07 and sec-7-01 to 7-06 (a wrapped program such as `timeout --signal KILL 5 rm ...` or `nohup curl -X POST ...` was judged with its flags stripped; redirect targets were not path-checked).
- Bot computer approval cards show the whole command (up to 4000 characters, longer is refused at queue time) and where it runs (sec-6-05). The host route needs its own `unsandboxed` switch on a machine without bubblewrap (sec-6-03). The noSandbox clone is argv end to end, spawned without a shell, and accepts only one strict `git clone` shape (sec-6-01).
- Container hardening (sec-6-06, sec-6-07): `--cap-drop ALL` with only the capabilities the one-time root provisioning needs, a plain node image that runs as a non-root user, and host folders mounted as one `--mount` option (a path with a comma, quote or line break is refused).
- Review rounds 2 to 11 closed the doors the floors and the Bot policy left open: shell keywords, bundled flags, built program names, leading and bare redirects, `find`/`fd -exec`, here-strings and stdin shells, interpreter inline code, `git -c` and `git config` writes, git subcommands that run a program (`rebase --exec`, `bisect run`, `merge-index` and the whole git class table), environment assignments that make a program run, and awk and sed programs that run commands or redirect.
- Round 12 changed one test, `plugins/computer/exec-argv.test.ts`, to follow the fail-closed box start (see Tests and Notes).

## What the owner will notice

- A Bot computer on an image without `box-provision` runs only on the plain node image (as a non-root user). Any other image is refused at start with the message "This computer's image has no isolation step (box-provision), so it was not started. Update the Bot computer image in Settings and start it again." The Bot's command never runs as root there. Decided in audit-1219/qa/reviews/QF-A-int1224.md.
- Approval cards for a Bot computer show the whole command and where it runs (this computer outside the sandbox with your sign-in, or the linked computer with or without a sandbox).
- Commands such as `python3 - <<'EOF'`, `echo ... | python3`, `git -c alias.x=... x`, `xargs -I{} {} ...`, `git rebase --exec`, `git config` writes, and `awk` programs that print and redirect now ask for approval (floor) or queue (Bot computer).
- An assignment before a program (`FOO=1 make`) asks unless the name is on a short harmless list (`CI`, `NODE_ENV`, `TZ`, `LANG`, `LC_*`, `PORT`, `*_URL`, `*_TOKEN`, harmless `GIT_*` names and similar). `MAKEFLAGS`, `RSYNC_RSH`, `*_WRAPPER` and `*_OPTIONS` ask.
- New approval cards appear for `git rm -r/-f`, `docker rmi`, `docker image rm` and `podman`.
- Report-mode Bots can no longer use `sed w`, `sort -o`, `git branch <name>` and similar.
- `awk 'NR>1{print $2}'` asks although it need not (a print plus a `>` in a comparison).
- Containers already running as root from an earlier build keep root until the box is recreated.

## Tests

- New or extended: `src/wrappers.test.ts`, `src/plugins/botcomputer/botcomputer.test.ts`, `src/qfa6.test.ts` to `src/qfa10.test.ts` with `src/qfa10.corpus.ts`, `src/plugins/botcomputer/policy6.test.ts` to `policy10.test.ts`, `plugins/computer/docker.test.ts`, `apple-container.test.ts`, and `plugins/computer/exec-argv.test.ts`. All command strings in the corpora are data for the classifiers; nothing executes them. With `destructive.ts` and `policy.ts` from the parent of each round, that round's tests fail; with the fix they pass.
- Round 12: the plain half of `exec-argv.test.ts` now uses the plain node image (`DEFAULT_BOX_IMAGE` with `fake(false, true)`), the one case a non-isolated box may still run, and asserts no `-u`. A new test, "a non-isolated box on any other image is refused at start, and nothing runs in it", checks both `execArgv` forms and that no exec reached docker. With build's `docker.ts` the file gives 11 tests, 10 pass, 1 fail (the refusal test); with the package's, 11 of 11 pass.
- Round 11 proof: with the parent `destructive.ts`, qfa10 and policy10 give 3 pass, 2 fail.
- Server typecheck: exit 0. `node scripts/test-scoped.mjs --no-e2e` (review 12): 437 tests, 430 pass, 1 fail, rest skipped. The one failure is `remote.integration.test.ts` "a Bot whose computer lives on a linked computer", which also fails on build.
- Handoff run on the head: `plugins/computer` tests 276 of 283, where `present.test.ts` also fails on build.
- The full server suite was not run: no core plumbing file changed in round 12.

## Review

- audit-1219/qa/reviews/QF-A-1.md to QF-A-10.md (changes, except review 4 which was incomplete), QF-A-main10.md (main-session brief for the git-class sweep), QF-A-11.md (pass at 398b27ed1), QF-A-int1224.md (integration note: exec-argv.test.ts failed with QF-A merged) and QF-A-12.md (pass at b810ad037).
- Review 12 covered head b810ad037, which is the branch head. It is 0 behind build and 17 ahead, with a clean merge.
- **Integration (INT-1226).**
  - Tested merged on build 05f2bb194 with seven other packages; the merged tree is b7e9537ec.
  - No test fails only on the merged tree, and all of this package's tests pass.
  - This package adds one core-to-plugin comparison: `inbox.ts` compares to `'botcomputer'` to choose the approval summary length. coreimports.test.ts already fails on build. The follow-up package CORE-1 moves this choice behind a plugin hook and makes that test pass again.
  - It lands as a merge commit pinned to b810ad037. QF-A2 lands after it.

## Notes

- Left for QA: a real Docker and Apple `container` run with the reduced capability set (start, `box_shell`, browser start, snapshot and restore, the files-folder `--mount`; the Apple CLI flags are unverified), and a remote host with and without bubblewrap.
- Not done by design: `echo x | sh` stays outside the floors; sec-6-04 is documented only (docs/security/command-limits-2026-12-20.md). sec-6-02 was refuted by the verifier.
- Minors left for QF-A2: the dashed `git-merge-index` form, env values from substitution, `awk -f`, `rsync -e`, `make -C`, `python3 -m`, `vim -c`, `sqlite3 .shell`, `tar -I`, `scp -S`, `ssh -o ProxyCommand`, variable program names.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
