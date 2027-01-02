import assert from 'node:assert/strict'
import cp, { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { exchanging, linkInstead, plantPairs, rightAfter } from '../../testexchange.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { decideAction, queueAction } from './exec.js'
import { botRoot, ensureHome, homeOf, incomingOf, wipeHome } from './home.js'
import botcomputer from './index.js'
import { execQuiet, procsOf, resetSandboxProbe, run, sandboxAvailable, stopAll } from './procs.js'
import { saveSettings, settingsOf } from './state.js'
import { botComputerTools } from './tools.js'

// What the server does for a Bot stays in the Bot's own home folder: its setup, clones and approved commands.
const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@x.test', '-c', 'init.defaultBranch=main', ...a], { cwd, env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' } }).toString()
const repo = (dir: string, files: Record<string, string>): string => {
  fs.mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q')
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), t)
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'first')
  return dir
}
function setup() {
  const m = makeCtx(new FakeClaude([]), undefined, [botcomputer])
  const bot = m.ctx.agents.create({ name: 'Rowan', kind: 'bot' } as never)
  saveSettings(m.ctx, { ...settingsOf(m.ctx, bot.id), autonomy: 'full' })
  const home = ensureHome(m.ctx, bot.id, 'Rowan')
  const elsewhere = path.join(m.root, 'elsewhere')
  fs.mkdirSync(elsewhere)
  const call = async (name: string, input: Record<string, unknown>): Promise<string> => {
    const c = { ctx: m.ctx, t: { agent: m.ctx.agents.get(bot.id)! }, signal: new AbortController().signal, turn: { tainted: false }, source: 'routine' } as unknown as ToolCtx
    return botComputerTools.find((t) => t.name === name)!.run(input, c)
  }
  return { ...m, bot, home, elsewhere, call }
}
/** Each test runs with the sandbox (where there is one) and without. */
const both = (name: string, f: (s: ReturnType<typeof setup>, sandbox: boolean, t: TestContext) => Promise<void>): void => {
  for (const sandbox of [true, false]) test(`${name} (${sandbox ? 'sandbox' : 'no sandbox'})`, async (t) => {
    resetSandboxProbe(sandbox ? undefined : false)
    if (sandbox && !sandboxAvailable()) return t.skip('bubblewrap not usable here')
    const s = setup()
    try { await f(s, sandbox, t) } finally { resetSandboxProbe(false); s.cleanup() }
  })
}

both('a clone from the Bot\'s own folder and from a web address works', async (s) => {
  const src = repo(path.join(s.home, 'work', 'src'), { 'a.txt': 'one' })
  assert.match(await s.call('ws_clone', { source: src, name: 'mine' }), /Cloned into repos\/mine/)
  assert.equal(fs.readFileSync(path.join(s.home, 'repos', 'mine', 'a.txt'), 'utf8'), 'one')
  git(src, 'update-server-info')
  const srv = http.createServer((q, r) => { const f = path.join(src, '.git', decodeURIComponent(new URL(q.url!, 'http://x').pathname)); if (fs.existsSync(f) && fs.statSync(f).isFile()) r.end(fs.readFileSync(f)); else { r.statusCode = 404; r.end() } })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  try {
    assert.match(await s.call('ws_clone', { source: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, name: 'web' }), /Cloned into repos\/web/)
    assert.equal(fs.readFileSync(path.join(s.home, 'repos', 'web', 'a.txt'), 'utf8'), 'one')
  } finally { srv.close() }
})

