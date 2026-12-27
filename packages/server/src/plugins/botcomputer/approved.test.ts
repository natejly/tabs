import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { decideAction, queueAction } from './exec.js'
import { ensureHome } from './home.js'
import botcomputer from './index.js'
import { resetSandboxProbe } from './procs.js'
import { saveSettings, settingsOf } from './state.js'
import { botComputerTools } from './tools.js'

// An approved command does what its card shows: git uses the owner's sign-in, and nothing that the Bot's repository names as a program runs with it.
resetSandboxProbe(false)
const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@x.test', '-c', 'init.defaultBranch=main', ...a], { cwd, env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString()

function setup(t: TestContext) {
  const m = makeCtx(new FakeClaude([]), undefined, [botcomputer]), ownHome = process.env.HOME
  t.after(() => { process.env.HOME = ownHome; m.cleanup() })
  const bot = m.ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never), home = ensureHome(m.ctx, bot.id, 'Rowan')
  saveSettings(m.ctx, { ...settingsOf(m.ctx, bot.id), autonomy: 'workspace' })
  const owner = path.join(m.root, 'owner'), ran = path.join(m.root, 'ran.txt')
  fs.mkdirSync(owner); process.env.HOME = owner
  /** A program that notes its name, and what it says when git asks it something. */
  const program = (name: string, says = ''): string => { const f = path.join(m.root, name); fs.writeFileSync(f, `#!/bin/sh\necho ${name} >> '${ran}'\n${says}\n`, { mode: 0o755 }); return f }
  const app = path.join(home, 'repos', 'app')
  fs.mkdirSync(app); git(app, 'init', '-q'); git(app, 'commit', '-q', '--allow-empty', '-m', 'first')
  const approve = async (command: string, cwd = app) => decideAction(m.ctx, queueAction(m.ctx, { agentId: bot.id, kind: 'shell', command, cwd, risk: 'credentials' as never, why: 'w', title: 't', tainted: false }).id, 'approve')
  const call = (name: string, input: Record<string, unknown>): Promise<string> => botComputerTools.find((x) => x.name === name)!.run(input, { ctx: m.ctx, t: { agent: m.ctx.agents.get(bot.id)! }, signal: new AbortController().signal, turn: { tainted: false }, source: 'routine' } as unknown as ToolCtx)
  return { ...m, bot, home, app, owner, program, approve, call, ran: () => { const s = fs.existsSync(ran) ? fs.readFileSync(ran, 'utf8').trim().split('\n') : []; fs.rmSync(ran, { force: true }); return s } }
}
const hook = (repo: string, name: string, program: string): void => { const d = path.join(repo, fs.existsSync(path.join(repo, '.git')) ? '.git/hooks' : 'hooks'); fs.mkdirSync(d, { recursive: true }); fs.copyFileSync(program, path.join(d, name)); fs.chmodSync(path.join(d, name), 0o755) }

