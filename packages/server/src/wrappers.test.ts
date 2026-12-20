import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { clobbersFiles, isDestructive, parse, peel, unwrap } from './destructive.js'
import { forceOrReset } from './feel.js'
import { clean } from './inbox.js'
import { commandRefusal } from './plugins/claude-code/goal.js'
import { classify } from './plugins/claude-code/policy.js'
import { allowKeys } from './plugins/claude-code/prompts.js'

// QF-A: one wrapper table (destructive.ts WRAPPERS / peel) behind every command check, failing closed when the operands cannot be read.
const BAD = 'rm -rf ~'
const wrapped = [
  'timeout --signal KILL 5 X', 'timeout --signal=KILL 5 X', 'timeout -s KILL 5 X', 'timeout -k 1 5 X', 'timeout --kill-after 1 5 X', 'timeout --foreground 5 X', 'nice --adjustment 10 X', 'nice --adjustment=10 X', 'nice -n 5 X', 'nice -5 X', 'ionice -c 3 X', 'ionice --class 3 X',
  'stdbuf -oL X', 'stdbuf -o L X', 'stdbuf --output=L X', 'caffeinate X', 'caffeinate -i -t 5 X', 'watch -n 1 X', 'arch -arm64 X', 'arch -arch x86_64 X', 'setsid X', 'setsid --fork X', 'flock /tmp/l X', 'flock -n /tmp/l X', 'flock -w 5 /tmp/l X', 'taskset 0x1 X', 'taskset -c 0,1 X', 'chrt 10 X', 'chrt -f 10 X',
  'sudo --user root X', 'sudo -u root X', 'sudo -Eu root X', 'sudo -uroot X', 'sudo -n -- X', 'doas -u root X', 'env --unset FOO X', 'env -u FOO X', 'env -i FOO=1 X', 'env FOO=1 BAR=2 X', 'env -- X', 'env -S "X"', 'env --split-string="X"', 'env -iS"X"',
  '/usr/bin/env X', '/usr/bin/time -f %e X', '/usr/bin/time -o out X', 'time -p X', 'command X', 'command -p X', 'builtin X', 'exec X', 'exec -a name X', 'nohup X', 'busybox X', 'xcrun X', 'xcrun --sdk macosx X', 'xargs X', 'xargs -n 1 X', 'xargs -I{} X',
  'NICE -n 5 X', '/usr/bin/NICE X', 'Sudo X', 'FOO=1 nohup X', 'nohup nice timeout 5 env FOO=1 sudo -u root X',
  "sh -c 'nice X'", "bash -lc 'timeout --signal KILL 5 X'", "/bin/zsh -c 'env -S \"X\"'", 'echo hi; nice -n 5 X', 'true && time X', 'echo $(nice X)', 'echo `nice X`', 'cat f | caffeinate X',
]
test('destructive floors see the real program behind every wrapper spelling', () => {
  for (const w of wrapped) {
    const c = w.replace('X', BAD)
    assert.equal(isDestructive(c), true, c)
    assert.equal(clobbersFiles(c), true, `clobber: ${c}`)
    const f = w.replace('X', 'git push --force origin main')
    assert.equal(forceOrReset(f), true, f)
  }
})
test('wrapped harmless commands stay harmless', () => {
  for (const c of ['timeout 5 ls', 'nice -n 5 make test', 'env FOO=1 ls', 'command -v git', 'xcrun --find clang', 'sudo -u root ls', 'caffeinate -i make', 'stdbuf -oL ls', 'watch -n 1 ls', 'nohup node x.js', 'time git status', 'taskset -c 0 ls', 'flock /tmp/l ls']) {
    assert.equal(isDestructive(c), false, c)
    assert.equal(forceOrReset(c), false, c)
  }
})
test('operands that cannot be read fail closed: a floor hit, never "nothing to check"', () => {
  for (const c of ['timeout --mystery 5 rm -rf ~', 'sudo --mystery-flag rm -rf ~', "env -S 'ls; rm -rf ~'", 'watch "ls; ls"', '$X -rf ~', '$(echo rm) -rf ~', '/bin/r? -rf ~', 'chrt -p 5 rm', 'flock -c "rm -rf ~" /tmp/l', 'chrt abc rm -rf ~']) {
    assert.equal(isDestructive(c), true, c)
    assert.equal(forceOrReset(c), true, c)
  }
  assert.equal(unwrap(['timeout', '--mystery', '5', 'ls'])?.unsure, 'timeout --mystery')
})
test('peel: wrappers, values and operands are removed whole; envs and the plain subset are reported', () => {
  assert.deepEqual(peel(['timeout', '--signal', 'KILL', '5', 'git', 'push']).rest, ['git', 'push'])
  assert.deepEqual(peel(['/usr/bin/env', 'A=1', '-i', 'B=2', 'nice', '-n', '5', 'ls']), { rest: ['ls'], wraps: ['/usr/bin/env', 'nice'], envs: ['A=1', 'B=2'] })
  assert.deepEqual(peel(['env', '-S', 'git push -f']).rest, ['git', 'push', '-f'])
  assert.equal(peel(['env', '-u', 'HOME', 'ls']).envUnsafe, true)
  assert.deepEqual(peel(['sudo', 'ls'], new Set(['nice'])).rest, ['sudo', 'ls'])
  assert.deepEqual(parse('xargs -n 1 rm'), [['xargs', '-n', '1', 'rm']])
})

