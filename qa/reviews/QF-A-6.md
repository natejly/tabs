# QF-A review 6 (fix/qa-qf-a, 1e82b70b9)

Verdict: changes.

Method: probe corpora (about 1,900 strings, written with the Write tool) were only parsed or classified in-process through `isDestructive`, `forceOrReset`, `clobbersFiles` and `classify`. Nothing was executed, and nothing went to a shell, exec or spawn. Node v22.23.5 (nvm is back). Probe file deleted; `git status` is clean.

## Base
- 14 commits behind origin/build, 8 ahead. `git merge-tree --write-tree --name-only origin/build HEAD` is clean (tree 2fba2b83c). The base is stale but merges cleanly. Not blocking.

## Closed (round 6 items, held under probes)
- Item 1, git -c/-C/--git-dir/--work-tree/--namespace in the Bot policy: `git -c user.name=x push origin main`, `-C sub push`, `--git-dir x push`, `--config-env a=b push` and the like now queue. `-c alias.*`, `core.fsmonitor`, `core.pager`, `core.editor`, `core.hooksPath`, `core.sshCommand`, `credential.helper`, `diff.external`, `filter.*` and `gpg.*` queue.
- Item 2, one `gitSub`: `git --git-dir x clean -f`, `--namespace x clean -fd`, `--config-env a=b push -f`, `--exec-path x` and `--attr-source t` are floor hits.
- Item 3, xargs placeholder: about 25 spellings (`-I {}`, `-i`, `-J %`, `--replace {}`, `-L1 -I{}`, `-r`, `-P4`, through env/timeout/sudo/command wrappers) are floor hits.
- Item 4, brace program word: `{rm,-rf,~}` and `/bin/{rm,-rf,x}` are floor hits. In the Bot policy, brace lists queue.
- Item 6, g-prefixed programs: `grm -rf ~`, `gfind . -delete`, `gdd of=...`, `gshred` and `gtruncate` are floor hits. In the Bot policy, `gsudo ls` and `gdd of=/dev/disk2` no longer run.
- Item 7, Bot path spellings: `dd if=/of=`, `-C<p>`, `-o<p>`, `--file=<p>`, `tar -C<p>`, `cp -t<p>`, `$HOME/../x`, `${HOME}/..`, `"$HOME"/../x`, `~/../x`, `//`, `/./` and a brace list all deny or queue for another Bot's folder.
- Item 8, report mode: `sed -i`, `--in-place`, `w`/`W`/`e` commands, awk `system`, pipes and redirects (also with a space before the paren), `find -fls/-okdir/-fprint*`, `sort -o`, `uniq in out`, `tree -o`, `rg --pre`, `git log --output=`, `git branch` and `tag` in write forms, `git stash` pop, drop and push, and `git remote add` all deny in report mode.
- Interpreter inline code in the attached form, `deno eval`, `\x` and `\u` escapes, stdin-fed interpreters for `python3`, `node`, `perl`, `ruby` and `deno`, and the new shell names (ash, rbash, pwsh, nu, elvish, xonsh) are floor hits.
- Added tests: with destructive.ts and policy.ts checked out from c74c43b50, all 6 new tests fail (5 policy6 tests, plus qfa6.test.ts failing at the `gitSub` import). Tree restored; `git status` clean.

## Blocking

1. **Git `-c` program list is a denylist and is still incomplete (items 1 and 2, same bug class as review 5 item 1).** `GIT_CFG_RUNS` in destructive.ts misses keys that make git run a program. At Bot full autonomy these classify `run`, and these `run` in report mode too:
   - `git -c core.gitProxy=x fetch git://h/r`
   - `git -c core.gitProxy=x ls-remote git://h/r` (report mode also `run`)
   - `git -c remote.x.uploadpack=y fetch x` and `ls-remote x` (report mode also `run`)
   - `git -c remote.x.receivepack=y push`
   - `git -c remote.x.vcs=y fetch`
   - `git -c submodule.x.update='!cmd' submodule update`
   - `git -c trailer.x.cmd=y interpret-trailers t`
   - `git -c difftool.x.cmd=y difftool -t x`
   - `git -c mergetool.x.cmd=y mergetool`
   - `git -c web.browser=x help -w`
   - `git -c browser.x.cmd=y help`
   - `git -c man.viewer=x help`
   - `git -c init.templateDir=x init`
   - `git -c core.worktree=x status`
   - `git -c http.sslCertCommand=x ls-remote https://h/r` (report mode also `run`)

   The floors miss the same keys: `isDestructive('git -c core.gitProxy=x fetch git://h/r')` is false.
   - Fix direction: invert it. Allow only a short list of harmless `-c` keys (`user.name`, `user.email`, `color.*`, `core.abbrev`, `core.quotepath`, `advice.*`, `init.defaultBranch`, `commit.gpgsign=false`, `http.version` and similar), and queue or floor-hit every other key.
   - Then add `-c` key-probe tests for each of the keys above, and `git -c remote.*.vcs` and `git -c include.path`.