test('an approved push uses the owner\'s sign-in and none of the programs the repository names', async (t) => {
  const s = setup(t), seen: string[] = []
  const srv = http.createServer((q, r) => { seen.push(Buffer.from((q.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString()); r.writeHead(q.headers.authorization ? 403 : 401, { 'www-authenticate': 'Basic realm="x"' }); r.end() })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close())
  const site = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  const helper = (name: string, user: string) => `!${s.program(name, `[ "$1" = get ] && echo username=${user} && echo password=word`)}`
  // the owner's helper is for one site, as `gh auth setup-git` sets it
  git(s.owner, 'config', '--file', path.join(s.owner, '.gitconfig'), `credential.${site}.helper`, helper('owner-helper', 'owner'))
  git(s.owner, 'config', '--file', path.join(s.owner, '.gitconfig'), 'core.sshCommand', s.program('owner-ssh', 'exit 1'))
  hook(s.app, 'pre-push', s.program('hook'))
  for (const [k, v] of [['remote.origin.url', `${site}/x.git`], ['remote.far.url', 'ssh://127.0.0.1:1/x'], ['remote.odd.url', `ext::${s.program('ext')}`], ['protocol.ext.allow', 'always'], ['credential.helper', helper('repo-helper', 'bot')], [`credential.${site}.helper`, helper('site-helper', 'bot')],
    ['core.sshCommand', s.program('repo-ssh')], ['alias.pub', `!${s.program('alias')}`], ['filter.x.clean', s.program('filter')], ['core.fsmonitor', s.program('monitor')], ['remote.pipe.url', 'git://127.0.0.1:1/x'], ['core.gitProxy', s.program('proxy')]]) git(s.app, 'config', k!, v!)
  fs.writeFileSync(path.join(s.app, '.gitattributes'), '* filter=x\n')
  for (const [command, cwd] of [['git push origin main'], ['cd repos/app && git push origin main', s.home], ['git -C repos/app push origin main', s.home]] as [string, string?][]) {
    seen.length = 0
    assert.equal((await s.approve(command, cwd)).status, 'failed') // this site takes no push from anyone
    assert.deepEqual([[...new Set(s.ran())], seen], [['owner-helper'], ['', 'owner:word']], command)
  }
  await s.approve('git push far main'); assert.deepEqual(s.ran(), ['owner-ssh'])
  for (const c of ['git push odd main', 'git ls-remote pipe', 'git pub', 'git status']) { await s.approve(c); assert.deepEqual(s.ran(), [], c) }
  for (const c of ['cd repos/app && git pub', 'cd repos && cd app && git pub', 'git -C repos/app pub', 'git --git-dir=repos/app/.git pub']) { await s.approve(c, s.home); assert.deepEqual(s.ran(), [], c) }
  for (const k of ['user.name', 'user.email']) git(s.owner, 'config', '--file', path.join(s.owner, '.gitconfig'), k, 'made-up')
  assert.equal((await s.approve('git add . && git commit -qm second && git diff HEAD~1')).status, 'done'); assert.deepEqual(s.ran(), [])
  // an owner without a helper: the repository's is not asked instead
  git(s.owner, 'config', '--file', path.join(s.owner, '.gitconfig'), '--unset-all', `credential.${site}.helper`); git(s.app, 'config', '--unset', `credential.${site}.helper`); seen.length = 0
  await s.approve('git push origin main'); assert.ok(seen.length); assert.deepEqual([s.ran(), seen.filter((x) => x.includes('word'))], [[], []])
})

test('the repository does not choose how the owner\'s sign-in travels, or what else is pushed', async (t) => {
  const s = setup(t)
  for (const [k, v] of [['http.proxy', 'http://127.0.0.1:1'], ['http.https://x.test/.sslVerify', 'false'], ['http.sslVerify', 'false'], ['push.recurseSubmodules', 'on-demand'], ['submodule.x.update', '!true']]) git(s.app, 'config', k!, v!)
  const r = await s.approve('git config --get http.proxy; git config --get-urlmatch http.sslVerify https://x.test/; git config --get push.recurseSubmodules; git config --get submodule.x.update')
  assert.equal(r.result, '\ntrue\nno\ncheckout\n')
})

test('an approved push goes to a repository on this computer only when the owner allowed it', async (t) => {
  const s = setup(t), up = path.join(s.home, 'work', 'up.git'), allowed = path.join(s.root, 'allowed')
  fs.mkdirSync(up); git(up, 'init', '-q', '--bare'); hook(up, 'pre-receive', s.program('receive'))
  git(s.app, 'remote', 'add', 'origin', up)
  for (const c of ['git push origin main', `git push ${up} main`, 'git push file://$PWD/../../work/up.git main', `cd .. && git -C app push ${up.replace(/\.git$/, '')} main`]) {
    const r = await s.approve(c)
    assert.equal(r.status, 'failed', c); assert.match(r.result ?? '', /not to a folder on the Bot's computer/, c); assert.deepEqual(s.ran(), [], c)
  }
  fs.mkdirSync(allowed); git(allowed, 'init', '-q'); git(allowed, 'commit', '-q', '--allow-empty', '-m', 'first')
  saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), cloneSources: [allowed] })
  await s.call('ws_clone', { source: allowed, name: 'mine' })
  const mine = path.join(s.home, 'repos', 'mine')
  fs.mkdirSync(path.join(mine, 'docs')); fs.writeFileSync(path.join(mine, 'docs/a.md'), 'x'); git(mine, 'checkout', '-qb', 'docs'); git(mine, 'add', '-A'); git(mine, 'commit', '-qm', 'second')
  hook(mine, 'pre-push', s.program('hook'))
  assert.equal((await s.approve('git push origin docs', mine)).status, 'done')
  assert.equal(git(allowed, 'log', '--format=%s', 'docs'), 'second\nfirst\n'); assert.deepEqual(s.ran(), [])
  // allowed for one is not allowed for another
  for (const to of [up, up.replace(/\.git$/, '')]) assert.equal((await s.approve(`git push ${to} docs`, mine)).status, 'failed', to)
  git(mine, 'remote', 'add', 'second', up); assert.equal((await s.approve('git push second docs', mine)).status, 'failed'); git(mine, 'remote', 'remove', 'second')
  assert.equal((await s.approve('git push origin docs', mine)).status, 'done')
  for (const [k, v] of [['push.default', 'current'], ['branch.docs.remote', up]]) git(mine, 'config', k!, v!)
  assert.equal((await s.approve('git push', mine)).status, 'failed'); git(mine, 'config', '--unset', 'branch.docs.remote')
  git(mine, 'config', `url.${up}.insteadOf`, 'https://made-up.test/x'); assert.equal((await s.approve('git push https://made-up.test/x docs', mine)).status, 'failed')
  assert.deepEqual(s.ran(), []); assert.equal(git(up, 'branch', '--list'), '')
})

test('a folder that is gone when its settings are read changes nothing for the others', async (t) => {
  const s = setup(t), gone = path.join(s.home, 'work', 'gone'), stat = fs.statSync as (...a: unknown[]) => fs.Stats
  fs.mkdirSync(gone); git(s.app, 'config', 'alias.pub', `!${s.program('alias')}`)
  const m = t.mock.method(fs, 'statSync', (...a: unknown[]) => { const r = stat(...a); if (a[0] === gone) { m.mock.restore(); setImmediate(() => fs.rmdirSync(gone)) } return r }) // gone before it is its turn
  await s.approve('ls ../../work/gone; git pub')
  assert.ok(!fs.existsSync(gone)); assert.deepEqual(s.ran(), [])
})

test('an approved command without a repository runs as before, and one whose settings cannot be read does not run', async (t) => {
  const s = setup(t)
  assert.equal((await s.approve('echo x > here.txt', path.join(s.home, 'work'))).status, 'done'); assert.ok(fs.existsSync(path.join(s.home, 'work/here.txt')))
  fs.appendFileSync(path.join(s.app, '.git/config'), '[broken\n')
  const r = await s.approve('echo x > here.txt')
  assert.equal(r.status, 'failed'); assert.match(r.result ?? '', /git settings in app could not be read/); assert.ok(!fs.existsSync(path.join(s.app, 'here.txt')))
  for (let i = 0; i < 45; i++) fs.mkdirSync(path.join(s.home, `work/d${i}`))
  assert.match((await s.approve(`ls ${Array.from({ length: 45 }, (_, i) => `d${i}`).join(' ')}`, path.join(s.home, 'work'))).result ?? '', /too many folders/)
})
