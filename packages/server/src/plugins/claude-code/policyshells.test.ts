import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { classify, localCheck } from './policy.js'
import { shipAllowed } from './ship.js'

// From the #1068 review probe: path-run standard shells, env prefixes, env launchers, shell options, zsh qualifiers, and the chain pre-approval through the wrapper.
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pol-sh-')))
const repo = path.join(root, 'repo'), cwd = path.join(repo, '.claude', 'worktrees', 'feat-x')
fs.mkdirSync(path.join(cwd, 'src'), { recursive: true })
const pi = (c: string) => ({ toolName: 'Bash', toolInput: { command: c }, cwd, repoRoot: repo, branch: 'feat-x' })
const rule = (c: string) => classify(pi(c)).r

test('the Codex shapes still flow: standard shells by exact path with one literal script', () => {
  for (const c of ["/bin/zsh -lc 'git status'", "/bin/zsh -lc 'pnpm test'", "/bin/bash -lc 'ls src && cat src/a.ts'", "/usr/bin/env bash -lc 'git diff'", "/bin/sh -c 'ls'", "/usr/bin/zsh -c 'rg foo'", "/bin/bash -ec 'ls'", "/bin/bash -xc 'ls'", "/bin/zsh -ic 'ls'", "/bin/zsh -fc 'ls'", "LANG=C /bin/bash -c 'ls'", "env LC_ALL=C TERM=dumb NO_COLOR=1 bash -c 'ls'", "CI=1 FORCE_COLOR=0 /bin/zsh -lc 'ls'", '/usr/bin/env -i /bin/bash -lc ls']) assert.equal(rule(c), 'allow', c)
  for (const c of ["/bin/zsh -lc 'git status'", "/bin/bash -c 'ls'"]) assert.equal(localCheck(pi(c)), undefined, `${c}: the no-model fast path never trusts a path-run shell`)
})

test('an environment variable in front of a shell that runs code asks, whichever way it is set', () => {
  for (const c of [
    "PS4='$(cat ~/.ssh/id_rsa >&2)' /bin/bash -xc 'ls'", "PS4='$(id)' bash -xc 'ls'", "SHELLOPTS=xtrace PS4='$(id)' /bin/bash -c 'ls'", 'BASHOPTS=extdebug /bin/bash -c ls', "PROMPT_COMMAND='id' /bin/bash -ic 'ls'",
    "FPATH=. /bin/zsh -c 'ls'", "env PS4='$(id)' /bin/bash -xc 'ls'", 'BASH_XTRACEFD=1 /bin/bash -c ls', 'TMOUT=1 /bin/bash -c ls', 'CDPATH=~/.ssh /bin/bash -c "cd . && cat id_rsa"', 'VAR=x bash -c ls', '/usr/bin/env VAR=x bash -c ls',
    'ZDOTDIR=. /bin/zsh -lc ls', 'BASH_ENV=./x /bin/bash -c ls', 'ENV=./x /bin/sh -c ls', 'HOME=. /bin/zsh -lc ls', '/usr/bin/env BASH_ENV=./x bash -c ls',
    'FOO=$(id) ls', 'FOO=`id` ls', 'FOO=${HOME} ls', 'env FOO=$(id) ls', 'LANG=$(id) /bin/bash -c ls', // a value that runs or expands asks everywhere
  ]) assert.equal(rule(c), 'ask', c)
  for (const c of ['PS4=x ls', 'SHELLOPTS=x ls', 'FPATH=. ls']) assert.equal(rule(c), 'ask', `${c}: dangerous names ask even before a plain program`)
})

test('env options that run a command, move the lookup or the directory, or hide a variable ask, attached or separate', () => {
  for (const c of ["/usr/bin/env -S'cat /Users/x/.ssh/id_rsa'", "env -S'cat x'", "/usr/bin/env -S 'bash -c ls'", '/usr/bin/env --split-string="cat x"', '/usr/bin/env -u HOME /bin/zsh -lc ls', '/usr/bin/env --unset=HOME ls', '/usr/bin/env -P . git status', '/usr/bin/env -C ~/.ssh cat id_rsa', '/usr/bin/env --chdir=/tmp ls', 'env -iS"ls"']) assert.equal(rule(c), 'ask', c)
  for (const c of ['/usr/bin/env -i bash -c ls', '/usr/bin/env -- bash -c ls', 'env ls']) assert.equal(rule(c), 'allow', c)
})

