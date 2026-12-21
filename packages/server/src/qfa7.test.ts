import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gitSub, isDestructive } from './destructive.js'
import { forceOrReset } from './feel.js'

// QF-A round 7: every string below is data for the classifiers; nothing here runs a command.
const hits = (cs: string[], f: (c: string) => boolean, what: string) => { for (const c of cs) assert.equal(f(c), true, `${what}: ${c}`) }
const misses = (cs: string[], f: (c: string) => boolean, what: string) => { for (const c of cs) assert.equal(f(c), false, `${what}: ${c}`) }

const PROGRAM_KEYS = [
  'core.gitProxy=x', 'remote.x.uploadpack=y', 'remote.x.receivepack=y', 'remote.x.vcs=y', 'submodule.x.update=!cmd', 'trailer.x.cmd=y', 'difftool.x.cmd=y', 'mergetool.x.cmd=y',
  'web.browser=x', 'browser.x.cmd=y', 'man.viewer=x', 'init.templateDir=x', 'core.worktree=x', 'http.sslCertCommand=x', 'include.path=x', 'includeIf.gitdir:/.path=x',
  'core.sshCommand=x', 'alias.p=push', 'a=b', 'commit.gpgsign=true', 'gpg.program=x',
]
const HARMLESS_KEYS = ['user.name=x', 'user.email=a@b', 'color.ui=always', 'core.abbrev=12', 'core.quotepath=false', 'advice.detachedHead=false', 'init.defaultBranch=main', 'commit.gpgsign=false', 'http.version=HTTP/1.1']

test('git -c: only allowlisted keys are harmless (gitSub.runs)', () => {
  for (const k of PROGRAM_KEYS) assert.equal(gitSub(['-c', k, 'status']).runs, true, k)
  for (const k of HARMLESS_KEYS) assert.equal(gitSub(['-c', k, 'status']).runs, false, k)
  assert.equal(gitSub(['--config-env', 'core.gitProxy=E', 'fetch']).runs, true)
  assert.equal(gitSub(['-c', 'user.name=x', '-c', 'core.gitProxy=x', 'fetch']).runs, true)
})

test('floors: git -c with a key that runs a program is a hit', () => {
  hits([
    'git -c core.gitProxy=x ls-remote git://h/r', 'git -c core.gitProxy=x fetch git://h/r', 'git -c remote.x.uploadpack=y fetch x', 'git -c remote.x.receivepack=y push x',
    "git -c submodule.x.update='!rm' submodule update", 'git -c trailer.x.cmd=y interpret-trailers t', 'git -c difftool.x.cmd=y difftool -t x', 'git -c web.browser=x help -w',
    'git -c man.viewer=x help', 'git -c init.templateDir=x init', 'git -c core.worktree=x status', 'git -c http.sslCertCommand=x ls-remote https://h/r', 'git -c remote.x.vcs=y fetch', 'git -c include.path=x status',
  ], isDestructive, 'destructive')
  hits(['git -c core.gitProxy=x fetch git://h/r', 'git -c remote.x.uploadpack=y fetch x'], forceOrReset, 'force')
  misses(HARMLESS_KEYS.map((k) => `git -c ${k} status`), isDestructive, 'destructive')
})

test('floors: versioned and alternative interpreters with inline code', () => {
  hits([
    "ruby3.2 -e 'FileUtils.rm_rf(1)'", "perl5.34 -e 'unlink 1'", "lua5.4 -e 'os.execute(1)'", "php8.2 -r 'unlink(1);'", "pypy3 -c 'import shutil; shutil.rmtree(1)'", "pypy -c 'import os; os.remove(1)'",
    "tsx -e 'fs.rmSync(1)'", "ts-node -e 'fs.rmSync(1)'", "expect -c 'exec rm -rf ~'", 'echo x | pypy3', 'echo x | ruby3.2', 'echo x | tsx',
    "node --require x -e y", "node -r x -e y", "node --import x -e y",
    "npx node -e 'fs.rmSync(1)'",
  ], isDestructive, 'inline')
  misses(["ruby3.2 -e 'puts 1'", "python3 -c 'print(1)'", 'ruby3.2 build.rb'], isDestructive, 'inline')
})

test('floors: awk and sed program text', () => {
  hits([
    `awk 'BEGIN{system("rm -rf ~")}'`, `gawk 'BEGIN{system("rm -rf ~")}'`, `mawk 'BEGIN{system("x")}'`, `awk '{print | "sh"}' f`, `awk 'BEGIN{"ls" | getline x}'`,
    "sed '1e rm -rf ~' f", "sed 's/a/b/e' f", "echo x | sed 'e rm -rf ~'", "sed -e 'e ls' f", "gsed '1e ls' f", "sed -n -e '$e ls' f",
  ], isDestructive, 'awk/sed')
  misses([`awk '{print $1}' f`, `awk -F: '{print $2}' f`, "sed 's/a/b/g' f", "sed -n '1,3p' f", "sed -e 's/a/b/' f", "sed 's/one/two/; s/x/y/' f", `awk -v n=1 '$1 > n' f`], isDestructive, 'awk/sed')
})

