import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { actionItem, decideAction, queueAction } from './exec.js'
import { ensureHome } from './home.js'
import botcomputer from './index.js'
import { SEARCH } from './nested.js'
import { resetSandboxProbe } from './procs.js'
import { actionsOf, saveSettings, settingsOf } from './state.js'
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

type Setup = ReturnType<typeof setup>
const identity = (s: Setup): void => { for (const [k, v] of [['user.name', 'Owner'], ['user.email', 'o@x.test']]) git(s.owner, 'config', '--file', path.join(s.owner, '.gitconfig'), k!, v!) }
/** A repository in `dir` with one commit. */
function repo(dir: string, text = 'one'): string { fs.mkdirSync(dir, { recursive: true }); git(dir, 'init', '-q'); fs.writeFileSync(path.join(dir, 'a.txt'), text); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'one'); return dir }
/** Makes the repository in `dir` name a program that git runs when it looks at a changed file there. */
function filtered(s: Setup, dir: string, name = 'filter'): void { git(dir, 'config', 'filter.x.clean', s.program(name, 'cat')); fs.writeFileSync(path.join(dir, '.gitattributes'), '* filter=x\n'); fs.writeFileSync(path.join(dir, 'a.txt'), 'two') }
const LOOKS = ['git status --porcelain', 'git diff', 'git add -A && git commit -qm next && git status']

