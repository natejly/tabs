import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import { decideAction, queueAction } from './exec.js'
import { ensureHome, homeOf } from './home.js'
import botcomputer from './index.js'
import { resetSandboxProbe, sandboxAvailable } from './procs.js'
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
const both = (name: string, f: (s: ReturnType<typeof setup>, sandbox: boolean) => Promise<void>): void => {
  for (const sandbox of [true, false]) test(`${name} (${sandbox ? 'sandbox' : 'no sandbox'})`, async (t) => {
    resetSandboxProbe(sandbox ? undefined : false)
    if (sandbox && !sandboxAvailable()) return t.skip('bubblewrap not usable here')
    const s = setup()
    try { await f(s, sandbox) } finally { resetSandboxProbe(false); s.cleanup() }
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
  }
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
