import assert from 'node:assert/strict'
import { test } from 'node:test'
import { envRuns, gitSub, inlineCodeDeletes, isDestructive } from './destructive.js'
import { forceOrReset } from './feel.js'

// QF-A round 9: every string below is data for the classifiers; nothing here runs a command.
const hits = (cs: string[], f: (c: string) => boolean, what: string) => { for (const c of cs) assert.equal(f(c), true, `${what}: ${c}`) }
const misses = (cs: string[], f: (c: string) => boolean, what: string) => { for (const c of cs) assert.equal(f(c), false, `${what}: ${c}`) }

const AWK_WRITES = [
  'awk \'BEGIN{print "x" >> "/Users/other/.zshrc"}\'', 'awk \'{print > "../other-bot/f"}\' f', "awk '{print > $1}' f", 'gawk \'BEGIN{printf "a" > "/x"}\'',
  "awk '{print $1 > \"/tmp/o\"}' f", "mawk '{ print >> $2 }' f",
]
const AWK_PLAIN = ["awk '{print $1}' f", "awk -F: '{print $2, $3}' f", "awk 'NR>1' f", "awk '$1 > 5' f", "awk '{s+=$1} END{print s}' f"]
const ENV_APPEND = ['GIT_PAGER+=x git log', 'env GIT_PAGER+=x git log', 'PAGER+=x git log', 'export GIT_SSH_COMMAND+=x']
const GIT_CFG_WRITES = [
  "git config core.sshCommand 'x'", "git config alias.x '!x'", "git config --global alias.st '!x'", "git config --global core.pager x", "git config --add core.pager x",
  "git config --global core.fsmonitor x", "git config --replace-all core.editor x", "git config set core.pager x", "git config --edit", "git config -e", "git config --global --edit",
  "git -C /tmp config core.hooksPath /tmp/h",
]
const GIT_CFG_PLAIN = ['git config --get user.name', 'git config --list', 'git config -l', 'git config user.name', 'git config --global --get core.pager', 'git config get core.pager', 'git config list',
  "git config user.name 'A'", "git config --global user.email a@b.c", 'git config --get-regexp alias']
const ENV_UNLISTED = [
  'RSYNC_RSH=x rsync a b', 'TAR_OPTIONS=--to-command=x tar xf a', "LUA_INIT='x' lua a", 'MAKEFLAGS=x make', 'MAKE=x make', 'CC=x make', 'GOFLAGS=-toolexec=x go build', 'RUSTC_WRAPPER=x cargo build',
  'CARGO_BUILD_RUSTC_WRAPPER=x cargo build', 'PHPRC=/t php a', 'OPENSSL_CONF=/t openssl x', 'CVS_RSH=x cvs up', 'BASHOPTS=x bash', 'LESS=x git log', 'GREP_OPTIONS=x grep a b',
]
const ENV_PLAIN = ['CI=1 pnpm test', 'NODE_ENV=test pnpm test', 'TZ=UTC date', 'LANG=C sort a', 'LC_ALL=C sort a', 'FORCE_COLOR=1 pnpm test', 'DEBUG=x pnpm test', 'GIT_TERMINAL_PROMPT=0 git fetch', 'PORT=3000 pnpm dev', 'API_TOKEN=abc pnpm test']

test('awk output redirection is a floor hit; plain awk is not', () => {
  hits(AWK_WRITES, isDestructive, 'destructive')
  misses(AWK_PLAIN, isDestructive, 'plain awk')
  assert.equal(inlineCodeDeletes('awk', ['{print > "../f"}', 'f']), true)
  assert.equal(inlineCodeDeletes('awk', ['{print $1}', 'f']), false)
})

test('the env append form (NAME+=value) is read like NAME=value', () => {
  hits(ENV_APPEND, isDestructive, 'destructive')
  hits(ENV_APPEND, forceOrReset, 'force')
  assert.equal(envRuns('GIT_PAGER+=x'), true)
  assert.equal(envRuns('PAGER+=cat'), true)
})

test('git config write forms with a key off the allowlist run a program; read forms do not', () => {
  hits(GIT_CFG_WRITES, isDestructive, 'destructive')
  hits(GIT_CFG_WRITES, forceOrReset, 'force')
  misses(GIT_CFG_PLAIN, isDestructive, 'config read or harmless write')
  assert.equal(gitSub(['config', '--global', 'core.pager', 'x']).runs, true)
  assert.equal(gitSub(['config', '--get', 'core.pager']).runs, false)
})

test('an environment assignment is a hit unless its name is on the harmless list', () => {
  hits(ENV_UNLISTED, isDestructive, 'destructive')
  for (const c of ENV_UNLISTED) assert.equal(envRuns(c.split(' ')[0]), true, c)
  misses(ENV_PLAIN, isDestructive, 'harmless env')
})
