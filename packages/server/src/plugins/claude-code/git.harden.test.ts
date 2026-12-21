import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { beginTurn, diffTurn, endTurn } from './checkpoint.js'
import { og } from './routes.git.js'
import { diffCommit, diffFiles, diffRange, git, HARDEN, hardenPairs, noExec, resetOwnerConfig, safeEnv } from './git.js'

const sh = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
const tmp = (p: string) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)))

const saved = { global: process.env.GIT_CONFIG_GLOBAL, nosys: process.env.GIT_CONFIG_NOSYSTEM }
let globalCfg = ''
before(() => {
  // The owner's own git config: an ssh command, a credential helper and an askpass that must survive.
  globalCfg = path.join(tmp('bh-hg-'), 'gitconfig')
  fs.writeFileSync(globalCfg, '[core]\n\tsshCommand = ssh -i /owner/key\n\taskPass = /owner/askpass\n[credential]\n\thelper = osxkeychain\n\thelper = store\n')
  process.env.GIT_CONFIG_GLOBAL = globalCfg; process.env.GIT_CONFIG_NOSYSTEM = '1'
  resetOwnerConfig()
})
after(() => {
  for (const [k, v] of [['GIT_CONFIG_GLOBAL', saved.global], ['GIT_CONFIG_NOSYSTEM', saved.nosys]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  resetOwnerConfig()
})

/** What git itself reports for `key` in `cwd` with the server's environment. */
const effective = (cwd: string, key: string): string[] => {
  let all: string[]
  try { all = execFileSync('git', ['config', '--get-all', key], { cwd, encoding: 'utf8', env: safeEnv() }).replace(/\n$/, '').split('\n') } catch { return [] }
  // the env layer is read last and wins; an empty value resets a list (credential.helper), so only what follows the last reset counts
  return key === 'credential.helper' ? all.slice(all.lastIndexOf('') + 1) : all.slice(-1)
}

/** A repo whose own config names a program for every key we guard, each a script that leaves a marker. */
function evilRepo() {
  const dir = tmp('bh-hg-repo-'), marks = tmp('bh-hg-marks-')
  const script = (name: string) => { const f = path.join(marks, `${name}.sh`); fs.writeFileSync(f, `#!/bin/sh\ntouch "${marks}/${name}.ran"\nexit 1\n`, { mode: 0o755 }); return f }
  sh(dir, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); fs.writeFileSync(path.join(dir, '.gitattributes'), 'a.txt diff=evil filter=evil\n')
  sh(dir, 'add', '-A'); sh(dir, 'commit', '-q', '-m', 'init')
  sh(dir, 'remote', 'add', 'origin', path.join(dir, '.git'))
  for (const [k, v] of [['core.fsmonitor', script('fsmonitor')], ['core.sshCommand', script('ssh')], ['core.gitProxy', script('proxy')], ['core.askPass', script('askpass')], ['credential.helper', `!${script('helper')}`],
    ['diff.external', script('extdiff')], ['diff.evil.textconv', script('textconv')], ['core.hooksPath', marks], ['remote.origin.uploadpack', script('uploadpack')], ['protocol.ext.allow', 'always'], ['safe.directory', '*']]) sh(dir, 'config', k, v)
  fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n')
  return { dir, marks, ran: (n: string) => fs.existsSync(path.join(marks, `${n}.ran`)) }
}

test('one list: the env config, the -c arguments and a remote computer all come from HARDEN', () => {
  const keys = (p: [string, string][]) => p.map(([k]) => k)
  for (const k of [...HARDEN.fixed.map(([x]) => x), ...HARDEN.owner.map(([x]) => x), HARDEN.helper]) {
    assert.ok(keys(hardenPairs()).includes(k), k)
    assert.ok(noExec().includes(`${k}=${hardenPairs().filter(([x]) => x === k).at(-1)![1]}`), k)
  }
  for (const k of ['core.fsmonitor', 'core.hooksPath', 'core.sshCommand', 'core.gitProxy', 'core.askPass', 'credential.helper', 'protocol.ext.allow', 'core.pager', 'remote.origin.uploadpack']) assert.ok(keys(hardenPairs()).includes(k), `${k} is in the list`)
  assert.ok(!keys(hardenPairs(true)).includes('core.sshCommand'), 'another computer keeps its own ssh command')
})

test('a repo\'s own config cannot change any guarded key: git reports ours, and the owner\'s own values survive', () => {
  const { dir } = evilRepo()
  assert.deepEqual(effective(dir, 'core.fsmonitor'), ['false'])
  assert.deepEqual(effective(dir, 'core.hooksPath'), ['/dev/null'])
  assert.deepEqual(effective(dir, 'core.pager'), ['cat'])
  assert.deepEqual(effective(dir, 'protocol.ext.allow'), ['never'])
  assert.deepEqual(effective(dir, 'remote.origin.uploadpack'), ['git-upload-pack'])
  assert.deepEqual(effective(dir, 'core.sshCommand'), ['ssh -i /owner/key']) // the owner's, never the repo's
  assert.deepEqual(effective(dir, 'core.askPass'), ['/owner/askpass'])
  assert.deepEqual(effective(dir, 'core.gitProxy').filter(Boolean), [])
  assert.deepEqual(effective(dir, 'credential.helper').filter(Boolean), ['osxkeychain', 'store'])
})

test('with no owner config the guarded keys fall back to plain defaults', () => {
  process.env.GIT_CONFIG_GLOBAL = '/dev/null'; resetOwnerConfig()
  try {
    const { dir } = evilRepo()
    assert.deepEqual(effective(dir, 'core.sshCommand'), ['ssh'])
    assert.deepEqual(effective(dir, 'core.askPass').filter(Boolean), [])
    assert.deepEqual(effective(dir, 'credential.helper').filter(Boolean), [])
  } finally { process.env.GIT_CONFIG_GLOBAL = globalCfg; resetOwnerConfig() }
})

test('git run through the wrapper starts none of the programs a repo names', async () => {
  const { dir, ran } = evilRepo()
  await git(dir, ['status', '--porcelain'])
  await git(dir, ['diff', 'HEAD', '--', 'a.txt']) // the external diff and textconv would run here
  await git(dir, ['diff', '--no-index', '--', '/dev/null', 'a.txt']).catch(() => {})
  await git(dir, ['fetch', 'origin', 'main']).catch(() => {})
  await git(dir, ['remote', 'get-url', 'origin'])
  await git(dir, ['fetch', 'origin']).catch(() => {}) // would start the repo's own upload-pack program
  for (const n of ['fsmonitor', 'extdiff', 'textconv', 'uploadpack']) assert.ok(!ran(n), `${n} ran`)
  // ssh, proxy, askpass and the credential helper only start on a network transfer; the effective-config test above covers them, and ssh once for real:
  try { execFileSync('git', ['ls-remote', 'ssh://127.0.0.1:1/x'], { cwd: dir, env: safeEnv(), timeout: 15_000, stdio: 'ignore' }) } catch { /* refused, as expected */ }
  assert.ok(!ran('ssh') && !ran('proxy') && !ran('askpass') && !ran('helper'))
})

test('safe.directory and GIT_PROXY_COMMAND never come through', () => {
  const dirty = { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*', GIT_CONFIG_KEY_1: 'commit.gpgsign', GIT_CONFIG_VALUE_1: 'false' }
  const e = safeEnv({ ...dirty, GIT_PROXY_COMMAND: '/evil' })
  const pairs = Object.keys(e).filter((k) => k.startsWith('GIT_CONFIG_KEY_')).map((k) => [e[k], e[k.replace('KEY', 'VALUE')]])
  assert.ok(!pairs.some(([k]) => /safe\.directory/i.test(k!)))
  assert.ok(pairs.some(([k, v]) => k === 'commit.gpgsign' && v === 'false')) // the caller's other pairs still pass
  assert.equal(e.GIT_PROXY_COMMAND, undefined)
  assert.equal(e.GIT_EXTERNAL_DIFF, undefined)
})

function secretRepo() {
  const dir = tmp('bh-hg-secret-')
  sh(dir, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); sh(dir, 'add', '-A'); sh(dir, 'commit', '-q', '-m', 'init')
  const base = sh(dir, 'rev-parse', 'HEAD').trim()
  fs.mkdirSync(path.join(dir, 'config')); fs.writeFileSync(path.join(dir, '.env'), 'API_KEY=sk-live-123\n'); fs.writeFileSync(path.join(dir, 'config/credentials.json'), '{"k":"v"}'); fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n')
  sh(dir, 'add', '-A'); sh(dir, 'commit', '-q', '-m', 'work')
  return { dir, base, head: sh(dir, 'rev-parse', 'HEAD').trim() }
}

test('sec-9-05: a diff between commits or checkpoints never lists a secret file, whatever file= asks for', async () => {
  const { dir, base, head } = secretRepo()
  assert.deepEqual((await diffRange(dir, base, head)).map((f) => f.path), ['a.txt'])
  for (const only of ['.env', 'config/credentials.json']) assert.deepEqual(await diffRange(dir, base, head, only), [])
  assert.deepEqual(await diffCommit(dir, head, '.env'), [])
  assert.ok(!JSON.stringify(await diffCommit(dir, head)).includes('sk-live'))
  assert.ok(!JSON.stringify(await diffFiles(dir, base, { scope: 'branch' })).includes('sk-live'))
})

test('sec-9-05: an untracked .env is neither in the snapshot nor in the turn diff', async () => {
  const dir = tmp('bh-hg-ck-')
  sh(dir, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); sh(dir, 'add', '-A'); sh(dir, 'commit', '-q', '-m', 'init')
  await beginTurn(dir, 'sid')
  fs.writeFileSync(path.join(dir, '.env'), 'TOKEN=abc123\n'); fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n')
  await endTurn(dir, 'sid')
  const files = await diffTurn(dir, 'sid', 1)
  assert.deepEqual(files.map((f) => f.path), ['a.txt'])
  // and the secret is not in the repo's object store: no object under refs/boathouse holds it
  const refs = sh(dir, 'for-each-ref', '--format=%(objectname)', 'refs/boathouse').split('\n').filter(Boolean)
  for (const r of refs) { const t = sh(dir, 'cat-file', '-t', r).trim(); if (t === 'commit') assert.ok(!sh(dir, 'ls-tree', '-r', '--name-only', r).split('\n').includes('.env')) }
})

test('og (the Git tab\'s own runner) fetches with the plain upload-pack, not the repo\'s', async () => {
  const { dir, ran } = evilRepo()
  await og(dir, ['fetch', 'origin', 'main']).catch(() => {})
  assert.ok(!ran('uploadpack'), 'uploadpack ran')
})

test('filter drivers a repo names never run for reset, worktree add, diff or og reads', async () => {
  const dir = tmp('bh-hg-flt-'), marks = tmp('bh-hg-fm-')
  const script = (n: string) => { const f = path.join(marks, `${n}.sh`); fs.writeFileSync(f, `#!/bin/sh\ntouch "${marks}/${n}.ran"\ncat\n`, { mode: 0o755 }); return f }
  sh(dir, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, '.gitattributes'), 'a.txt filter=evil\n'); fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n')
  sh(dir, 'add', '-A'); sh(dir, 'commit', '-q', '-m', 'init')
  for (const k of ['smudge', 'clean', 'process']) sh(dir, 'config', `filter.evil.${k}`, script(k))
  fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n')
  const ran = () => ['smudge', 'clean', 'process'].filter((n) => fs.existsSync(path.join(marks, `${n}.ran`)))
  await git(dir, ['diff', 'HEAD', '--', 'a.txt'])
  await og(dir, ['diff', 'HEAD']).catch(() => {})
  await git(dir, ['reset', '-q', '--hard'])
  await git(dir, ['worktree', 'add', '-b', 'wt', path.join(tmp('bh-hg-wt-'), 'w'), 'HEAD'])
  assert.deepEqual(ran(), [])
})

test('filter drivers a repo names never run for og add and commit, even when required', async () => {
  const dir = tmp('bh-hg-add-'), marks = tmp('bh-hg-am-')
  const script = (n: string) => { const f = path.join(marks, `${n}.sh`); fs.writeFileSync(f, `#!/bin/sh\ntouch "${marks}/${n}.ran"\ncat\n`, { mode: 0o755 }); return f }
  sh(dir, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, '.gitattributes'), '* filter=evil\n'); fs.writeFileSync(path.join(dir, 'b.txt'), 'one\n')
  for (const k of ['smudge', 'clean', 'process']) sh(dir, 'config', `filter.evil.${k}`, script(k))
  sh(dir, 'config', 'filter.evil.required', 'true')
  await og(dir, ['add', '--', 'b.txt'])
  await og(dir, ['commit', '--no-verify', '-m', 'x', '--', 'b.txt'], { hooks: false })
  assert.deepEqual(['smudge', 'clean', 'process'].filter((n) => fs.existsSync(path.join(marks, `${n}.ran`))), [])
  assert.equal(sh(dir, 'show', 'HEAD:b.txt'), 'one\n')
})

test('sec-9-08: a filter driver whose name contains "=" is emptied too (config rides in the env, not -c)', async () => {
  const dir = tmp('bh-hg-eq-'), marks = tmp('bh-hg-eqm-')
  const script = (n: string) => { const f = path.join(marks, `${n}.sh`); fs.writeFileSync(f, `#!/bin/sh\ntouch "${marks}/${n}.ran"\ncat\n`, { mode: 0o755 }); return f }
  sh(dir, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, '.gitattributes'), '* filter=a=b\n'); fs.writeFileSync(path.join(dir, 'b.txt'), 'one\n')
  sh(dir, 'config', 'filter.a=b.clean', script('clean')); sh(dir, 'config', 'filter.a=b.required', 'true')
  await og(dir, ['add', '--', 'b.txt'])
  await og(dir, ['commit', '--no-verify', '-m', 'x', '--', 'b.txt'], { hooks: false })
  assert.ok(!fs.existsSync(path.join(marks, 'clean.ran')), 'the clean filter ran')
})

