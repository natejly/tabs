import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { NeedsUnattendedModel } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { kvSet } from '../../db.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { engineFor, pickEngine } from '../claude-code/engines.js'
import { newRec, setup } from '../claude-code/fakesdk.js'
import { mem } from '../claude-code/memory.js'
import { env as runnerEnv, resume, startSession, steer, stop } from '../claude-code/runner.js'
import { events, sessions, type Rec } from '../claude-code/store.js'
import { cursorEnv, killGroup, parseLine, TEST_HOME, TEST_SDK } from './cli.js'
import './index.js' // registers the engine
import { cancelLogin, loginState, logout, safeUrl, startLogin } from './login.js'
import { cursorQuery, failure, HINT, tripwire, toolUse } from './query.js'
import { cursorStatus, resetStatus } from './status.js'

const FAKE = path.join(import.meta.dirname, 'fakesdk.mjs')
let home: string
let logFile: string
const lines = (): Record<string, any>[] => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const alive = (p: number): boolean => { try { process.kill(p, 0); return true } catch { return false } }

before(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-home-'))
  logFile = path.join(home, 'fake.log')
  Object.assign(process.env, { [TEST_SDK]: FAKE, [TEST_HOME]: home, FAKE_CURSOR_LOG: logFile })
})
after(() => {
  for (const k of [TEST_SDK, TEST_HOME, 'FAKE_CURSOR_LOG', 'FAKE_CURSOR_AUTH', 'FAKE_CURSOR_LOGIN_MS', 'FAKE_CURSOR_LOGIN_URL']) delete process.env[k]
  fs.rmSync(home, { recursive: true, force: true })
})

// ---- pure: tool mapping, the failure words, the tripwire, the env ----
test('toolUse: Cursor tools become the Claude-named tools the cards know; odd or unknown input never throws', () => {
  const cwd = '/w/repo'
  assert.deepEqual(toolUse(cwd, 'shell', { command: 'ls' }), { name: 'Bash', input: { command: 'ls' } })
  assert.equal(toolUse(cwd, 'shell', { command: 'ls', workingDirectory: '/etc' }).input.command, 'cd /etc && ls')
  assert.deepEqual(toolUse(cwd, 'write', { path: 'a.txt', fileText: 'hi' }), { name: 'Write', input: { file_path: '/w/repo/a.txt', content: 'hi' } })
  assert.equal(toolUse(cwd, 'edit', { path: '../b.txt' }).input.file_path, '/w/b.txt')
  assert.equal(toolUse(cwd, 'delete', { path: 'c.txt' }).input.command, 'rm /w/repo/c.txt')
  assert.equal(toolUse(cwd, 'read', { path: 'd' }).name, 'Read')
  assert.equal(toolUse(cwd, 'weirdTool', 'a string').name, 'cursor_weirdTool')
  for (const bad of [undefined, null, 7, 'x', [], { command: 5 }]) assert.doesNotThrow(() => toolUse(cwd, 'shell', bad))
})

test('failure: an auth error says how to sign in, a rate limit says so, anything else is its own message', () => {
  assert.match(failure({ name: 'AuthenticationError', message: 'bad key' }), /bad key\. .*Sign in with Cursor/)
  assert.match(failure({ message: 'x', code: 'unauthenticated' }), /Sign in with Cursor/)
  assert.match(failure({ name: 'RateLimitError', message: 'slow down' }), /^Cursor usage limit reached: slow down/)
  assert.equal(failure({ message: 'boom' }), 'boom')
  assert.equal(failure(undefined), 'Cursor failed')
})

test('tripwire: a force push, a hard reset and an edit outside the folder trip it; ordinary work does not', () => {
  const cwd = fs.realpathSync(os.tmpdir())
  assert.match(tripwire(cwd, { name: 'Bash', input: { command: 'cd x && git push --force origin main' } }) ?? '', /force push/)
  assert.match(tripwire(cwd, { name: 'Bash', input: { command: 'git reset --hard HEAD~1' } }) ?? '', /hard reset/)
  assert.match(tripwire(cwd, { name: 'Write', input: { file_path: '/etc/hosts' } }) ?? '', /outside the session folder/)
  assert.match(tripwire(cwd, { name: 'Edit', input: { file_path: path.join(cwd, '..', 'x') } }) ?? '', /outside/)
  assert.equal(tripwire(cwd, { name: 'Bash', input: { command: 'git push origin main' } }), undefined)
  assert.equal(tripwire(cwd, { name: 'Write', input: { file_path: path.join(cwd, 'ok.txt') } }), undefined)
  assert.equal(tripwire(cwd, { name: 'Read', input: { file_path: '/etc/hosts' } }), undefined) // reads are not edits
})