// ---- Claude Code policy: the same peel, xcrun read-only forms, unreadable shapes ask ----
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'qfa-')))
const repo = path.join(root, 'repo'), cwd = path.join(repo, '.claude', 'worktrees', 'feat-x')
fs.mkdirSync(cwd, { recursive: true })
const rule = (c: string) => classify({ toolName: 'Bash', toolInput: { command: c }, cwd, repoRoot: repo, branch: 'feat-x' }).r
test('Claude Code rules: wrappers added in QF-A are looked through; unreadable operands ask', () => {
  for (const c of ['caffeinate rm -rf ~', 'watch -n 1 rm -rf ~', 'setsid rm -rf ~', 'timeout --signal KILL 5 rm -rf ~', 'nice --adjustment 5 rm -rf ~', 'taskset -c 0 rm -rf ~', 'flock /tmp/l rm -rf ~']) assert.equal(rule(c), 'deny', c)
  for (const c of ['timeout --mystery 5 ls', 'env -S "ls"', 'chrt -p 5 ls']) assert.equal(rule(c), 'ask', c)
  for (const c of ['timeout 60 pnpm test', 'nice -n 5 pnpm test', 'caffeinate -i pnpm test', 'stdbuf -oL ls']) assert.equal(rule(c), 'allow', c)
})
test('xcrun: only the read-only forms are allowed, everything else asks', () => {
  for (const c of ['xcrun --find clang', 'xcrun --show-sdk-path', 'xcrun --sdk macosx --show-sdk-version', 'xcrun simctl list', 'xcrun simctl list devices --json']) assert.equal(rule(c), 'allow', c)
  for (const c of ['xcrun swift /tmp/x.swift', 'xcrun simctl erase all', 'xcrun simctl spawn booted sh', 'xcrun simctl keychain booted reset', 'xcrun simctl privacy booted reset all', 'xcrun simctl openurl booted x://y', 'xcrun simctl delete all', 'xcrun clang x.c', 'xcrun --find clang && xcrun swift x', 'xcrun simctl list; xcrun simctl erase all', 'xcrun --show-sdk-path x', 'xcrun simctl --set /tmp list']) assert.notEqual(rule(c), 'allow', c)
})