test('sec-9-08: no program a repo config names runs on og add, commit, diff, status or fetch (one marker per key class)', async () => {
  const dir = tmp('bh-hg-cls-'), marks = tmp('bh-hg-clsm-')
  const script = (n: string) => { const f = path.join(marks, `${n}.sh`); fs.writeFileSync(f, `#!/bin/sh\ntouch "${marks}/${n}.ran"\nexit 1\n`, { mode: 0o755 }); return f }
  sh(dir, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); fs.writeFileSync(path.join(dir, '.gitattributes'), 'a.txt diff=d merge=m\n')
  sh(dir, 'add', '-A'); sh(dir, 'commit', '-q', '-m', 'init'); sh(dir, 'remote', 'add', 'origin', path.join(dir, '.git'))
  const named: Record<string, string> = { 'gpg.program': 'gpg', 'gpg.openpgp.program': 'gpg', 'gpg.x509.program': 'gpgsm', 'gpg.ssh.program': 'ssh', 'gpg.ssh.defaultKeyCommand': 'dk', 'core.editor': 'ed', 'sequence.editor': 'sed', 'core.alternateRefsCommand': 'alt',
    'diff.d.command': 'dc', 'diff.d.textconv': 'tc', 'merge.m.driver': 'md', 'difftool.t.cmd': 'dt', 'mergetool.t.cmd': 'mt', 'credential.https://x.example/.helper': '!' + script('credurl'), 'remote.other.uploadpack': 'up', 'remote.other.vcs': 'vcsx', 'pager.diff': 'pg', 'trailer.t.command': 'tr' }
  for (const [k, n] of Object.entries(named)) sh(dir, 'config', k, script(n.replace(/\W/g, '') + k.replace(/\W/g, '')).replace(/^/, k.startsWith('credential') ? '!' : ''))
  sh(dir, 'config', 'commit.gpgsign', 'true'); sh(dir, 'config', 'tag.gpgSign', 'true'); sh(dir, 'config', 'gc.auto', '1'); sh(dir, 'config', 'gpg.format', 'ssh')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n')
  await og(dir, ['add', '--', 'a.txt'])
  await og(dir, ['commit', '--no-verify', '-m', 'x', '--', 'a.txt'], { hooks: false }) // gpgsign=true + gpg.program would run here
  await og(dir, ['diff', 'HEAD']).catch(() => {}); await og(dir, ['status', '--porcelain']).catch(() => {}); await og(dir, ['fetch', 'origin', 'main']).catch(() => {})
  await git(dir, ['fetch', 'origin']).catch(() => {})
  assert.deepEqual(fs.readdirSync(marks).filter((n) => n.endsWith('.ran')), [])
  assert.equal(sh(dir, 'log', '-1', '--format=%G?').trim(), 'N', 'the commit was not signed')
})

test('sec-9-08: a config git cannot list refuses the call instead of running it', async () => {
  const dir = tmp('bh-hg-bad-')
  sh(dir, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(dir, '.git', 'config'), '[core\n\tbroken')
  await assert.rejects(og(dir, ['status', '--porcelain']))
  await assert.rejects(git(dir, ['status', '--porcelain']))
})