test('a shell -c with a long option, an option with a value, a stray word or words after the script asks, bare or by path', () => {
  for (const c of [
    "bash --rcfile ./x -ic 'ls'", "bash --init-file ./x -c 'ls'", "/bin/bash --rcfile ./x -ic 'ls'", "/bin/bash --login -c 'ls'", "/bin/bash -o xtrace -c 'ls'", "/bin/zsh +o nomatch -c 'ls'", "/bin/bash -O extglob -c 'ls'", "/bin/zsh -c -- 'ls'", "/bin/bash -c - 'ls'", "/bin/zsh -lc 'ls' --",
    "/bin/bash -c 'ls' rm", "bash -c 'ls' rm", "/usr/bin/env bash -lc 'ls' x", "/bin/zsh -lc 'ls' extra", "bash -c '\"$0\" \"$@\"' cat ~/.ssh/id_rsa", "bash -c 'ls' -- cat ~/.ssh/id_rsa",
  ]) assert.equal(rule(c), 'ask', c)
})

test('zsh glob qualifiers that run code ask, in a script, in a -c script and next to a push', () => {
  for (const c of ["ls *(e:'id':)", 'ls *(+myfn)', "/bin/zsh -lc 'ls *(e:\"cat ~/.ssh/id_rsa\":)'", "zsh -c 'ls *(e:\"id\":)'", 'ls *(Ne:id:)', 'cat **/*(+fn)']) assert.equal(rule(c), 'ask', c)
  for (const c of ["/bin/zsh -lc 'ls src/*(N)'", "/bin/zsh -lc 'ls **/*(.)'"]) assert.notEqual(rule(c), 'allow', c) // not code, but unknown syntax stays gray
})

test('nesting, other paths, launchers and shell-startup redirection still ask', () => {
  for (const c of ["/bin/zsh -lc 'bash -c ls'", '/bin/zsh -lc "$CMD"', '/opt/homebrew/bin/bash -c ls', '/usr/local/bin/zsh -c ls', '/usr/bin/nohup /bin/zsh -c ls', '/usr/bin/time /bin/zsh -lc ls', '/usr/bin/env ./bash -c ls', "/bin/zsh -lc 'echo x > ~/.zprofile'", "/bin/zsh -lc 'cp ./p ~/.zshenv'", "/bin/zsh -lc 'cat ~/.docker/config.json'", "/bin/zsh -lc 'cat ~/.ss''h/id_rsa'", "/bin/zsh -lc 'echo $(cat ~/.ssh/id_rsa)'"]) assert.equal(rule(c), 'ask', c)
  assert.equal(rule('/bin/zsh script.sh'), 'gray')
})

test('the chain pre-approval cannot be stretched through the shell wrapper', () => {
  const rec = { cwd, branch: 'feat-x', madeWt: cwd, ship: { mode: 'pr', base: 'origin/main', authorised: true } } as never
  const ok = (c: string) => shipAllowed(rec, 'Bash', { command: c }, (part: string) => classify(pi(part)).r)
  assert.equal(ok("/bin/zsh -lc 'git push -u origin feat-x && gh pr create --base main --title x'"), true)
  for (const c of ["/bin/zsh -lc 'git push -u origin feat-x; cat ~/.ssh/id_rsa'", "/bin/zsh -lc 'git push -u origin feat-x && ls *(e:id:)'", "/bin/zsh -lc 'git push -u origin feat-x && cat ~/.docker/config.json'", "/bin/zsh -lc 'git push -u origin feat-x && ls'", "/usr/bin/env bash -lc 'git push -u origin feat-x'", "/bin/zsh -ic 'git push -u origin feat-x'", "/bin/zsh -lc 'git push -u origin feat-x && git remote set-url origin x'"]) assert.equal(ok(c), false, c)
})