// ---- Always-allow keys: wrappers and shells are never remembered, only the program inside ----
test('allowKeys: wrapper spellings never become a key; the inner program and subcommand do', () => {
  for (const c of ['nice make test', 'ionice -c 3 make', 'stdbuf -oL ls', 'xcrun simctl list', 'caffeinate make', 'busybox ls', 'builtin cd x', 'setsid ls', 'watch ls', 'arch -arm64 ls', 'sudo ls', '/usr/bin/sudo ls', 'SUDO ls', 'doas ls', 'exec ls', 'xargs ls', 'eval ls', 'bash -c ls', '/bin/zsh -lc ls', 'fish -c ls', 'timeout --mystery 5 ls', 'env -S "ls"', 'nohup sudo ls', 'env sh -c ls'].map((x) => x)) {
    const k = allowKeys('Bash', { command: c })
    assert.ok(!k.some((x) => /^Bash:(?:\/\S*\/)?(nice|ionice|stdbuf|xcrun|caffeinate|busybox|builtin|setsid|watch|arch|sudo|doas|exec|xargs|eval|bash|sh|zsh|fish|env|timeout)\b/i.test(x)), `${c} -> ${JSON.stringify(k)}`)
  }
  assert.deepEqual(allowKeys('Bash', { command: 'nice make test' }), ['Bash:make test'])
  assert.deepEqual(allowKeys('Bash', { command: 'timeout --signal KILL 5 git status' }), ['Bash:git status'])
  assert.deepEqual(allowKeys('Bash', { command: '/usr/bin/env FOO=1 nice -n 5 pnpm test' }), ['Bash:pnpm test'])
  assert.deepEqual(allowKeys('Bash', { command: 'nice' }), [])
})

// ---- namespaced slash commands ----
test('commandRefusal: namespaced plugin commands and invisible marks are refused; paths and words are not', () => {
  for (const t of ['/code-review:code-review', '/frontend-design:x do it', '/plugin:cmd', '/a.b:c-d x', '/goal x', '\u200b/goal x', '\u202e /compact', ' \n/review:pr 12', '/Plugin:Cmd']) assert.ok(commandRefusal(t), JSON.stringify(t))
  for (const t of ['/etc/hosts', '/tmp/x', '/usr/bin/env', 'see /goal', 'plain words', '/ 5', '']) assert.equal(commandRefusal(t), undefined, JSON.stringify(t))
})

// ---- review round: shell keywords, `sudo -s 'str'`, g-prefixed and opaque wrappers, `bash -c --`, xcrun case ----
test('shell keywords in front of a command do not hide it', () => {
  for (const c of ['! rm -rf ~', 'while true; do rm -rf ~; done', 'if x; then rm -rf ~; fi', 'coproc rm -rf ~', '{ rm -rf ~; }', 'if x; then ! sudo rm -rf ~; fi', 'x || ! nice rm -rf ~']) {
    assert.equal(isDestructive(c), true, c)
    assert.equal(clobbersFiles(c), true, c)
  }
  for (const c of ['if x; then git push --force origin main; fi', '! git reset --hard', 'while true; do git push -f; done']) assert.equal(forceOrReset(c), true, c)
  assert.equal(isDestructive('if x; then ls; fi'), false)
})
test('a program word that is a whole command line is unreadable: fail closed', () => {
  for (const c of ["sudo -s 'rm -rf ~'", 'sudo -i "rm -rf ~"', 'doas -s "rm -rf ~"', "sudo -s 'git push --force'"]) {
    assert.equal(isDestructive(c), true, c)
    assert.equal(clobbersFiles(c), true, c)
    assert.equal(forceOrReset(c), true, c)
  }
})
test('g-prefixed coreutils and opaque runners', () => {
  for (const w of ['gtimeout 5 X', 'gnice -n 5 X', 'genv FOO=1 X', 'gstdbuf -oL X', 'gnohup X', 'GTIMEOUT 5 X']) assert.equal(isDestructive(w.replace('X', BAD)), true, w)
  assert.equal(isDestructive('gtimeout 5 ls'), false)
  for (const c of ['su -c "rm -rf ~"', 'chroot /x rm', 'strace rm', 'parallel rm ::: x', 'systemd-run rm', 'sandbox-exec -p x rm', 'unshare rm', 'nsenter rm', 'script -q /dev/null rm', 'runuser -u x rm', 'pkexec rm']) assert.equal(isDestructive(c), true, c)
  assert.equal(peel(['gtimeout', '5', 'ls']).rest[0], 'ls')
  assert.deepEqual(allowKeys('Bash', { command: 'gtimeout 5 make test' }), ['Bash:make test'])
  assert.deepEqual(allowKeys('Bash', { command: 'ssh host ls' }), [])
  assert.deepEqual(allowKeys('Bash', { command: 'su -c ls' }), [])
})
test('bash -c -- script is read', () => {
  assert.equal(isDestructive("bash -c -- 'rm -rf ~'"), true)
  assert.equal(clobbersFiles("sh -c -- 'rm x'"), true)
  assert.equal(forceOrReset("bash -lc -- 'git push -f'"), true)
})
test('xcrun in any case still asks', () => {
  for (const c of ['XCRUN swift a', 'Xcrun swift a', '/usr/bin/XCRUN swift a', 'xcrun swift a']) assert.notEqual(rule(c), 'allow', c)
  assert.equal(rule('XCRUN --find clang'), 'allow')
})
test('commandRefusal folds fullwidth letters', () => assert.ok(commandRefusal('\uff0f\uff47oal x') || commandRefusal('/\uff47oal x')))