test('parseLine: only one JSON object is an event; junk, arrays and scalars are ignored', () => {
  assert.deepEqual(parseLine('{"ev":"ready"}'), { ev: 'ready' })
  for (const l of ['', 'not json', '[1,2]', '42', 'null', '"s"', '{"ev"']) assert.equal(parseLine(l), undefined, l)
})

test('cursorEnv: no key, token or BOATHOUSE_ variable reaches the worker (so none reaches the agent\'s shell); HOME is the test home', () => {
  const e = cursorEnv({ PATH: '/bin', HOME: '/real/home', CURSOR_API_KEY: 'k', OPENAI_API_KEY: 'k', GITHUB_TOKEN: 't', BOATHOUSE_TOKEN: 'b', BOATHOUSE_DATA_ROOT: '/d', LANG: 'C' })
  assert.deepEqual(Object.keys(e).filter((k) => /KEY|TOKEN|BOATHOUSE/.test(k)), [])
  assert.equal(e.PATH, '/bin')
  assert.equal(e.HOME, path.join(home, 'home')) // under the seam, never the real one
  assert.equal(e.NO_OPEN_BROWSER, '1')
})

test('the plugin never touches Cursor credentials: no .cursor path or auth file in its code', () => {
  for (const f of ['cli.ts', 'login.ts', 'query.ts', 'status.ts', 'index.ts', 'worker.mjs']) {
    const code = fs.readFileSync(path.join(import.meta.dirname, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')
    assert.ok(!/['"`/]\.cursor|auth\.json/.test(code), f) // a path into ~/.cursor or its auth file; homedir() alone is only for finding Node
  }
})

// ---- the engine, through the runner, against the fake SDK ----
interface H { ctx: Ctx; proj: string; agentId: string; start(over?: Partial<Rec>): Promise<string>; get(id: string): Rec }
function t(name: string, fn: (x: H) => Promise<void>): void {
  test(name, async () => {
    fs.rmSync(logFile, { force: true })
    fs.rmSync(path.join(home, 'home', 'fake-cursor-auth'), { force: true })
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    const proj = path.join(root, 'proj')
    fs.mkdirSync(proj)
    for (const a of [['init', '-q'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '--allow-empty', '-qm', 'i']]) execFileSync('git', ['-C', proj, ...a])
    setup(ctx, proj, {}, false)
    const origReport = runnerEnv.report, origLevel = mem.level
    runnerEnv.report = () => undefined
    mem.level = () => 50
    const agentId = ctx.agents.ensureMain().id
    const x: H = {
      ctx, proj, agentId,
      start: async (over = {}) => { const r = newRec(agentId, proj, { origin: 'user', engine: 'cursor', ...over }); await startSession(ctx, r); return r.id },
      get: (id) => sessions(ctx).get(id)!,
    }
    try { await fn(x) } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      runnerEnv.report = origReport
      mem.level = origLevel
      cleanup()
    }
  })
}
const idle = (x: H, id: string): Promise<void> => waitFor(() => x.get(id).state === 'idle' || x.get(id).state === 'failed', 30_000)
const notes = (x: H, id: string): string[] => events(x.ctx, id, 0, 300).flatMap((e) => (e.kind === 'note' ? [e.text] : []))

t('start, message, finish: a prompt streams back, tokens are recorded, the agent is created sandboxed with Auto-review and without the repo\'s own settings', async (x) => {
  const id = await x.start({ prompt: 'say hello' })
  await idle(x, id)
  assert.equal(x.get(id).error, undefined)
  assert.equal(x.get(id).engine, 'cursor')
  assert.ok(x.get(id).sdkSessionId?.startsWith('agent-'))
  assert.ok(x.get(id).turns >= 1)
  assert.deepEqual(x.get(id).tokens, { input: 15, output: 10, cacheRead: 5, cacheWrite: 0 })
  assert.ok(events(x.ctx, id, 0, 300).some((e) => /Hello from fake Cursor: say hello/.test(JSON.stringify(e))), 'the reply reached the transcript')
  const create = lines().find((l) => l.create)!.create
  assert.equal(create.local.cwd, x.proj)
  assert.equal(create.local.sandboxOptions.enabled, true)
  assert.equal(create.local.autoReview, true)
  assert.ok(Array.isArray(create.local.settingSources) && !create.local.settingSources.includes('project'))
  assert.deepEqual(create.model, { id: 'default' })
  assert.ok(lines().some((l) => typeof l.send === 'string' && l.send.includes(HINT.slice(0, 40))), 'the first message carries the engine hint')
})

t('a model Cursor lists is used (by id or alias); one it does not list falls to its default with a line saying so', async (x) => {
  const a = await x.start({ prompt: 'say hi', model: 'fm' })
  await idle(x, a)
  assert.equal(lines().find((l) => l.create)!.create.model.id, 'fake-model')
  fs.rmSync(logFile, { force: true })
  const b = await x.start({ prompt: 'say hi', model: 'sonnet' })
  await idle(x, b)
  assert.equal(lines().find((l) => l.create)!.create.model.id, 'default')
  assert.equal(x.get(b).error, undefined)
})

t('a second message starts a new turn on the same agent; stop then resume continues that agent', async (x) => {
  const id = await x.start({ prompt: 'say hello' })
  await idle(x, id)
  const agent = x.get(id).sdkSessionId!
  const turns = x.get(id).turns
  await steer(x.ctx, id, 'say more')
  await waitFor(() => x.get(id).turns > turns && x.get(id).state === 'idle', 30_000)
  await stop(x.ctx, id)
  assert.equal(x.get(id).live, false)
  const before = x.get(id).turns
  await resume(x.ctx, id, 'say hello again')
  await waitFor(() => x.get(id).turns > before && x.get(id).state === 'idle', 30_000)
  assert.equal(x.get(id).sdkSessionId, agent)
  assert.ok(lines().some((l) => l.resume === agent && l.options.local.cwd === x.proj && l.options.local.sandboxOptions.enabled === true), 'resume keeps the sandbox on')
})

t('stop kills the worker and the shell it started (process groups), and nothing is left running', async (x) => {
  const pidFile = path.join(x.proj, 'cmd.pid')
  const id = await x.start({ prompt: `SHELL: echo $$ > ${pidFile}; sleep 300` })
  await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim() !== '', 15_000)
  const cmd = Number(fs.readFileSync(pidFile, 'utf8').trim())
  const worker = x.get(id).pid!
  assert.ok(alive(worker) && alive(cmd))
  await stop(x.ctx, id)
  await waitFor(() => !alive(worker) && !alive(cmd), 8000)
})

t('boot recovery: isProcess recognises the worker (and not an unrelated pid), kill reaps it', async (x) => {
  const id = await x.start({ prompt: 'say hi' })
  await idle(x, id)
  const pid = x.get(id).pid!
  const eng = engineFor({ engine: 'cursor' })!
  assert.equal(eng.isProcess(pid), true)
  const other = spawn('sleep', ['313'], { stdio: 'ignore' })
  try {
    assert.equal(eng.isProcess(other.pid!), false)
    eng.kill!(pid)
    await waitFor(() => !alive(pid), 5000)
  } finally { try { process.kill(other.pid!, 'SIGKILL') } catch { /* gone */ } }
})

// ---- approvals: Cursor's SDK has no callback, so nothing is asked; what Boathouse can still do ----
t('approvals: enforcesAsk is false and no approval card is ever raised: a shell command and a file write simply run (inside the sandbox)', async (x) => {
  assert.equal(engineFor({ engine: 'cursor' })!.enforcesAsk, false)
  const id = await x.start({ prompt: 'SHELL: echo hi > out.txt' })
  await idle(x, id)
  assert.equal(x.get(id).error, undefined)
  assert.equal(x.get(id).waiting, undefined)
  assert.equal(fs.readFileSync(path.join(x.proj, 'out.txt'), 'utf8').trim(), 'hi')
  assert.ok(!notes(x, id).some((n) => /Waiting for approval/.test(n)), notes(x, id).join('\n'))
  const w = await x.start({ prompt: 'PATCH: yes.txt=hello' })
  await idle(x, w)
  assert.equal(fs.readFileSync(path.join(x.proj, 'yes.txt'), 'utf8'), 'hello')
  assert.ok(!notes(x, w).some((n) => /Waiting for approval/.test(n)))
  assert.match(HINT, /cannot make Cursor ask/) // the session says so to the Bot
})

t('tripwire: a force push is stopped as it starts, and the session says why', async (x) => {
  const id = await x.start({ prompt: 'SHELL: git push --force origin main > pushed.txt' })
  await idle(x, id)
  assert.match(x.get(id).error ?? '', /Stopped: Cursor started a force push or hard reset/)
  assert.ok(!lines().some((l) => l.ran), 'the command never ran')
  assert.equal(fs.existsSync(path.join(x.proj, 'pushed.txt')), false)
})

t('tripwire: a file written outside the session folder is stopped before it lands', async (x) => {
  const outside = path.join(fs.realpathSync(os.tmpdir()), `cursor-outside-${process.pid}.txt`)
  try {
    const id = await x.start({ prompt: `WRITEOUT: ${outside}=nope` })
    await idle(x, id)
    assert.match(x.get(id).error ?? '', /outside the session folder/)
    assert.equal(fs.existsSync(outside), false)
  } finally { fs.rmSync(outside, { force: true }) }
})

// ---- failure paths ----
t('malformed events: junk lines and odd stream messages are skipped, the turn still finishes', async (x) => {
  const id = await x.start({ prompt: 'MALFORMED: go' })
  await idle(x, id)
  assert.equal(x.get(id).state, 'idle')
  assert.equal(x.get(id).error, undefined)
  assert.ok(events(x.ctx, id, 0, 300).some((e) => /survived the junk/.test(JSON.stringify(e))))
})

t('a failed run ends with its message and the sign-in step', async (x) => {
  const id = await x.start({ prompt: 'FAIL now' })
  await idle(x, id)
  assert.match(x.get(id).error ?? '', /refused the sign-in.*Sign in with Cursor/)
})

t('not signed in: the session fails with the plain sign-in step and nothing runs', async (x) => {
  process.env.FAKE_CURSOR_AUTH = 'none'
  try {
    const id = await x.start({ prompt: 'SHELL: echo x > x.txt' })
    await idle(x, id)
    assert.equal(x.get(id).state, 'failed')
    assert.match(x.get(id).error ?? '', /isn't signed in.*Sign in with Cursor/)
    assert.ok(!lines().some((l) => l.create || l.ran))
  } finally { delete process.env.FAKE_CURSOR_AUTH }
})

t('background work is refused before anything starts, with the needs_unattended_model pattern', async (x) => {
  const id = await x.start({ prompt: 'say hi', source: 'routine' })
  await idle(x, id)
  assert.equal(x.get(id).state, 'failed')
  assert.match(x.get(id).error ?? '', /only runs chats you are in/)
  assert.ok(!lines().some((l) => l.create), 'no worker work was done')
  const rec = newRec(x.agentId, x.proj, { origin: 'agent', engine: 'cursor', source: 'heartbeat' })
  const q = cursorQuery(x.ctx, rec, { prompt: (async function* () { /* none */ })(), options: { cwd: x.proj } as never })
  await assert.rejects(q.next(), (e: unknown) => e instanceof NeedsUnattendedModel && e.code === 'needs_unattended_model')
})

t('resuming an agent Cursor no longer has is a plain message', async (x) => {
  const id = await x.start({ prompt: 'say hi' })
  await idle(x, id)
  await stop(x.ctx, id)
  fs.rmSync(path.join(home, 'home', 'fake-agents.json'), { force: true }) // Cursor lost it
  await resume(x.ctx, id, 'again')
  await idle(x, id)
  assert.match(x.get(id).error ?? '', /no longer exists in Cursor/)
})

// ---- install, sign-in and status ----
test('not installed: admit and status say so in plain words, and pickEngine never falls back', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const eng = engineFor({ engine: 'cursor' })!
    assert.doesNotThrow(() => eng.admit(ctx))
    process.env[TEST_SDK] = '/nonexistent/fakesdk.mjs'
    try {
      assert.throws(() => eng.admit(ctx), /Cursor is not installed/)
      resetStatus()
      const st = await cursorStatus(ctx, true)
      assert.equal(st.state, 'not_installed')
      assert.match(st.hint ?? '', /Cursor is not installed/)
      const id = ctx.agents.ensureMain().id
      ctx.agents.update(id, { codingEngine: 'cursor' })
      assert.throws(() => pickEngine(ctx, id), /Cursor is not installed/)
      ctx.agents.update(id, { codingEngine: '' })
    } finally { process.env[TEST_SDK] = FAKE; resetStatus() }
    kvSet(ctx.db, 'settings', JSON.stringify({ ...ctx.settings.get(), disabledPlugins: ['cursor-engine'] }))
    assert.throws(() => eng.admit(ctx), /Cursor is off/)
  } finally { cleanup() }
})

test('status: signed in shows the account and models and says Cursor decides what to ask; signed out says so; the SDK key is never in it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    resetStatus()
    const ok = await cursorStatus(ctx, true)
    assert.equal(ok.state, 'ready')
    assert.equal(ok.version, '0.0.0-fake')
    assert.equal(ok.email, 'fake@example.test')
    assert.equal(ok.enforcesAsk, false)
    assert.deepEqual(ok.models.map((m) => m.id), ['fake-model', 'composer-2'])
    assert.ok(!/fake-not-a-key/.test(JSON.stringify(ok)))
    process.env.FAKE_CURSOR_AUTH = 'none'
    try {
      const out = await cursorStatus(ctx, true)
      assert.equal(out.state, 'signed_out')
      assert.match(out.hint ?? '', /isn't signed in/)
      assert.deepEqual(out.models, [])
    } finally { delete process.env.FAKE_CURSOR_AUTH; resetStatus() }
  } finally { cleanup() }
})