both('a clone from a repository the owner allowed works, a linked worktree too', async (s) => {
  const main = repo(path.join(s.elsewhere, 'main'), { 'a.txt': 'one' })
  git(main, 'worktree', 'add', '-q', '-b', 'side', path.join(s.elsewhere, 'side'))
  saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), cloneSources: [main, path.join(s.elsewhere, 'side')] })
  for (const n of ['main', 'side']) {
    assert.match(await s.call('ws_clone', { source: path.join(s.elsewhere, n), name: n }), /Cloned/)
    assert.equal(fs.readFileSync(path.join(s.home, 'repos', n, 'a.txt'), 'utf8'), 'one')
    assert.equal(git(path.join(s.home, 'repos', n), 'status', '--porcelain'), '')
  }
  await assert.rejects(s.call('ws_clone', { source: main, name: 'main' }), /already exists/)
  assert.deepEqual(fs.readdirSync(incomingOf(s.ctx, s.bot.id)), [], 'nothing is left where clones are made')
  fs.mkdirSync(path.join(incomingOf(s.ctx, s.bot.id), 'proc-old-00001/repos/half'), { recursive: true }) // a server that stopped halfway
  await s.call('ws_clone', { source: path.join(s.elsewhere, 'side'), name: 'again' })
  assert.deepEqual(fs.readdirSync(incomingOf(s.ctx, s.bot.id)), [])
})

both('git settings kept in the Bot\'s home do nothing outside it', async (s, sandbox) => {
  const mark = path.join(s.elsewhere, 'mark')
  fs.appendFileSync(path.join(s.home, '.gitconfig'), `[filter "x"]\n\tsmudge = "echo ran > '${mark}'; cat"\n`)
  const own = repo(path.join(s.home, 'work', 'src'), { '.gitattributes': 'a.txt filter=x\n', 'a.txt': 'one' })
  const allowed = repo(path.join(s.elsewhere, 'allowed'), { '.gitattributes': 'a.txt filter=x\n', 'a.txt': 'one' })
  saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), cloneSources: [allowed] })
  await s.call('ws_clone', { source: own, name: 'own' })
  await s.call('ws_clone', { source: allowed, name: 'allowed' })
  assert.ok(!fs.existsSync(mark), String(sandbox))
  assert.equal(fs.readFileSync(path.join(s.home, 'repos', 'own', 'a.txt'), 'utf8'), 'one')
})

both('a clone source inside the home has its history there too', async (s, sandbox) => {
  repo(path.join(s.elsewhere, 'other'), { 'note.txt': 'made-up-note-4417' })
  const src = path.join(s.home, 'work', 'pointer')
  fs.mkdirSync(src)
  fs.writeFileSync(path.join(src, '.git'), `gitdir: ${path.join(s.elsewhere, 'other', '.git')}\n`)
  if (!sandbox) return // without a sandbox the Bot's own commands reach the same folders: only the command policy applies
  await assert.rejects(s.call('ws_clone', { source: src, name: 'p' }))
  assert.ok(!fs.existsSync(path.join(s.home, 'repos', 'p', 'note.txt')))
})

both('a clone lands in the Bot\'s home', async (s) => {
  const allowed = repo(path.join(s.elsewhere, 'allowed'), { 'a.txt': 'one' })
  saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), cloneSources: [allowed] })
  const src = repo(path.join(s.home, 'work', 'src'), { 'a.txt': 'one' })
  fs.rmSync(path.join(s.home, 'repos'), { recursive: true })
  fs.mkdirSync(path.join(s.elsewhere, 'target'))
  fs.symlinkSync(path.join(s.elsewhere, 'target'), path.join(s.home, 'repos'))
  for (const source of [src, allowed]) await assert.rejects(s.call('ws_clone', { source, name: 'x' }))
  assert.deepEqual(fs.readdirSync(path.join(s.elsewhere, 'target')), [])
})