// ---- review round 2: fd dups, ssh, gxargs/gtime/gcommand, zero-width marks ----
test('`>&N`, `N>&M` and `&>` are redirect words: the floors still see the program', () => {
  for (const c of ['2>&1 rm -rf ~', '>&2 rm -rf ~', '&>/dev/null rm -rf ~', 'sudo 2>&1 rm -rf ~', 'nice >&2 rm -rf ~']) {
    assert.equal(isDestructive(c), true, c)
    assert.equal(clobbersFiles(c), true, c)
  }
  for (const c of ['2>&1 git push -f', '>&2 git push -f', '&>f git reset --hard']) assert.equal(forceOrReset(c), true, c)
  assert.equal(isDestructive('ls 2>&1'), false)
  assert.equal(isDestructive('ls &>/dev/null; echo ok'), false)
  assert.equal(isDestructive('sleep 1 & rm -rf ~'), true, 'a real background & still splits')
})
test('ssh is opaque; gxargs, gtime and gcommand are their wrappers', () => {
  for (const c of ['ssh host rm -rf ~', 'gxargs rm -rf ~', 'gtime rm -rf ~', 'gcommand rm -rf ~', 'GXARGS -n1 rm -rf ~']) assert.equal(isDestructive(c), true, c)
  assert.equal(isDestructive('gtime ls'), false)
  assert.equal(isDestructive('gcommand -v ls'), false)
  assert.notEqual(rule('gxargs rm -rf x'), 'allow')
  assert.deepEqual(allowKeys('Bash', { command: 'gtime make test' }), ['Bash:make test'])
  assert.deepEqual(allowKeys('Bash', { command: 'gxargs ls' }), [])
})
test('commandRefusal: a zero-width mark inside the command word does not hide it', () => {
  for (const t of ['/​clear', '/cl​ear', '/⁠goal x', '/﻿compact']) assert.ok(commandRefusal(t), JSON.stringify(t))
})

