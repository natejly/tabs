# QF-A main-session note for fix round 10 (fix/qa-qf-a, 345332096)
Verdict: changes.

Written by the main session at 2026-12-20, about 22:45, after QF-A reached its review limit: reviews 6 to 9 ran in wf_2635d2bf-a6e. Review 9 closed every round-9 item and found one more door, in a class that QF-A owns. This round closes that class in one sweep, so review 10 can judge the whole class rather than single spellings.

## Blocking

1. **Review 9, blocking 1: config and template options on `git clone` and `git init`.**
   - In `gitRunsCommand`, for `clone` and `init`, read the values of `-c`, `--config` and `--config=` through the same `gitCfgOk` check that the global `-c` uses.
   - Make `--template` a hit, in both spellings.
   - Tests: three spellings of each, through the classifier functions.
2. **Close the git class: any git option that runs a program, sets config, or points git at hooks, templates, an exec path or a remote helper.**
   - **Build the list from the installed git's own help, never from the network.**
     - Use `git --no-pager help -a` for the list of commands, and `git <cmd> -h` for each porcelain command's options.
     - Keep the help output in a log under $TMPDIR. Do not paste it into tests.
   - **Check at least these:**
     - `-c` and `--config` on any subcommand;
     - `--template`;
     - `--upload-pack` and `-u` (clone, fetch, pull, ls-remote), and `archive --exec`;
     - `--receive-pack` and `--exec` (push, send-pack);
     - `--exec-path`;
     - `rebase -x` and `--exec`, `bisect run`, `submodule foreach`, and the `filter-branch` filters;
     - `difftool -x` and `--extcmd`;
     - `grep -O` and `--open-files-in-pager`;
     - `send-email --to-cmd`, `--cc-cmd` and `--sendmail-cmd`;
     - `--ext-diff` and `--textconv`;
     - remote URLs that start `ext::` or `fd::`;
     - `instaweb` and `daemon`.
   - **For each one, decide:** either a floor hit, or harmless with a one-line reason. An example of a harmless reason: it only runs a program that the config already names, and writing config is already a hit.
   - **Put the table in the spec,** in the round-10 section of fix-QF-A.md. Its columns: option, commands, verdict, reason and the test spellings.
   - **Tests:** three spellings for every hit, through the classifier functions.
3. **The env-assignment class.**
   - `NAME[subscript]=value` (review 9, minor 1) is the same class as `NAME=` and `NAME+=`, which round 9 closed.
   - Make it a floor hit wherever those two are hits.
   - Tests: three spellings.

## Not in this round

- QF-A2 takes the rest:
  - review 9's other minor items;
  - the documented gaps: awk -f, rsync -e, make -C, python3 -m, vim -c, sqlite3 .shell, tar -I, scp -S, ssh -o ProxyCommand and variable path operands;
  - the left-outs of the earlier rounds.

  The main session queues QF-A2 stacked on QF-A. Do not start any of it here.
- **Not this package's failure:** the remote.integration test "a Bot whose computer lives on a linked computer" fails on build too.

## How

- **Write files only with the Write and Edit tools.** Round 6 edited files with an in-place sed, which broke RULES.md rule 1. Do not do that again.
- **Test strings live only in test files written with Write,** and go straight to the classifier functions. They never appear in a Bash line and never reach a shell, exec or spawn.
- **Prove that the tests fail without the fix,** as pkg-common.md says:
  1. Commit.
  2. Check out the parent's destructive.ts and policy.ts.
  3. Run the new tests; they must fail.
  4. Restore the files.
- **Run the server typecheck and `pnpm test:scoped --no-e2e`** through heavy.sh. If the heavy.sh queue stalls on one file for more than 20 minutes, report that file by name, as pkg-common.md says.
- **Start the handoff note** P/audit-1219/handoff/QF-A.md, which does not exist yet. Cover:
  - the classes closed so far, and where (the functions in destructive.ts and policy.ts);
  - the test files of each round (qfa6 to qfa10, policy6 to policy10);
  - the failure-proof method;
  - where the git-class table is;
  - the failures that exist on build too;
  - the heavy.sh stalls.

## For review 10

- **Judge by class,** as PACKAGES-R1.md says under "Close classes, not spellings".
- **The git class and the env-assignment class must be closed.**
  - Check the table against `git <cmd> -h`, and probe spellings.
  - A door in either class that the table missed is blocking.
- **Anything else new goes on the QF-A2 list in the review, as non-blocking.** The existing exception still applies: a working path to deleting owner data, or to reaching the owner's or another Bot's files at full autonomy, is blocking.
- **The PR body (prs/QF-A.md) must list the changes the owner will notice:**
  - writes through `git -c` and `git config` are queued;
  - `FOO=1 make` asks, unless the name is on the harmless list;
  - the python3 heredoc and pipe forms ask;
  - report-mode Bots lose `sed w`, `sort -o` and `git branch <name>`;
  - the floors changed for `git rm`, `docker rmi` and `podman`;
  - `awk 'NR>1{...}'` now asks, when it need not.