both('a clone lands in the Bot\'s home or nowhere when the folder is replaced while git runs', async (s, _sandbox, t) => {
  const allowed = repo(path.join(s.elsewhere, 'allowed'), { 'a.txt': 'one' }), target = path.join(s.elsewhere, 'target'), bin = path.join(s.elsewhere, 'bin')
  saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), cloneSources: [allowed] })
  fs.mkdirSync(target); fs.mkdirSync(bin)
  const own = process.env.PATH, real = execFileSync('sh', ['-c', 'command -v git']).toString().trim()
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nmv '${s.home}/repos' '${s.home}/repos-was' && ln -s '${target}' '${s.home}/repos'\nexec '${real}' "$@"\n`, { mode: 0o755 }) // the exchange, at the moment git starts
  t.after(() => { process.env.PATH = own })
  process.env.PATH = `${bin}:${own}`
  await assert.rejects(s.call('ws_clone', { source: allowed, name: 'x' }), /repos folder was replaced/)
  assert.ok(fs.lstatSync(path.join(s.home, 'repos')).isSymbolicLink())
  assert.deepEqual([fs.readdirSync(target), fs.readdirSync(path.join(s.home, 'repos-was')), fs.readdirSync(incomingOf(s.ctx, s.bot.id))], [[], [], []])
})

both('a clone lands in the folder that was looked up, also when that is replaced right then', async (s, _sandbox, t) => {
  if (process.platform !== 'linux') return t.skip('only Linux can name an open folder')
  const allowed = repo(path.join(s.elsewhere, 'allowed'), { 'a.txt': 'one' }), target = path.join(s.elsewhere, 'target'), repos = path.join(s.home, 'repos')
  saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), cloneSources: [allowed] })
  fs.mkdirSync(target)
  let look = 1
  for (let more = true; more; look++) { // replaced after the first time it is looked up, the second, ...
    const happened = rightAfter(t, 'realpathSync', repos, () => linkInstead(repos, target), look)
    const said = await s.call('ws_clone', { source: allowed, name: 'x' }).catch((e: Error) => e.message)
    more = happened()
    assert.match(said, more ? /repos folder was replaced/ : /Cloned/, `look ${look}`)
    assert.deepEqual([fs.readdirSync(target), fs.readdirSync(incomingOf(s.ctx, s.bot.id))], [[], []], `look ${look}`)
    if (more) { assert.deepEqual(fs.readdirSync(`${repos}-was`), []); fs.unlinkSync(repos); fs.renameSync(`${repos}-was`, repos) }
  }
  assert.ok(look > 3, 'looked up before git runs and after')
  const own = fs.renameSync, m = t.mock.method(fs, 'renameSync', (a: fs.PathLike, b: fs.PathLike) => { if (path.basename(String(b)) === 'y') { m.mock.restore(); linkInstead(repos, target) } return own(a, b) })
  await s.call('ws_clone', { source: allowed, name: 'y' }) // replaced at the very moment it is moved in
  assert.deepEqual([fs.readdirSync(target), fs.readdirSync(`${repos}-was`).sort()], [[], ['x', 'y']])
})

both('a clone from an allowed repository shares no file with it', async (s) => {
  const allowed = repo(path.join(s.elsewhere, 'allowed'), { 'a.txt': 'one' })
  git(allowed, 'gc', '-q'); fs.writeFileSync(path.join(allowed, 'a.txt'), 'two'); git(allowed, 'commit', '-qam', 'second') // packed objects and loose ones
  saveSettings(s.ctx, { ...settingsOf(s.ctx, s.bot.id), cloneSources: [allowed] })
  await s.call('ws_clone', { source: allowed, name: 'app' })
  const app = path.join(s.home, 'repos', 'app'), names = fs.readdirSync(app, { recursive: true }).map((n) => path.join(app, String(n))).filter((f) => fs.lstatSync(f).isFile())
  assert.ok(names.some((f) => f.includes('/objects/')))
  assert.deepEqual(names.filter((f) => fs.lstatSync(f).nlink > 1), [])
  assert.equal(git(app, 'log', '--format=%s'), 'second\nfirst\n')
})

both('setting up a home writes only inside it', async (s) => {
  const made = path.join(s.elsewhere, 'made.txt')
  fs.rmSync(path.join(s.home, '.gitconfig'))
  fs.symlinkSync(made, path.join(s.home, '.gitconfig'))
  ensureHome(s.ctx, s.bot.id, 'Rowan')
  assert.ok(!fs.existsSync(made))
  // a home that is a link is refused, and the folder it names is left as it was
  fs.renameSync(s.home, `${s.home}-old`)
  fs.symlinkSync(s.elsewhere, s.home)
  assert.throws(() => ensureHome(s.ctx, s.bot.id, 'Rowan'), /not where it should be/)
  await assert.rejects(s.call('ws_run', { command: 'touch here.txt' }), /not where it should be/)
  assert.deepEqual(fs.readdirSync(s.elsewhere), [])
})

both('an approved command runs in the folder it was asked for, or not at all', async (s) => {
  const app = path.join(s.home, 'repos', 'app')
  fs.mkdirSync(app)
  const ask = () => queueAction(s.ctx, { agentId: s.bot.id, kind: 'shell', command: 'echo x > here.txt', cwd: fs.realpathSync(app), risk: 'credentials' as never, why: 'w', title: 't', tainted: false })
  assert.equal((await decideAction(s.ctx, ask().id, 'approve')).status, 'done')
  assert.ok(fs.existsSync(path.join(app, 'here.txt')))
  const later = ask()
  fs.rmSync(app, { recursive: true })
  fs.symlinkSync(s.elsewhere, app)
  const done = await decideAction(s.ctx, later.id, 'approve')
  assert.equal(done.status, 'failed')
  assert.match(done.result ?? '', /outside your computer|moved/)
  assert.deepEqual(fs.readdirSync(s.elsewhere), [])
  assert.ok(homeOf(s.ctx, s.bot.id))
})

test('an approved command starts in the folder that was checked, also when that is replaced right then', { skip: process.platform !== 'linux' }, async (t) => {
  const s = setup(), app = path.join(s.home, 'repos', 'app')
  try {
    fs.mkdirSync(app)
    const own = cp.spawn, m = t.mock.method(cp, 'spawn', (...a: Parameters<typeof own>) => { m.mock.restore(); syncBuiltinESMExports(); linkInstead(app, s.elsewhere); return own(...a) })
    syncBuiltinESMExports()
    const q = queueAction(s.ctx, { agentId: s.bot.id, kind: 'shell', command: 'echo x > here.txt', cwd: fs.realpathSync(app), risk: 'credentials' as never, why: 'w', title: 't', tainted: false })
    assert.equal((await decideAction(s.ctx, q.id, 'approve')).status, 'done')
    assert.deepEqual([fs.readdirSync(s.elsewhere), fs.readdirSync(`${app}-was`)], [[], ['here.txt']])
    fs.rmSync(app)
    await assert.rejects(run(s.ctx, { agentId: s.bot.id, command: 'true', cwd: app, ownerEnv: true }), /missing or was replaced/)
  } finally { s.cleanup() }
})

test('a wipe removes the home, and nothing its folders can be made to lead to', { skip: process.platform !== 'linux', timeout: 30_000 }, async (t) => {
  const s = setup(), root = path.dirname(s.home), a = path.join(s.home, 'a')
  try {
    fs.mkdirSync(path.join(s.elsewhere, 'photos')); fs.writeFileSync(path.join(s.elsewhere, 'photos/a.jpg'), 'made up')
    const stop = await exchanging(t, root, plantPairs(root, a, s.elsewhere))
    if (!stop) return t.skip('no python3 with renameat2 here')
    let n = 0
    try {
      for (const end = Date.now() + 2500; Date.now() < end; n++) { if (!fs.existsSync(a)) plantPairs(root, a, s.elsewhere); try { wipeHome(s.ctx, s.bot.id, 'Rowan') } catch { /* still being changed */ } }
    } finally { await stop() }
    assert.ok(n > 10, String(n))
    assert.deepEqual(fs.readdirSync(s.elsewhere, { recursive: true }).sort(), ['photos', 'photos/a.jpg'])
    wipeHome(s.ctx, s.bot.id, 'Rowan'); assert.deepEqual(fs.readdirSync(s.home).sort(), ['.config', '.gitconfig', 'repos', 'tmp', 'work'])
  } finally { s.cleanup() }
})

test('a wipe and deleting the Bot also remove folders that may not be listed or changed', { skip: process.getuid?.() === 0 }, async () => {
  const s = setup(), token = ensureToken(s.root), app = createApp(s.ctx, token)
  const api = async (method: string, p: string, body?: unknown) => (await app.request(p, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).status
  const fill = () => {
    fs.mkdirSync(path.join(s.home, 'work/closed'), { recursive: true }); fs.mkdirSync(path.join(s.home, 'go/pkg/mod/x'), { recursive: true }); fs.writeFileSync(path.join(s.home, 'go/pkg/mod/x/a.go'), 'x')
    fs.chmodSync(path.join(s.home, 'work/closed'), 0); fs.chmodSync(path.join(s.home, 'go/pkg/mod/x'), 0o555) // as `go mod download` leaves them
  }
  try {
    fill()
    assert.equal(await api('POST', `/api/botcomputer/${s.bot.id}/wipe`, { confirm: 'wipe' }), 200)
    assert.deepEqual(fs.readdirSync(s.home).sort(), ['.config', '.gitconfig', 'repos', 'tmp', 'work']); assert.deepEqual(fs.readdirSync(path.join(s.home, 'work')), [])
    fill()
    assert.equal(await api('DELETE', `/api/agents/${s.bot.id}`), 200)
    assert.ok(!fs.existsSync(botRoot(s.ctx, s.bot.id)))
  } finally { s.cleanup() }
})

both('a wipe and deleting the Bot first end every process, one that ignores TERM too', async (s) => {
  const token = ensureToken(s.root), app = createApp(s.ctx, token)
  const api = async (method: string, p: string, body?: unknown) => (await app.request(p, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).status
  const gone = (pid: number): boolean => { try { process.kill(-pid, 0); return false } catch { return true } }
  const start = async () => {
    const { rec } = await run(s.ctx, { agentId: s.bot.id, bg: true, command: 'trap "" TERM; while :; do echo x > work/busy; mkdir -p work/more; echo x > work/more/$(date +%N); done', cwd: s.home })
    for (const end = Date.now() + 10_000; !fs.existsSync(path.join(s.home, 'work/more')) && Date.now() < end;) await new Promise((r) => setTimeout(r, 20))
    return rec.pid
  }
  for (const stopped of [false, true]) { // also one that was told to stop a moment ago
    const pid = await start()
    if (stopped) stopAll(s.ctx, s.bot.id, 'owner stop')
    assert.equal(await api('POST', `/api/botcomputer/${s.bot.id}/wipe`, { confirm: 'wipe' }), 200)
    assert.ok(gone(pid), 'the process is over when the answer comes')
    assert.deepEqual(fs.readdirSync(path.join(s.home, 'work')), [])
  }
  const pid = await start()
  assert.equal(await api('DELETE', `/api/agents/${s.bot.id}`), 200)
  assert.ok(gone(pid)); assert.ok(!fs.existsSync(botRoot(s.ctx, s.bot.id)))
  assert.deepEqual(procsOf(s.ctx).list(s.bot.id), [])
})

test('a quiet command gives all of its output, and is not held up by what it leaves running', async () => {
  const s = setup()
  resetSandboxProbe(false)
  try {
    const quiet = (command: string) => execQuiet(s.ctx, { agentId: s.bot.id, command, cwd: s.home, timeoutMs: 20_000 })
    assert.deepEqual(await quiet('(sleep 0.3; echo late) & echo early'), { output: 'early\nlate\n', exitCode: 0, timedOut: false })
    const start = Date.now(), r = await quiet('sleep 8 & echo $!; exit 3')
    process.kill(Number(r.output), 'SIGKILL')
    assert.deepEqual([r.exitCode, r.timedOut], [3, false]); assert.ok(Date.now() - start < 7000)
  } finally { s.cleanup() }
})