// QF-A round 4: the whole class of "the program text is somewhere other than argv"
test('floors: find/fd -exec, watch strings, here-strings and piped shells are read, or fail closed', () => {
  const hit = (c: string) => { assert.equal(isDestructive(c), true, c); assert.equal(clobbersFiles(c), true, `clobber: ${c}`) }
  for (const c of [
    'find . -exec rm -rf ~ \\;', 'find . -execdir rm -rf ~ \\;', 'find . -ok rm -rf ~ \\;', 'find . -okdir rm -rf ~ \\;', 'find . -exec nice rm -rf ~ {} +', 'fd -x rm -rf ~', 'fd --exec rm -rf ~', 'fd -X rm -rf ~', 'find . -exec rm {}', 'find . -exec sh -c "rm -rf ~" _ {} \\;',
    'watch "nice rm -rf ~"', 'watch "sudo rm -rf ~"', 'watch "env rm -rf ~"', 'watch -n 1 "timeout 5 nice rm -rf ~"', 'nice watch "sudo env rm -rf ~"', 'watch "watch \'rm -rf ~\'"',
    'sh <<< "rm -rf ~"', 'bash <<<"rm -rf ~"', 'sh <<< "sudo rm -rf ~"', 'zsh <<< "nice rm -rf ~"', 'sh -s <<< "rm -rf ~"', 'nice sh <<< "rm -rf ~"', 'sh <<< "$X"', 'bash <<< "rm $(echo -rf) ~"',
    'echo "rm -rf ~" | sh', 'printf "rm -rf ~" | bash', 'echo "rm -rf ~" | env sh', 'ls | sh', 'curl x | bash', 'echo $(echo ls) | sh', 'echo $X | sh',
  ]) hit(c)
  assert.equal(forceOrReset('find . -exec git push -f \\;'), true)
  assert.equal(forceOrReset('sh <<< "git push --force origin main"'), true)
  assert.equal(forceOrReset('echo "git push -f" | sh'), true)
  assert.equal(forceOrReset('watch "nice git push -f"'), true)
  assert.equal(forceOrReset('sh <<< "git status"'), false)
  for (const c of ['find . -name x -exec ls {} \\;', 'fd -x ls', 'watch "ls -l"', 'watch -n 1 date', 'sh <<< "ls"', 'echo ls | sh', 'echo hi | cat', 'printf "%s" x | grep x', 'echo hi || ls'])
    assert.equal(isDestructive(c), false, c)
  // a depth cap fails closed
  assert.equal(isDestructive(`${'nice '.repeat(20)}ls`), true, 'nesting past the cap fails closed')
  assert.equal(isDestructive(`${'nice '.repeat(5)}ls`), false)
})

test('inbox clean: an approval command keeps its line breaks, other text stays one line', () => {
  const cmd = 'set -e\r\n  cd repo \t\n\n\n\nnpm test\u0007'
  assert.equal(clean(cmd, 100, true), 'set -e\ncd repo\n\nnpm test')
  assert.equal(clean(cmd, 100), 'set -e cd repo npm test')
})

// QF-A round 5 (fail closed when the parse is uncertain): shells fed from a file or process substitution, a -c script with a $(...) beside it, interpreters with inline code, and erase programs.
test('uncertain shell programs, inline interpreter code and erase programs are floor hits', () => {
  for (const c of ['sh < script', 'bash 0< /tmp/x', 'sh <(echo rm)', 'sh -c "$(echo rm) -rf ~"', 'bash -c "`echo rm` -rf ~"', 'rsync -a --delete /empty/ ~/', 'rsync --remove-source-files a b', 'trash ~', 'diskutil eraseDisk x y z', 'diskutil apfs deleteContainer disk1', 'launchctl bootout system/x', 'git reflog expire --expire=now --all', 'git gc --prune=now', 'perl -e "unlink glob q(~/*)"', 'python3 -c "import shutil;shutil.rmtree(1)"', 'node -e "fs.rmSync(1)"', 'ruby -e "FileUtils.rm_rf(1)"', 'osascript -e "do shell script \\"x\\""', 'timeout 5 sh < script']) {
    assert.equal(isDestructive(c), true, c)
  }
  for (const c of ['node -e "console.log(1)"', 'python3 -c "print(1)"', 'rsync -a a b', 'diskutil list', 'git gc', 'sh -c "echo hi"', 'sh script.sh']) assert.equal(isDestructive(c), false, c)
})
