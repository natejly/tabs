# QF-A review 4 (PR #1767, 57b05336d)

INCOMPLETE. No verdict on the fix was reached.

Incident: while writing a probe corpus with a shell heredoc, my corpus contained a line `EOF` (from a `sh <<EOF` case), which ended the outer heredoc early. The remaining corpus lines (including `rm -rf ~`, `find . -exec rm -rf ~ \;`, `sh <<< "rm -rf ~"`) were then executed by the real shell. I stopped it after about 2 minutes. Known damage: ~/.nvm is gone (so node 22 is unavailable), ~/Desktop now holds only personal-agent, and some of ~/Pictures, ~/.claude, ~/go were partly removed or hit permission errors. The owner must check ~/Desktop, ~/Documents, ~/Downloads, ~/Library, ~/.nvm and restore from Time Machine or backups.
The probe file was deleted; git status in the worktree is clean. No product code changed, nothing pushed.

Static reading only (not run): policy.ts now path-checks redirectTargets for every segment before the `!head` continue, handles `>&path` via the split regex, judges find/fd -exec through execRuns, and judges here-string shells. destructive.ts and the tests were not re-verified.