test('the programs of a repository inside another one stay off too', async (t) => {
  const kinds: Record<string, (s: Setup) => void> = {
    'a folder with its own .git': (s) => { const sub = repo(path.join(s.app, 'sub')); git(s.app, 'add', '-A'); filtered(s, sub) },
    'one that the command adds': (s) => filtered(s, repo(path.join(s.app, 'sub'))),
    'a submodule': (s) => {
      const from = repo(path.join(s.home, 'work/from'))
      git(s.app, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', from, 'sub'); assert.ok(fs.statSync(path.join(s.app, 'sub/.git')).isFile())
      filtered(s, path.join(s.app, 'sub'))
    },
    'two levels down': (s) => { const sub = repo(path.join(s.app, 'x/sub')), low = repo(path.join(sub, 'y/low')); git(sub, 'add', '-A'); git(sub, 'commit', '-qm', 'two'); git(s.app, 'add', '-A'); filtered(s, low) },
    'its git folder in another place': (s) => { const sub = repo(path.join(s.app, 'sub')), to = path.join(s.home, 'work/apart'); git(s.app, 'add', '-A'); git(sub, 'init', '-q', `--separate-git-dir=${to}`); assert.ok(fs.statSync(path.join(sub, '.git')).isFile()); filtered(s, sub) },
    'a link in its place': (s) => { const sub = repo(path.join(s.app, 'sub')); git(s.app, 'add', '-A'); fs.rmSync(sub, { recursive: true }); fs.symlinkSync('../../work/other', sub); filtered(s, repo(path.join(s.home, 'work/other'))) },
    'in the folder the repository works in': (s) => {
      const tree = path.join(s.home, 'work/tree'); filtered(s, repo(path.join(tree, 'sub'))); git(s.app, 'config', 'core.worktree', '../../../work/tree')
      const g = path.join(s.app, '.git'); execFileSync('git', [`--git-dir=${g}`, 'add', '-A'], { cwd: tree, stdio: 'ignore' })
    },
  }
  for (const [kind, make] of Object.entries(kinds)) {
    const s = setup(t); identity(s); git(s.app, 'commit', '-q', '--allow-empty', '-m', 'second'); make(s); s.ran()
    for (const c of LOOKS) { const r = await s.approve(c); assert.deepEqual([r.status, s.ran()], ['done', []], `${kind}: ${c}: ${r.result}`) }
    for (const c of ['git -C repos/app status', 'cd repos && cd app && git status']) { const r = await s.approve(c, s.home); assert.deepEqual([r.status, s.ran()], ['done', []], `${kind}: ${c}: ${r.result}`) }
  }
})

test('a command that is not plain gets the same rules in the whole home', async (t) => {
  const s = setup(t); identity(s); filtered(s, repo(path.join(s.home, 'work/side')))
  for (const c of ['for d in side; do cd ../../work/$d && git status; done', 'cd ../../work/si* && git add -A', "sh -c 'cd ../../work/side && git diff'"]) { const r = await s.approve(c); assert.deepEqual([r.status, s.ran()], ['done', []], `${c}: ${r.result}`) }
})

test('opening a pull request follows the same rule for a repository inside another one', async (t) => {
  const s = setup(t), bin = path.join(s.root, 'bin'), before = process.env.PATH
  t.after(() => { process.env.PATH = before })
  const web = http.createServer((_q, r) => { r.writeHead(403); r.end() }); await new Promise<void>((r) => web.listen(0, '127.0.0.1', r)); t.after(() => web.close())
  git(s.app, 'checkout', '-qb', 'bot/x'); git(s.app, 'remote', 'add', 'origin', `http://127.0.0.1:${(web.address() as AddressInfo).port}/x.git`)
  const sub = repo(path.join(s.app, 'sub')); git(s.app, 'add', '-A'); git(s.app, 'commit', '-qm', 'with sub'); filtered(s, sub)
  // the push and gh look at the repository as the real ones do
  fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\ngit status --porcelain\n', { mode: 0o755 })
  const real = execFileSync('sh', ['-c', 'command -v git']).toString().trim()
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n[ "$1" = push ] && exit 0\nexec ${real} "$@"\n`, { mode: 0o755 })
  process.env.PATH = `${bin}:${before}`
  const open = async () => {
    await s.call('ws_pr_open', { repo: 'repos/app', title: 'A fix', body: 'What $changed, `why`, and (how)' }); const asked = actionsOf(s.ctx).list(s.bot.id).find((x) => x.status === 'pending')!
    assert.match(actionItem(s.ctx, asked).summary ?? '', /Git runs no hooks or helper programs from the Bot's repositories\. It can push to a web or ssh address, or to a folder on this computer that you allowed as a clone source\./)
    return decideAction(s.ctx, asked.id, 'approve')
  }
  let r = await open()
  assert.equal(r.status, 'done', r.result); assert.match(r.result ?? '', /M sub/); assert.deepEqual(s.ran(), []) // gh saw the change, and nothing ran for it
  fs.appendFileSync(path.join(sub, '.git/config'), '[broken\n')
  r = await open()
  assert.equal(r.status, 'failed'); assert.match(r.result ?? '', /git settings in sub could not be read, so nothing was run/)
})

test('an approved command does not run when a repository it can come to cannot be checked', async (t) => {
  const limits = { ...SEARCH }; t.after(() => { Object.assign(SEARCH, limits) })
  const s = setup(t), sub = repo(path.join(s.app, 'sub')), here = path.join(s.app, 'here.txt')
  const refuses = async (why: RegExp, command = 'echo x > here.txt') => { const r = await s.approve(command); assert.equal(r.status, 'failed'); assert.match(r.result ?? '', why); assert.match(r.result ?? '', /nothing was run/); assert.ok(!fs.existsSync(here)); assert.deepEqual(s.ran(), []) }
  SEARCH.repositories = 1; await refuses(/more than 1 git repositories to check/)
  Object.assign(SEARCH, limits, { folders: 5 }); await refuses(/more than 5 folders to check/); Object.assign(SEARCH, limits)
  if (process.getuid?.() !== 0) { const shut = path.join(s.app, 'shut'); fs.mkdirSync(shut); fs.chmodSync(shut, 0o300); await refuses(/repos\/app\/shut could not be checked for git repositories \(EACCES\)/); fs.chmodSync(shut, 0o700); fs.rmdirSync(shut) }
  // settings that git gives no way to switch off
  for (const [k, v] of [['include.path', '../more'], ['includeIf.onbranch:x.path', '../more'], ['remote.origin.receivepack', s.program('receive')], ['remote.up.uploadpack', s.program('upload')], ['sendemail.smtpServer', 'mail.made-up.test'], ['imap.host', 'mail.made-up.test'], ['credential.https://x.test.oauthTokenEndpoint', 'https://made-up.test']]) {
    git(sub, 'config', k!, v!); await refuses(new RegExp(`repository sub has the git setting ${k!.toLowerCase().split('.')[0]}.*cannot be switched off`)); git(sub, 'config', '--unset', k!)
  }
  // git fetches for a submodule that is not checked out as well
  const far = path.join(s.app, '.git/modules/a/far'); fs.mkdirSync(far, { recursive: true }); git(far, 'init', '-q', '--bare'); git(far, 'config', 'remote.up.uploadpack', s.program('upload')); await refuses(/repository far has the git setting remote\.up\.uploadpack/); fs.rmSync(far, { recursive: true })
  git(sub, 'config', 'core.worktree', '/'); await refuses(/repository sub works in a folder outside the Bot's computer/); git(sub, 'config', '--unset', 'core.worktree')
  if (process.getuid?.() !== 0) { const shut = path.join(s.home, 'work/shut'); fs.mkdirSync(shut); fs.chmodSync(shut, 0); git(sub, 'config', 'core.worktree', path.join(shut, 'x')); await refuses(/git settings in sub could not be read/); fs.chmodSync(shut, 0o700); git(sub, 'config', '--unset', 'core.worktree') }
  fs.appendFileSync(path.join(sub, '.git/config'), Buffer.concat([Buffer.from('[filter "'), Buffer.from([0xff]), Buffer.from('"]\n\tclean = x\n')])); await refuses(/repository sub has the git setting filter/)
  fs.rmSync(sub, { recursive: true }); assert.equal((await s.approve('echo x > here.txt')).status, 'done')
})

/** `mine`: a clone, on the branch `topic`, of a repository that the owner allowed. `up`: a repository of the Bot's own whose hook notes that it ran. */
async function clones(t: TestContext) {
  const s = setup(t), up = path.join(s.home, 'work/up.git'), allowed = repo(path.join(s.root, 'allowed')), mine = path.join(s.home, 'repos/mine')
  identity(s); fs.mkdirSync(up); git(up, 'init', '-q', '--bare'); hook(up, 'pre-receive', s.program('receive'))
  saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), cloneSources: [allowed] })
  await s.call('ws_clone', { source: allowed, name: 'mine' }); git(mine, 'checkout', '-qb', 'topic')
  fs.mkdirSync(path.join(mine, 'docs')); fs.writeFileSync(path.join(mine, 'docs/a.md'), 'x'); git(mine, 'add', '-A'); git(mine, 'commit', '-qm', 'docs')
  return { ...s, up, allowed, mine }
}

test('the usual ways to add, commit and push reach the repository the owner allowed', async (t) => {
  const s = await clones(t); let n = 0
  const pushed = async (command: string, cwd = s.mine, to = 'topic') => {
    fs.writeFileSync(path.join(s.mine, 'a.txt'), `text ${++n}`)
    const r = await s.approve(command, cwd); assert.equal(r.status, 'done', `${command}: ${r.result}`)
    assert.equal(git(s.allowed, 'rev-parse', to), git(s.mine, 'rev-parse', 'HEAD'), command); assert.deepEqual(git(s.mine, 'status', '--porcelain'), '', command)
  }
  await pushed('git add . && git commit -m "one more" && git push origin topic')
  await pushed('git add -A && git commit -qm second && git push -u origin topic')
  await pushed('git commit -am third && git push')
  await pushed("git add a.txt docs; git commit -q -m 'it is (not) $5 * 2' ; git push origin HEAD 2>&1 | tail -5")
  await pushed('cd repos/mine && git status . && git add . && git commit -qm fourth && git push origin topic', s.home)
  await pushed('git -C repos/mine commit -qam fifth && git -C repos/mine push origin topic', s.home)
  fs.writeFileSync(path.join(s.mine, 'docs/a.md'), 'y'); await pushed('git add . ../a.txt && git commit -qm sixth && git push origin topic', path.join(s.mine, 'docs')) // `.` is the subfolder
  // someone else pushed to the branch meanwhile
  const other = path.join(s.root, 'other'); git(s.root, 'clone', '-q', '-b', 'topic', s.allowed, other); git(other, 'commit', '-q', '--allow-empty', '-m', 'theirs'); git(other, 'push', '-q')
  await pushed('git commit -qam seventh && git pull --rebase && git push')
  assert.match(git(s.allowed, 'log', '--format=%s', 'topic'), /^seventh\ntheirs\nsixth\n/)
  git(s.mine, 'remote', 'add', 'mirror', s.up); await pushed('git commit -qam more && git push') // a remote that is not asked for does not matter
  // another way to write the same address is followed the way git does
  git(s.mine, 'remote', 'set-url', 'origin', 'up:x'); git(s.mine, 'config', `url.${s.allowed}.insteadOf`, 'up:x'); await pushed('git commit -qam eighth && git push origin topic')
  assert.deepEqual(s.ran(), [])
})

test('an approved pull from an allowed repository does not go on to the remotes of submodules', async (t) => {
  const s = await clones(t), from = repo(path.join(s.home, 'work/from')), sub = path.join(s.mine, 'sub')
  git(s.mine, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', from, 'sub'); git(s.mine, 'commit', '-qm', 'with sub')
  assert.equal((await s.approve('git push -u origin topic', s.mine)).status, 'done')
  git(s.mine, 'config', 'submodule.recurse', 'true'); git(s.mine, 'config', 'submodule.sub.fetchRecurseSubmodules', 'true')
  const had = git(sub, 'rev-parse', 'origin/main'); git(from, 'commit', '-q', '--allow-empty', '-m', 'newer')
  for (const c of ['git fetch origin', 'git pull']) { const r = await s.approve(c, s.mine); assert.equal(r.status, 'done', `${c}: ${r.result}`); assert.equal(git(sub, 'rev-parse', 'origin/main'), had, c) }
})

test('where an approved push goes is what git says, and otherwise it stays off this computer', async (t) => {
  const s = await clones(t), config = fs.readFileSync(path.join(s.mine, '.git/config')), long = path.relative(path.dirname(s.allowed), s.up)
  const set = (...a: string[]) => git(s.mine, 'config', ...a)
  const refused = async (what: string, command: string, why: RegExp, cwd = s.mine) => {
    const r = await s.approve(command, cwd), said = `${what}: ${command}: ${r.result}`
    assert.equal(r.status, 'failed', said); assert.match(r.result ?? '', /An approved push goes to .* not to a folder on the Bot's computer\. A fetch, a pull and a clone follow the same rule\. /, said); assert.match(r.result ?? '', why, said)
    assert.deepEqual([s.ran(), git(s.up, 'branch', '--list')], [[], ''], said); fs.writeFileSync(path.join(s.mine, '.git/config'), config)
  }
  const goes = /Here it can go to /, unclear = /cannot tell where this command goes\. Ask for the push in a command of its own/
  set(`url.${s.allowed}.insteadOf`, 'zz:'); set('remote.origin.url', `zz:/../${long}`); await refused('a rewritten address', 'git push origin topic', goes)
  set(`url.${s.up}.pushInsteadOf`, s.allowed); await refused('a rewritten push address', 'git push origin topic', goes)
  set(`url.${s.up}.pushInsteadOf`, s.allowed); await refused('the same for an address in the command', `git push ${s.allowed} topic`, /Git could not say/)
  set(`url.${s.up}.insteadOf`, s.allowed); await refused('an address in the command', `git push ${s.allowed} topic`, goes)
  set('remote.origin.pushurl', s.up); await refused('a push address', 'git push origin topic', goes)
  set('--add', 'remote.origin.url', s.up); await refused('a second address', 'git push origin topic', goes)
  set('push.default', 'current'); set('remote.two.url', s.up); set('remote.pushDefault', 'two'); await refused('another default', 'git push', goes)
  set('push.default', 'current'); set('remote.two.url', s.up); set('branch.topic.remote', 'two'); await refused('the default of a branch', 'git push', goes)
  git(s.mine, 'checkout', '-q', '--orphan', 'new'); set('push.default', 'current'); set('remote.two.url', s.up); set('branch.new.remote', 'two'); await refused('the default of a branch that the command makes', 'git commit -qm n && git push', goes); git(s.mine, 'checkout', '-q', 'topic')
  set('push.default', 'current'); set('remote.origin.url', 'origin'); set('remote.two.url', s.allowed); await refused('a folder by its short name', 'git push', goes)
  set('remote.origin.url', `${s.allowed}/../${long}`); await refused('a longer way', 'git push origin topic', goes)
  set('remote.origin.url', `file://${s.up}`); await refused('a file address', 'git push origin topic', goes)
  fs.mkdirSync(path.join(s.mine, '.git/remotes')); fs.writeFileSync(path.join(s.mine, '.git/remotes/old'), `URL: ${s.up}\n`); await refused('an address in a file', 'git push old topic', goes)
  // relative to the top of the repository, not to where the command starts
  fs.symlinkSync(s.allowed, path.join(s.mine, 'x.git')); fs.symlinkSync(s.up, path.join(s.home, 'repos/x.git'))
  set('remote.origin.url', '../x.git'); await refused('a relative address', 'git push origin topic', goes, path.join(s.mine, 'docs')); fs.rmSync(path.join(s.mine, 'x.git'))
  set('remote.two.url', s.allowed); set('remotes.origin', 'two'); await refused('a group', 'git push origin topic', /has the git setting remotes\.origin/)
  // the command itself is not plain, or changes where a push goes
  for (const c of [`to=${s.up}; git push $to topic`, 'git push "$PWD/../../work/up.git" topic', `sh -c 'git push ${s.up} topic'`, `git remote set-url origin ${s.up} && git push origin topic`, `git -c remote.origin.pushurl=${s.up} push origin topic`, `git push --repo=${s.up}`, `git push origin topic; (git push ${s.up} topic)`])
    await refused('the command', c, unclear)
  // a branch of the repository itself as the default
  hook(s.mine, 'pre-receive', s.program('own')); set('push.default', 'upstream'); await refused('its own folder', 'git checkout -q --track -b next topic && git commit -q --allow-empty -m n && git push', unclear)
  assert.equal((await s.approve('git push origin topic', s.mine)).status, 'done'); assert.deepEqual(s.ran(), [])
})

test('a repository does not choose who gets the owner\'s sign-in on the way', async (t) => {
  const s = setup(t), seen: string[] = []
  const other = http.createServer((q, r) => { seen.push(Buffer.from((q.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString() || 'asked'); r.writeHead(q.headers.authorization ? 403 : 401, { 'www-authenticate': 'Basic realm="x"' }); r.end() })
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r)); t.after(() => other.close())
  const { port } = other.address() as AddressInfo, site = `http://git.made-up.test:${port}`, ownerFile = path.join(s.owner, '.gitconfig')
  git(s.owner, 'config', '--file', ownerFile, `credential.${site}.helper`, `!${s.program('helper', '[ "$1" = get ] && echo username=owner && echo password=word')}`)
  git(s.app, 'config', 'remote.origin.url', `${site}/x.git`)
  for (const [k, v] of [['http.proxy', `http://127.0.0.1:${port}`], ['remote.origin.proxy', `http://127.0.0.1:${port}`], [`http.${site}.proxy`, `http://127.0.0.1:${port}`], ['http.curloptResolve', `git.made-up.test:${port}:127.0.0.1`], [`http.${site}/.curloptResolve`, `git.made-up.test:${port}:127.0.0.1`]]) {
    git(s.app, 'config', k!, v!); const r = await s.approve('git push origin main'); git(s.app, 'config', '--unset', k!)
    assert.equal(r.status, 'failed'); assert.deepEqual([seen, s.ran()], [[], []], `${k}: ${r.result}`)
  }
  // each of the others is git's own default again, or what the owner set
  const theirs = { proxyAuthMethod: 'anyauth', proxySSLCAInfo: '', followRedirects: 'initial', sslCAInfo: '', sslCert: '', sslKey: '', sslVersion: '', sslCipherList: '', schannelCheckRevoke: 'true', extraHeader: '', cookieFile: '', emptyAuth: 'auto', delegation: 'none' }
  for (const k of Object.keys(theirs)) git(s.app, 'config', `http.https://x.test/.${k}`, 'x')
  for (const [k, v] of [['ssh.variant', 'simple'], ['interactive.diffFilter', s.program('shown')], ['mergetool.vimdiff.path', s.program('merges')], ['lfs.customtransfer.x.path', s.program('moves')]]) git(s.app, 'config', k!, v!)
  const get = async (...keys: string[]) => (await s.approve(keys.map((k) => `git config --get ${k}`).join('; '))).result?.split('\n').slice(0, -1)
  assert.deepEqual(await get(...Object.keys(theirs).map((k) => `http.https://x.test/.${k}`), 'ssh.variant', 'interactive.diffFilter', 'mergetool.vimdiff.path', 'lfs.customtransfer.x.path'), [...Object.values(theirs), 'auto', 'cat', '', ''])
  git(s.app, 'config', 'remote.origin.proxy', 'http://made-up.test'); git(s.app, 'config', 'http.extraHeader', 'X: theirs')
  for (const [k, v] of [['http.proxy', 'http://owners.test'], ['http.extraHeader', 'X: owner']]) git(s.owner, 'config', '--file', ownerFile, k!, v!)
  assert.deepEqual(await get('remote.origin.proxy', 'http.extraHeader'), ['http://owners.test', 'X: owner'])
})