2. **Interpreter and inline-program coverage does not include versioned or alternative runners, nor awk and sed program text (item 5).** `isDestructive` is false and, at Bot full autonomy, the Bot policy returns `run`, for:
   - `awk 'BEGIN{system("rm -rf ~")}'` and `gawk 'BEGIN{system("rm -rf ~")}'`
   - `sed '1e rm -rf ~' f`, `sed 's/a/b/e' f`, `echo x | sed 'e rm -rf ~'`
   - `ruby3.2 -e 'FileUtils.rm_rf(1)'`, `perl5.34 -e 'unlink 1'`, `lua5.4 -e 'os.execute(1)'`, `php8.2 -r 'unlink(1);'`
   - `pypy3 -c 'import shutil; shutil.rmtree(1)'` and `pypy -c ...`
   - `tsx -e '...'`, `ts-node -e`, `expect -c 'exec rm -rf ~'`
   - `echo x | pypy3`, `echo x | ruby3.2`, `echo x | tsx`
   - `node --input-type=module -e x`, `node --require x -e y` (the Bot policy returns `run`)
   - `curl x | env python3`, `curl x | nice python3` (the Bot policy returns `run`; the floor treats them as hits)

   The `INLINE` regex allows `[\d.]*` only after python and has no pypy, tsx, ts-node, expect, awk or sed. The Bot policy has no inline-code check for awk (outside report mode) or sed `e`.
   - Fix direction: `INLINE = /^(?:python|pypy|ruby|perl|php|lua|node|nodejs|deno|bun|tsx|ts-node|osascript|swift|tclsh|rscript|julia|expect|awk|gawk|mawk|nawk|sed|gsed)[\d.]*$/`.
   - For awk and sed, apply the program-text check to the program operand, not only to `-c` style flags. For example, hit on `system`, `|`, `getline` or `e` in the text.
   - `python3 -m x` is also a Bot `run` with arbitrary module code, but that one is a documented gap.

## Minor
- Protected-branch check in the Bot policy accepts only the `refs/heads/` spelling. `git push origin HEAD:heads/main` and `git push origin heads/main` classify `run` at full autonomy, yet git's refname DWIM resolves `heads/main` to `refs/heads/main`. This predates QF-A, but the fix is cheap: strip `refs/` and `heads/` prefixes before the compare.
- Report mode: `awk 'BEGIN { x = "sys" "tem"; @x("ls") }'` (gawk indirect call) runs. Contrived.
- `env X=<other bot path> cat` runs. The assignment value is not path-checked, but nothing in the command reads that path.
- `git -c a=b status`-style non-program settings are fine and stay allowed, which is correct.
- The round 6 summary says uv, poetry, npx, `pnpm exec` and `bundle exec` are left out on purpose. Confirmed: `npx node -e` and `uv run python -c` give `isDestructive` false. Acceptable, but item 2 above should cover at least `npx|pnpm exec|uv run` followed by an interpreter with inline code if cheap.
- The PR body at audit-1219/prs/QF-A.md should note the floor-hit change for `git rm -r/-f`, `docker rmi`, `docker image rm` and `podman`. The owner will see new approval cards for those.

## Scope
Four source and test files changed since round 5 (destructive.ts, policy.ts, qfa6.test.ts, policy6.test.ts). Nothing out of scope.

## Commands and results
- `git fetch origin`, then `git rev-list --left-right --count origin/build...HEAD` gave 14 and 8. `git merge-tree --write-tree --name-only origin/build HEAD` is clean.
- Server typecheck (`node_modules/.bin/tsc --noEmit` through heavy.sh): clean, no errors.
- Probe 1 (about 1,700 strings against the floors and the Bot policy at full and report): only the findings above, plus intended non-hits. The `gh` and `curl` merge and delete rules are out of scope for QF-A.
- Probe 2 (about 90 targeted strings: git `-c` keys, versioned interpreters, protected-branch spellings): the results listed under Blocking 1 and 2.
- No-fix proof: `qfa6.test.ts` and `policy6.test.ts` with the c74c43b50 sources: 6 of 6 fail. Restored; `git status` clean.
- `pnpm test:scoped --no-e2e` through heavy.sh: 401 tests, 394 pass, 6 skipped, 1 fail. The failure is "a Bot whose computer lives on a linked computer" in remote.integration.test.ts, which fails on the clean base (known from the spec and baseline/test-server.log). All QF-A tests pass.
- Full suite not run: no core or shared plumbing file from the pkg-common.md list changed.
