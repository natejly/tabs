# QF-A: command safety (wrappers, Bot computer policy, noSandbox, containers)

Server package only. One wrapper table and one `peel` function in `packages/server/src/destructive.ts` sit behind the destructive floors, the force-push/merge/repo-delete floors, the Bot computer policy, the Claude Code rules and the session Always-allow keys. Full history per round: audit-1219/qa/fix-QF-A.md.

## Findings
agent-internals-01/02/05/06/07, sec-7-01 to 7-06, sec-6-01, 6-03 to 6-07, plus review rounds 1 to 5 (shell keywords, redirects, here-strings, interpreters, erase programs).

## Round 6 (review 5)
- One `gitSub` parser for the floors and the Bot policy: `-c`, `-C`, `--git-dir`, `--work-tree`, `--namespace`, `--config-env`, `--attr-source`, `--super-prefix` values are skipped; `-c` settings that run a program (alias, pager, editor, fsmonitor, hooksPath, ...) are floor hits and queue in the Bot policy.
- xargs replace strings (`-I`, `-J`, `-i`, `--replace`) as the program, or a shell/interpreter behind them, are unreadable; brace-expanded program words are unreadable.
- Interpreter inline code in attached form, on stdin (pipe, here-string, here-doc, redirect), beside a substitution, `deno eval`, `eval`/`\x` escapes; ash, rbash, pwsh, nu, elvish, xonsh are shells.
- g-prefixed GNU programs fold to their base name (floors and Bot policy).
- Bot path check reads `if=`/`of=` values, attached short options, `$HOME/..`, and queues brace lists.
- Report mode: per-program write and run flags for sed, awk, sort, find, uniq, tree, rg, date and git (branch, tag, remote, stash, `--output`).
- Minor: more opaque runners, `git rm -r`, `git filter-repo`, `docker rmi`, `docker image rm`, podman, `tar --remove-files`, `find -fprint`.

## Tests
`src/qfa6.test.ts` and `src/plugins/botcomputer/policy6.test.ts` (all strings are data given to the classifiers; none is executed). With destructive.ts and policy.ts from the previous commit all of them fail; with the fix they pass. Existing wrappers, botcomputer, destructive, feel, approvals and claude-code policy tests pass.

## What the owner will notice
- Commands such as `python3 - <<'EOF'`, `echo ... | python3`, `git -c alias.x=... x` and `xargs -I{} {} ...` now ask for approval (floor) or queue (Bot).
- Round 7: any `git -c key=...` outside a short harmless list asks (floor) or queues (Bot); `awk`/`sed` programs that run commands, versioned interpreters (`ruby3.2 -e`, `pypy3 -c`, `tsx -e`) and `npx node -e` now ask.
- New approval cards also appear for `git rm -r/-f`, `docker rmi`, `docker image rm` and `podman` (floor hits since round 6).
- Report-mode Bots can no longer use `sed w`, `sort -o`, `git branch <name>` and similar.
- A Bot computer on a custom image without `box-provision` now refuses to start, with a message that says to update the image (the plain node image still runs, as a non-root user).

## Round 8
- Git subcommands that run a command (`rebase --exec/-x`, `bisect run`, `submodule foreach`, `difftool -x`, `filter-branch`, `--upload-pack/--exec`, ...) are floor hits and queue (deny in report). `git -c` allowlist from round 7 also queues for a Bot.
- Environment assignments that make a program run (`GIT_SSH_COMMAND=`, `PAGER=`, `LD_PRELOAD=`, `BASH_ENV=`, `NODE_OPTIONS=`, `GIT_CONFIG_*`, also after `env` or via `export`) ask / queue, except a short harmless list.
- sed and awk programs are read with option tables and a real sed script scanner; any `e`/`w` command, unknown option or unreadable program asks / queues. Round 7 floor changes for `git rm`, `docker rmi`, `podman` are as noted above.
- Tests: `src/qfa8.test.ts`, `src/plugins/botcomputer/policy8.test.ts` (data only); with the round 7 sources 0 pass, 4 fail; with the fix they pass. Removed stray empty `widgets/idgets.css`.

## Round 9
- awk programs that print and hold a `>` (output redirect, any target) ask / queue (deny in report); an awk program with a comparison and no print stays allowed.
- `NAME+=value` assignments are read like `NAME=value` (append is never harmless).
- `git config` write forms (value operand, `--add`, `--replace-all`, `set`, `--unset`, `--edit`, `--global/--system` writes) with a key outside the `git -c` allowlist ask / queue; read forms (`--get*`, `--list`, `get`, `list`, a lone key) stay allowed.
- Behaviour change: the environment-assignment rule is now an allowlist. An assignment before a program (`FOO=1 make`) asks unless the name is on a short harmless list (CI, NODE_ENV, TZ, LANG, LC_*, color, DEBUG, PORT, HOST, `*_URL/_TOKEN/_KEY/_ID/_NAME/...`, harmless GIT_* names, `PAGER/EDITOR=cat`). `MAKEFLAGS`, `RSYNC_RSH`, `*_WRAPPER`, `*_OPTIONS` and friends ask.
- Tests: `src/qfa9.test.ts`, `src/plugins/botcomputer/policy9.test.ts` (data only). Older tests that used `FOO=1` as a harmless name now use `CI=1`.

## Round 11
- `git merge-index <program>` (runs a program per unmerged file) now always asks (floor) or queues (Bot). Table verdicts for nine other newer git commands: harmless. Test: qfa10/policy10 corpus group 'merge-index program'; fails 2 tests on the parent.

## Round 10
- Git class closed by sweep (table in the spec, round 10): `-c`/`--config` and `--template` on `git clone` and `git init`; `--exec-path=dir`; `--upload-pack`, `--receive-pack`, `--exec` in any abbreviation; `send-email` command options; `name::address` remote URLs (`ext::`, `fd::`) on remote-taking subcommands; and whole subcommands that serve, schedule or drive other tools (`daemon`, `instaweb`, `http-backend`, `receive-pack`, `shell`, `web--browse`, `for-each-repo`, `svn`, `p4`, `cvs*`, `scalar`, `maintenance start/register`). All ask (floor) or queue (Bot; deny in report mode).
- `help.autocorrect` left the `git -c` allowlist (a near-miss subcommand would dodge the push and reset floors).
- `NAME[subscript]=value` is read like `NAME=value` and `NAME+=value`.
- What the owner will notice (all rounds): writes through `git -c` and `git config` are queued; `FOO=1 make` asks unless the name is on the harmless list; python3 heredoc and pipe forms ask; report-mode Bots lose `sed w`, `sort -o` and `git branch <name>`; floors changed for `git rm`, `docker rmi` and `podman`; `awk 'NR>1{print $2}'` asks although it need not (print plus `>` in a comparison).
- Tests: `src/qfa10.test.ts`, `src/qfa10.corpus.ts` (shared data), `src/plugins/botcomputer/policy10.test.ts`.

## Left for QA
Real Docker and Apple container run with the reduced cap set; remote host with and without bubblewrap (see the spec).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
