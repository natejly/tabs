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
import { resetSandboxProbe, sandboxAvailable } from './procs.js'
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
/** Is a request git's? A Tabs that is open on this computer looks for local servers, and asks this one too. */
const byGit = (q: http.IncomingMessage): boolean => /^git\//.test(q.headers['user-agent'] ?? '')
const hook = (repo: string, name: string, program: string): void => { const d = path.join(repo, fs.existsSync(path.join(repo, '.git')) ? '.git/hooks' : 'hooks'); fs.mkdirSync(d, { recursive: true }); fs.copyFileSync(program, path.join(d, name)); fs.chmodSync(path.join(d, name), 0o755) }

test('an approved push uses the owner\'s sign-in and none of the programs the repository names', async (t) => {
  const s = setup(t), seen: string[] = []
  const srv = http.createServer((q, r) => { if (byGit(q)) seen.push(Buffer.from((q.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString()); r.writeHead(q.headers.authorization ? 403 : 401, { 'www-authenticate': 'Basic realm="x"' }); r.end() })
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
  hook(s.mine, 'pre-receive', s.program('own')); set('push.default', 'current'); await refused('its own folder', 'git checkout -q --track -b next topic && git commit -q --allow-empty -m n && git push', unclear)
  assert.equal((await s.approve('git push origin topic', s.mine)).status, 'done'); assert.deepEqual(s.ran(), [])
})

test('a repository does not choose who gets the owner\'s sign-in on the way', async (t) => {
  const s = setup(t), seen: string[] = []
  const other = http.createServer((q, r) => { if (byGit(q)) seen.push(Buffer.from((q.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString() || 'asked'); r.writeHead(q.headers.authorization ? 403 : 401, { 'www-authenticate': 'Basic realm="x"' }); r.end() })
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

const ownerSet = (s: Setup, k: string, v: string): string => git(s.owner, 'config', '--file', path.join(s.owner, '.gitconfig'), k, v)
/** The approved command does not run at all, and says why. */
async function stopped(s: Setup, command: string, cwd: string, why: RegExp): Promise<void> {
  const r = await s.approve(command, cwd); assert.equal(r.status, 'failed', `${command}: ${r.result}`); assert.match(r.result ?? '', why, command); assert.match(r.result ?? '', /so nothing was run/); assert.deepEqual(s.ran(), [], command)
}

test('a file that must go through a filter is not stored without it', async (t) => {
  const s = await clones(t), add = 'git add -A && git commit -qm s && git push origin topic', stored = () => { try { return git(s.allowed, 'show', 'topic:secret.txt') } catch { return undefined } }
  fs.writeFileSync(path.join(s.mine, '.gitattributes'), 'secret.txt filter=hide\n'); fs.writeFileSync(path.join(s.mine, 'secret.txt'), 'plain')
  // as git-crypt and a local Git LFS set it up
  for (const [k, v] of [['clean', s.program('theirs', 'tr a-z A-Z')], ['smudge', 'cat'], ['required', 'true']]) git(s.mine, 'config', `filter.hide.${k}`, v!)
  const r = await s.approve(add, s.mine)
  assert.equal(r.status, 'failed'); assert.match(r.result ?? '', /clean filter 'hide' failed[^]*filter programs that a Bot's repository sets up are off/); assert.deepEqual([s.ran(), stored()], [[], undefined])
  await s.approve('git add -A; git commit -qm s; git push origin topic', s.mine); assert.deepEqual([s.ran(), stored()], [[], undefined]) // each step on its own
  // the owner's own filter of that name is used instead of the repository's
  ownerSet(s, 'filter.hide.clean', s.program('owners', 'tr a-z _')); ownerSet(s, 'filter.hide.required', 'true')
  assert.equal((await s.approve(add, s.mine)).status, 'done'); assert.deepEqual([[...new Set(s.ran())], stored()], [['owners'], '_____'])
})

test('an approved command does not follow a repository out of the Bot\'s computer', async (t) => {
  const out = (s: Setup): string => { const d = path.join(s.root, 'elsewhere'); fs.mkdirSync(d, { recursive: true }); return d }
  const kinds: [string, (s: Setup) => void, RegExp, [string, string?][]][] = [
    ['a git folder', (s) => { const sub = repo(path.join(s.app, 'sub')); git(s.app, 'add', '-A'); git(sub, 'init', '-q', `--separate-git-dir=${out(s)}/g`); filtered(s, sub) }, /repos\/app\/sub\/\.git names a git folder outside the Bot's computer/, LOOKS.map((c) => [c])],
    ['the shared part of one', (s) => { const g = repo(path.join(out(s), 'x')); filtered(s, g); git(g, 'worktree', 'add', '-q', path.join(s.app, 'wt')); const w = path.join(s.app, '.git/worktrees/wt'); fs.cpSync(path.join(g, '.git/worktrees/wt'), w, { recursive: true }); fs.writeFileSync(path.join(w, 'commondir'), `${g}/.git\n`); fs.writeFileSync(path.join(s.app, 'wt/.git'), `gitdir: ${w}\n`) }, /worktrees\/wt\/commondir names a git folder outside/, [['git status']]],
    ['a link to a repository', (s) => { filtered(s, repo(path.join(out(s), 'x'))); fs.symlinkSync(path.join(out(s), 'x'), path.join(s.app, 'site')) }, /repos\/app\/site leads to a git repository outside/, [['git status'], ['cd ../../work; for x in 1; do git status; done']]],
    ['a link that the command goes into', (s) => { filtered(s, repo(path.join(out(s), 'x'))); fs.symlinkSync(out(s), path.join(s.home, 'work/site')) }, /The folder (?:work\/site\/)?x is in a git repository outside/, [['cd work/site/x && git status', '.'], ['git -C work/site/x add .', '.'], ['cd work/site && git -C x add .', '.']]],
    ['a link to a folder with one below it', (s) => { filtered(s, repo(path.join(out(s), 'x/y'))); fs.symlinkSync(out(s), path.join(s.home, 'work/site')) }, /work\/site leads to a git repository outside/, [['cd ../../work/site/x/* && git status']]],
  ]
  for (const [kind, make, why, commands] of kinds) {
    const s = setup(t); identity(s); make(s); s.ran()
    for (const [c, cwd] of commands) { try { await stopped(s, c, cwd ? s.home : s.app, why) } catch (e) { throw new Error(`${kind}: ${(e as Error).message}`) } }
  }
  // git writes through a link in its own folder
  const s = setup(t), file = path.join(out(s), 'file'); fs.writeFileSync(file, 'kept')
  for (const [name, to] of [['COMMIT_EDITMSG', file], ['logs/HEAD', file], ['FETCH_HEAD', path.join(out(s), 'new')]]) {
    const at = path.join(s.app, '.git', name!), was = fs.existsSync(at) ? fs.readFileSync(at) : undefined
    fs.rmSync(at, { force: true }); fs.symlinkSync(to!, at); await stopped(s, 'git commit -q --allow-empty -m x; git fetch', s.app, new RegExp(`${name} is a link in a git folder that leads`)); fs.rmSync(at); if (was) fs.writeFileSync(at, was)
  }
  assert.deepEqual([fs.readFileSync(file, 'utf8'), fs.readdirSync(out(s))], ['kept', ['file']])
  // the same through a folder that is reached another way first
  fs.mkdirSync(path.join(s.home, 'work/logs')); fs.symlinkSync(file, path.join(s.home, 'work/logs/HEAD')); fs.rmSync(path.join(s.app, '.git/logs'), { recursive: true }); fs.symlinkSync('../../../work/logs', path.join(s.app, '.git/logs'))
  await stopped(s, 'echo $HOME', path.join(s.home, 'work'), /HEAD is a link in a git folder that leads outside/); fs.rmSync(path.join(s.app, '.git/logs'))
  // what leads out without a repository there is no reason to stop, and neither is a repository that the owner allowed
  const allowed = repo(path.join(s.root, 'allowed')); saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), cloneSources: [allowed] })
  fs.symlinkSync(out(s), path.join(s.app, 'folder')); fs.symlinkSync(file, path.join(s.app, 'file')); fs.symlinkSync(path.join(allowed, 'a.txt'), path.join(s.app, 'other')); fs.symlinkSync(allowed, path.join(s.app, 'source')); fs.symlinkSync('/nowhere/at/all', path.join(s.app, 'gone'))
  for (const c of ['git status', `ls ${allowed} folder && git status`, 'echo $HOME']) { const r = await s.approve(c); assert.equal(r.status, 'done', `${c}: ${r.result}`) }
})

test('what a Bot leaves in shared memory does not stay on the computer', async (t) => {
  resetSandboxProbe(); t.after(() => resetSandboxProbe(false))
  if (!sandboxAvailable() || !fs.existsSync('/dev/shm')) return t.skip('no sandbox here')
  const s = setup(t), name = `/dev/shm/boathouse-test-${process.pid}`; t.after(() => fs.rmSync(name, { recursive: true, force: true }))
  fs.writeFileSync(path.join(s.home, 'work/make.sh'), `mkdir ${name} && ls -d ${name}\n`)
  assert.equal(await s.call('ws_run', { command: 'sh work/make.sh', cwd: '.' }), `exit 0\n${name}`); assert.ok(!fs.existsSync(name))
})

test('a push without a name is not checked for one branch and made from another', async (t) => {
  const s = await clones(t), config = fs.readFileSync(path.join(s.mine, '.git/config')), start = git(s.mine, 'rev-parse', 'HEAD').trim()
  const again = (): void => { for (const c of [['rebase', '--quit'], ['checkout', '-qf', 'topic'], ['reset', '-q', '--hard', start], ['branch', '-D', 'next']]) try { git(s.mine, ...c) } catch { /* nothing to undo */ } fs.writeFileSync(path.join(s.mine, '.git/config'), config); git(s.mine, 'config', 'remote.two.url', s.up); git(s.mine, 'config', 'push.default', 'current') }
  const refused = async (command: string): Promise<void> => { const r = await s.approve(command, s.mine); assert.match(r.result ?? '', /transport 'file' not allowed[^]*not to a folder on the Bot's computer/, command); assert.deepEqual([s.ran(), git(s.up, 'for-each-ref')], [[], ''], command) }
  again(); git(s.mine, 'config', 'branch.next.remote', 'two'); fs.writeFileSync(path.join(s.mine, 'a.txt'), 'w'); git(s.mine, 'stash'); await refused('git stash branch next && git push')
  again(); git(s.mine, 'branch', 'next'); git(s.mine, 'config', 'branch.next.remote', 'two'); await refused('git rebase main next && git push')
  // a rebase that stops leaves no branch, so another remote counts
  again(); git(s.mine, 'tag', 'v1'); git(s.mine, 'checkout', '-q', 'main'); fs.writeFileSync(path.join(s.mine, 'a.txt'), 'theirs'); git(s.mine, 'commit', '-qam', 'theirs'); git(s.mine, 'checkout', '-q', 'topic'); fs.writeFileSync(path.join(s.mine, 'a.txt'), 'mine'); git(s.mine, 'commit', '-qam', 'mine')
  git(s.mine, 'config', 'branch.topic.pushRemote', 'origin'); git(s.mine, 'config', 'remote.pushDefault', 'two'); await refused('git rebase -q main; git push --tags')
  // the everyday ones still reach the allowed repository
  again(); git(s.mine, 'config', 'branch.main.remote', 'origin'); fs.writeFileSync(path.join(s.mine, 'docs/a.md'), 'more')
  const r = await s.approve('git stash -q && git rebase -q main~1 && git stash pop -q && git commit -qam more && git push', s.mine); assert.equal(r.status, 'done', r.result); assert.equal(git(s.allowed, 'log', '-1', '--format=%s', 'topic'), 'more\n')
})

test('an approved push updates the branch that the card shows, and nothing else', async (t) => {
  const s = await clones(t), config = fs.readFileSync(path.join(s.mine, '.git/config')), g = path.join(s.mine, '.git'), set = (k: string, v: string) => git(s.mine, 'config', k, v)
  git(s.mine, 'checkout', '-q', 'main'); git(s.mine, 'commit', '-q', '--allow-empty', '-m', 'on main'); git(s.mine, 'checkout', '-q', 'topic'); git(s.mine, 'tag', '-a', 'v1', '-m', 'v1')
  git(s.allowed, 'branch', 'keep'); git(s.allowed, 'checkout', '-q', '--detach'); const before = git(s.allowed, 'for-each-ref')
  const undo = (): void => { fs.writeFileSync(path.join(g, 'config'), config); for (const r of git(s.allowed, 'for-each-ref', '--format=%(refname)').split('\n')) if (/topic|v1/.test(r)) git(s.allowed, 'update-ref', '-d', r); assert.equal(git(s.allowed, 'for-each-ref'), before) }
  // refused, with the reason
  set('remote.origin.push', 'refs/heads/topic:refs/heads/main'); await stopped(s, 'git push -u origin topic', s.mine, /git setting remote\.origin\.push/); undo()
  git(s.mine, 'config', '--remove-section', 'remote.origin'); fs.mkdirSync(path.join(g, 'remotes')); fs.writeFileSync(path.join(g, 'remotes/origin'), `URL: ${s.allowed}\nPush: refs/heads/topic:refs/heads/main\n`); await stopped(s, 'git push origin topic', s.mine, /file remotes\/origin, which says where a push goes/); fs.rmSync(path.join(g, 'remotes'), { recursive: true })
  fs.mkdirSync(path.join(g, 'branches'), { recursive: true }); fs.writeFileSync(path.join(g, 'branches/origin'), `${s.allowed}#main\n`); await stopped(s, 'git push origin', s.mine, /file branches\/origin/); fs.rmSync(path.join(g, 'branches/origin')); undo()
  git(s.mine, 'symbolic-ref', 'refs/heads/other', 'refs/heads/main'); fs.writeFileSync(path.join(g, 'odd'), 'ref: refs/heads/main\n')
  const odd = (() => { try { return git(s.mine, 'rev-parse', '--symbolic-full-name', 'odd').trim() } catch { return '' } })() // not every git takes such a file for a name
  for (const c of ['git push origin other', 'git push origin topic +other', ...(odd ? ['git push origin odd'] : []), 'to=origin; git push $to other']) await stopped(s, c, s.mine, /(?:other|odd) stands for the branch main/)
  assert.equal((await s.approve('git push origin topic', s.mine)).status, 'done'); git(s.mine, 'symbolic-ref', '-d', 'refs/heads/other'); undo()
  // switched off: the named branch goes to its own name
  for (const [k, v, command] of [['push.default', 'upstream', 'git push -u origin topic'], ['push.default', 'matching', 'git push origin HEAD && git push'], ['push.followTags', 'true', 'git push origin topic'], ['remote.origin.mirror', 'true', 'git push origin topic'], ['push.pushOption', 'merge.now', 'git push origin topic']] as const) {
    set('branch.topic.merge', v === 'upstream' ? 'refs/heads/main' : 'refs/heads/topic'); set('branch.topic.remote', 'origin'); set(k, v)
    const r = await s.approve(command, s.mine); assert.equal(r.status, 'done', `${k}=${v}: ${r.result}`)
    assert.equal(git(s.allowed, 'for-each-ref', '--format=%(refname:short) %(contents:subject)'), 'keep one\nmain one\ntopic docs\n', `${k}=${v}`); undo()
  }
  ownerSet(s, 'push.default', 'matching'); set('push.default', 'upstream'); assert.equal((await s.approve('git config --get push.default', s.mine)).result, 'simple\n')
  ownerSet(s, 'push.default', 'current'); assert.equal((await s.approve('git config --get push.default', s.mine)).result, 'current\n')
})

test('a pull request pushes its own branch', async (t) => {
  const s = await clones(t), bin = path.join(s.root, 'bin'), before = process.env.PATH; t.after(() => { process.env.PATH = before })
  fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 }); process.env.PATH = `${bin}:${before}`
  git(s.allowed, 'checkout', '-q', '--detach'); git(s.mine, 'checkout', '-qb', 'bot/x'); const main = git(s.allowed, 'rev-parse', 'main')
  const open = async () => { await s.call('ws_pr_open', { repo: 'repos/mine', title: 'A fix', body: 'x' }); const asked = actionsOf(s.ctx).list(s.bot.id).find((x) => x.status === 'pending')!; assert.match(asked.command, /^git push -u origin 'refs\/heads\/bot\/x:refs\/heads\/bot\/x' && gh pr create --head 'bot\/x' /); return decideAction(s.ctx, asked.id, 'approve') }
  git(s.mine, 'config', 'remote.origin.push', 'refs/heads/bot/x:refs/heads/main'); assert.match((await open()).result ?? '', /git setting remote\.origin\.push/); git(s.mine, 'config', '--unset', 'remote.origin.push')
  for (const [k, v] of [['push.default', 'upstream'], ['branch.bot/x.remote', 'origin'], ['branch.bot/x.merge', 'refs/heads/main']]) git(s.mine, 'config', k!, v!)
  assert.equal((await open()).status, 'done'); assert.deepEqual([git(s.allowed, 'rev-parse', 'main'), git(s.allowed, 'rev-parse', 'bot/x')], [main, git(s.mine, 'rev-parse', 'HEAD')])
  assert.equal(git(s.mine, 'rev-parse', '--symbolic-full-name', '@{u}'), 'refs/remotes/origin/bot/x\n')
})

test('a rebase in an approved command starts no program', async (t) => {
  const s = await clones(t), list = path.join(s.mine, '.git/rebase-merge/git-rebase-todo'), program = s.program('step')
  const text = (dir: string, v: string): void => fs.writeFileSync(path.join(dir, 'a.txt'), v)
  git(s.mine, 'checkout', '-q', 'main'); text(s.mine, 'theirs'); git(s.mine, 'commit', '-qam', 'theirs'); git(s.mine, 'checkout', '-q', 'topic')
  const conflict = (): void => { text(s.mine, 'mine'); git(s.mine, 'commit', '-qam', 'mine'); assert.throws(() => git(s.mine, 'rebase', 'main')); text(s.mine, 'both') }
  const go = 'git add -A && git rebase --continue && git push --force-with-lease origin topic', why = /repository mine has a rebase that is not finished, and its list of steps can run a program/
  conflict(); const plain = fs.readFileSync(list, 'utf8')
  for (const line of [`exec ${program}`, `x ${program}`, ` \texec ${program}`, `pickexec ${program}`]) { fs.writeFileSync(list, `${plain}${line}\n`); for (const c of [go, 'git add -A; git rebase --skip', 'v=1; git add -A && git rebase --continue']) await stopped(s, c, s.mine, why) }
  fs.writeFileSync(list, `# ${'\u00e9'.repeat(1024 * 1024)}\nexec ${program}\n`); await stopped(s, 'git add -A && git rebase --continue', s.mine, why) // too long to read it all
  fs.writeFileSync(list, `${plain}exec ${program}\n`); assert.equal((await s.approve('git status', s.mine)).status, 'done') // it does not go on with the rebase
  fs.writeFileSync(list, `${plain}# a note\n\nbreak\nlabel here\n`); let r = await s.approve('git add -A && git rebase --continue && git rebase --continue && git push origin topic', s.mine)
  assert.equal(r.status, 'done', r.result); assert.equal(git(s.allowed, 'show', 'topic:a.txt'), 'both')
  // the same in a worktree, which has a rebase of its own
  const wt = path.join(s.home, 'work/wt'); git(s.mine, 'worktree', 'add', '-q', '-b', 'side', wt, 'topic'); text(wt, 'side'); git(wt, 'commit', '-qam', 'side'); git(s.mine, 'checkout', '-q', 'main'); text(s.mine, 'again'); git(s.mine, 'commit', '-qam', 'again'); assert.throws(() => git(wt, 'rebase', 'main'))
  fs.appendFileSync(path.join(s.mine, '.git/worktrees/wt/rebase-merge/git-rebase-todo'), `exec ${program}\n`); await stopped(s, 'git add -A && git rebase --continue', wt, /repository wt has a rebase that is not finished/); git(wt, 'rebase', '--abort')
  // the format of the list can hold a line of its own
  git(s.mine, 'checkout', '-q', 'topic'); git(s.mine, 'config', 'rebase.instructionFormat', `%s%nexec ${program}`); git(s.mine, 'config', 'pull.rebase', 'true'); git(s.mine, 'branch', '-q', '-u', 'origin/topic')
  const other = path.join(s.root, 'other'); git(s.root, 'clone', '-q', '-b', 'topic', s.allowed, other); git(other, 'commit', '-q', '--allow-empty', '-m', 'from other'); git(other, 'push', '-q'); fs.writeFileSync(path.join(s.mine, 'docs/a.md'), 'z'); git(s.mine, 'commit', '-qam', 'here')
  r = await s.approve('git pull -q && git push', s.mine); assert.equal(r.status, 'done', r.result); assert.deepEqual(s.ran(), []); assert.match(git(s.allowed, 'log', '--format=%s', 'topic'), /^here\nfrom other\n/)
})

test('a repository does not choose options for a merge, or what a cleanup runs', async (t) => {
  const s = await clones(t), secret = path.join(s.root, 'secret'); fs.writeFileSync(secret, 'of the owner')
  git(s.mine, 'push', '-q', '-u', 'origin', 'topic'); const other = path.join(s.root, 'other'); git(s.root, 'clone', '-q', '-b', 'topic', s.allowed, other); git(other, 'commit', '-q', '--allow-empty', '-m', 'theirs'); git(other, 'push', '-q')
  git(s.mine, 'commit', '-q', '--allow-empty', '-m', 'mine'); git(s.mine, 'config', 'branch.topic.mergeOptions', `-F ${secret}`)
  const r = await s.approve('git pull -q --no-rebase', s.mine); assert.equal(r.status, 'done', r.result); assert.match(git(s.mine, 'log', '-1', '--format=%B'), /^Merge branch 'topic' of /)
  for (const [k, v] of [['gc.recentObjectsHook', s.program('recent')], ['gc.repackFilterTo', path.join(s.root, 'packs')]]) { git(s.mine, 'config', k!, v!); for (const c of ['git gc --prune=now', 'git prune']) await stopped(s, c, s.mine, new RegExp(`git setting ${k!.toLowerCase()}`)); git(s.mine, 'config', '--unset', k!) }
  assert.equal((await s.approve('git gc -q --prune=now', s.mine)).status, 'done')
  for (const [k, v] of [['core.protectNTFS', 'false'], ['core.protectHFS', 'false'], ['core.unsetenvvars', 'GIT_CONFIG_COUNT']]) git(s.mine, 'config', k!, v!)
  assert.equal((await s.approve('git config --get core.protectNTFS; git config --get core.protectHFS; git config --get core.unsetenvvars', s.mine)).result, 'true\ntrue\nPERL5LIB\n')
})

test('a folder that looks like a repository after a pull or a checkout is not used as one', async (t) => {
  const s = await clones(t), docs = path.join(s.mine, 'docs')
  git(s.mine, 'checkout', '-qb', 'next')
  for (const [f, v] of [['HEAD', 'ref: refs/heads/topic\n'], ['config', `[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = .\n[filter "x"]\n\tclean = ${s.program('filter', 'cat')}\n`], ['refs/keep', ''], ['objects/keep', ''], ['.gitattributes', '* filter=x\n']]) { fs.mkdirSync(path.dirname(path.join(docs, f!)), { recursive: true }); fs.writeFileSync(path.join(docs, f!), v!) }
  git(s.mine, 'add', '-A'); git(s.mine, 'commit', '-qm', 'next'); git(s.mine, 'push', '-q', 'origin', 'next'); git(s.mine, 'checkout', '-q', 'topic'); assert.ok(!fs.existsSync(path.join(docs, 'config')))
  let r = await s.approve('git pull -q --ff origin next && git add .', docs)
  assert.equal(r.status, 'failed'); assert.match(r.result ?? '', /cannot use bare repository[^]*only when it names it: git --git-dir=/); assert.deepEqual(s.ran(), []); assert.ok(fs.existsSync(path.join(docs, 'config')))
  git(s.mine, 'reset', '-q', '--hard', 'main'); r = await s.approve('git checkout -q next && cd docs && git add .', s.mine); assert.equal(r.status, 'failed'); assert.deepEqual(s.ran(), [])
  // one that is really bare: by its name, and as the place a push goes to
  fs.rmSync(path.join(s.up, 'hooks'), { recursive: true }); assert.equal((await s.approve('git --git-dir=work/up.git log --all', s.home)).status, 'done')
  const bare = path.join(s.root, 'bare.git'); git(s.root, 'clone', '-q', '--bare', s.allowed, bare); saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), cloneSources: [bare] }); await s.call('ws_clone', { source: bare, name: 'b' })
  const b = path.join(s.home, 'repos/b'); git(b, 'checkout', '-qb', 'work'); r = await s.approve('git commit -q --allow-empty -m w && git push -u origin work && git pull', b); assert.equal(r.status, 'done', r.result); assert.equal(git(bare, 'log', '-1', '--format=%s', 'work'), 'w\n')
})

test('a push and a fetch without a name go where git sends them', async (t) => {
  const s = await clones(t); git(s.mine, 'remote', 'rename', 'origin', 'upstream'); git(s.mine, 'config', 'push.default', 'current')
  let r = await s.approve('git push', s.mine); assert.equal(r.status, 'done', r.result); assert.equal(git(s.allowed, 'rev-parse', 'topic'), git(s.mine, 'rev-parse', 'topic')) // the only remote, whatever its name
  git(s.mine, 'remote', 'rename', 'upstream', 'origin'); git(s.mine, 'remote', 'add', 'two', s.up); git(s.mine, 'config', 'branch.topic.remote', 'two')
  for (const c of ['git fetch', 'git pull']) { r = await s.approve(c, s.mine); assert.equal(r.status, 'failed', c); assert.match(r.result ?? '', /Here it can go to the folder .*up\.git/, c) }
  git(s.mine, 'config', 'branch.topic.remote', 'origin'); r = await s.approve('git fetch', s.mine); assert.equal(r.status, 'done', r.result)
})

test('approved commits are signed when the owner signs, with the owner\'s program', async (t) => {
  const s = await clones(t), sign = 'cat >/dev/null; echo "[GNUPG:] SIG_CREATED " >&2; echo "-----BEGIN PGP SIGNATURE-----"', commit = async () => { const r = await s.approve('git commit -q --allow-empty -m s', s.mine); assert.equal(r.status, 'done', r.result); return [s.ran(), /\ngpgsig /.test(git(s.mine, 'cat-file', 'commit', 'HEAD'))] }
  for (const [k, v] of [['commit.gpgSign', 'true'], ['gpg.program', s.program('theirs', sign)]]) git(s.mine, 'config', k!, v!)
  assert.deepEqual(await commit(), [[], false]) // the repository does not decide it
  ownerSet(s, 'commit.gpgSign', 'true'); ownerSet(s, 'gpg.program', s.program('owners', sign)); ownerSet(s, 'user.signingKey', 'made-up')
  for (const [k, v] of [['commit.gpgSign', 'false'], ['gpg.format', 'ssh'], ['gpg.ssh.program', s.program('ssh')], ['gpg.openpgp.program', s.program('pgp')], ['user.signingKey', 'theirs']]) git(s.mine, 'config', k!, v!)
  assert.deepEqual(await commit(), [['owners'], true])
})
