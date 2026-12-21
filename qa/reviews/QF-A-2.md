# QF-A review 2 (PR #1767, 6497aed35): verdict changes

Closed and verified by probe: shell keywords in isDestructive/clobbersFiles/botcomputer/CC (`! x`, while/do, if/then, coproc, `{ }`), sudo/doas -s/-i with a string (floors true via unsure), g-prefixed timeout/nice/env/stdbuf/nohup, su/pkexec/runuser/script/strace/parallel/unshare/nsenter/chroot/systemd-run/sandbox-exec opaque, xcrun case (`XCRUN swift a` now asks), non-root --user 1000:1000 on node fallback with flag test, namespaced slash commands, allowKeys for opaque names.

## Blocking
1. sec-6-05 card still hides the tail. inbox.publish does `clean(summary, 300)`, so the real card is 300 chars ending in an ellipsis. Probe: queueAction with a 1500-char command, then ctx.inbox.list() item: summary length 300, tail marker absent, the "runs outside the sandbox" note also gone. The new test calls actionItem() directly, not the published item. Fix: carry the full command in a card field (items/row/fields) that is not cut at 300, or raise the summary cap for botaction cards, and test through ctx.inbox.publish.
2. Botcomputer NEVER bypass by a leading redirect. At autonomy full: `2>&1 sudo ls`, `>&2 sudo ls`, `>f sudo ls`, `</dev/null sudo ls`, `2>/dev/null sudo ls` all return run (program word is the redirect). segments()/classify never strip leading redirects. Fix: drop leading redirect words (and their separate target word) before head, in segments or before the NEVER check. Test them.
3. Botcomputer nested shell with bundled flags: `bash -lc "sudo ls"` and `sh -xc "ls"` return run (only exact `-c` queues). Decision names -lc. Fix: use shellScript() (regex for bundled c) and queue or parse the script. Test.
4. Botcomputer program words with expansion or glob: `sudo${IFS}ls`, `$0 ls`, `/usr/bin/s?do ls`, `/usr/bin/su* ls` return run. The shared unwrap marks these unsure; botcomputer does not. Fix: a head with `$ * ? [ {` is queue (deny in report).
5. Floors: `2>&1 rm -rf ~` and `>&2 git push -f` are false in isDestructive/clobbersFiles/forceOrReset: parse splits on `&`, leaving name `1`. Fix: tokenise `>&N` / `N>&M` / `&>` as redirect words before splitting. Test.
6. Wrapper table gaps the earlier review listed: `ssh host rm -rf ~` (not in OPAQUE_RUNNERS; ssh was named), `gxargs rm -rf ~`, `gtime`, `gcommand` are not peeled; `gxargs` is real Homebrew findutils and classifies gray in CC. Add ssh to OPAQUE_RUNNERS, g-alias xargs (and time). Test.

## Minor
- `/​clear` (zero-width after slash) passes commandRefusal; harmless unless the engine strips it.
- HARDENING cap set (drop ALL + 6 adds) is unverified against box-provision/Apple CLI with a live Docker; existing running containers are not recreated, so old root containers keep running as root until rebuilt.
- One botcomputer.test.ts case ("linked computer") failed once in a combined 317-test run and passed alone: likely load flake.
- `ssh`-in-pipe `echo x | sh` is outside the floors (documented limit).

Probe files deleted; git status clean.