test('safeUrl: only an https cursor.com link is ever shown', () => {
  assert.ok(safeUrl('https://cursor.com/loginDeepControl?uuid=1'))
  assert.ok(safeUrl('https://www.cursor.com/x'))
  for (const u of ['http://cursor.com/x', 'https://evilcursor.com/x', 'https://cursor.com.evil.test/x', 'javascript:alert(1)', 'nope', undefined]) assert.equal(safeUrl(u), undefined, String(u))
})

test('in-app sign-in: the SDK\'s own login, completes on its own, shows only a cursor.com link; sign out forgets it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    fs.mkdirSync(path.join(home, 'home'), { recursive: true })
    fs.writeFileSync(path.join(home, 'home', 'fake-cursor-auth'), 'none')
    resetStatus()
    assert.equal((await cursorStatus(ctx, true)).state, 'signed_out')
    process.env.FAKE_CURSOR_LOGIN_MS = '300'
    const s = startLogin()
    assert.equal(s.phase, 'waiting')
    await waitFor(() => !!loginState().url, 10_000)
    assert.equal(loginState().url, 'https://cursor.com/loginDeepControl?uuid=fake')
    await waitFor(() => loginState().phase === 'done', 10_000)
    assert.equal((await cursorStatus(ctx, true)).state, 'ready')
    assert.equal(cancelLogin().phase, 'done') // nothing waiting: left as it was
    assert.equal((await logout()).phase, 'idle')
    assert.equal((await cursorStatus(ctx, true)).state, 'signed_out')
    // a link that is not cursor.com ends the attempt instead of being shown
    process.env.FAKE_CURSOR_LOGIN_URL = 'https://evil.test/login'
    startLogin()
    await waitFor(() => loginState().phase === 'failed', 10_000)
    assert.match(loginState().error ?? '', /did not return a sign-in link/)
    assert.equal(loginState().url, undefined)
  } finally { delete process.env.FAKE_CURSOR_LOGIN_MS; delete process.env.FAKE_CURSOR_LOGIN_URL; fs.rmSync(path.join(home, 'home', 'fake-cursor-auth'), { force: true }); cancelLogin(); resetStatus(); cleanup() }
})

test('killGroup: a command in its own process group dies with the worker', async () => {
  const parent = spawn(process.execPath, ['-e', "const c = require('child_process').spawn('sleep', ['314'], { detached: true, stdio: 'ignore' }); console.log(c.pid); setInterval(() => {}, 1000)"], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
  const child = await new Promise<number>((r) => parent.stdout!.once('data', (b: Buffer) => r(Number(String(b).trim()))))
  try {
    killGroup(parent.pid!)
    await waitFor(() => !alive(parent.pid!) && !alive(child))
  } finally { for (const p of [child, parent.pid!]) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
})
