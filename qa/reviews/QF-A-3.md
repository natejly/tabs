# QF-A review 3 (PR #1767, ba8383c84)

Verdict: changes.

Earlier-review items: card (whole command, cap 5000 for botcomputer approvals, tail kept through inbox.publish: probed 1500 and 3990 char commands, both keep the tail and the unsandboxed note), leading redirects before a program, bundled -lc flags (queue), $/glob program words (queue/deny), `>&N` tokenising, ssh in OPAQUE_RUNNERS, g-prefixed wrappers: all closed in my probes (about 120 botcomputer spellings, 60 floor spellings).

Blocking
1. botcomputer: redirect with no program word skips every path rule. `>/etc/x`, `> /etc/x`, `2>/etc/x`, `&>/etc/x`, `>../x`, `exec >/etc/x`, `exec 3>/etc/x` all return run at full autonomy (they truncate the file). classify does `if (!head) continue` before the path loop, so the collected `lead` words are never checked.
2. botcomputer: `>&path` / `2>&path` spelling. `echo hi >&/etc/passwd`, `ls >&/Users/foo`, `echo hi 2>&/etc/x` return run. The path loop splits on `[<>]+` and leaves `&/etc/x`, which is not PATHISH. (`&>/etc/x` is handled; `>&` is not.)
3. botcomputer: `find -exec/-execdir` is not judged. `find . -exec sudo ls {} \;`, `find . -execdir launchctl list \;`, `find . -exec docker ps \;` return run at full: the NEVER rule is bypassed. The floors already peel find -exec; the policy does not.
4. floors: `watch "nice rm -rf ~"`, `watch "sudo rm -rf ~"`, `watch "env rm -rf ~"`, `watch "nice git push -f"` are false in isDestructive, clobbersFiles and forceOrReset (and gray/ask only in Claude Code). peel's watch step splices the inner command in after the wrapper loop, so a wrapper inside it is never peeled. `find . -exec watch "nice rm -rf ~" \;` likewise.

Minor
- `sh <<< "sudo ls"` / `bash <<<"..."` (stdin shell, no -c) runs at full in botcomputer and is false in the floors (`sh <<< "rm -rf ~"`). Not on the decision list; a shell with no script operand is an uncertain parse and should fail closed.
- inbox clean() collapses newlines, blank lines and runs of spaces in the card (`echo a\n\n b` shows as `echo a b`). The tail is no longer hidden, but a multi-line command reads as one line.
- remote.integration.test.ts timed out here at 38 s inside an `until` (30 s default); the same file with the earlier subtests ran 82/88 elsewhere. I could not tell load from regression; the author should rerun it in isolation.
- Probe files were deleted; git status is clean.
