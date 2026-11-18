import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { kvSet } from '../../db.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { engineFor, pickEngine } from '../claude-code/engines.js'
import { newRec, setup } from '../claude-code/fakesdk.js'
import { mem } from '../claude-code/memory.js'
import { env as runnerEnv, resume, startSession, steer, stop } from '../claude-code/runner.js'
import { config, saveConfig, sessions, events, type Rec } from '../claude-code/store.js'
import { killGroup, TEST_BIN, TEST_HOME } from './cli.js'
import './index.js' // registers the engine
import { pickModel } from './models.js'
import { commandCall, mcpCall, patchCalls, toolUse } from './perm.js'
import { APPROVAL_POLICY, SANDBOX } from './query.js'

const FAKE = path.join(import.meta.dirname, 'fakecodex.mjs')
let home: string
let logFile: string
const lines = (): Record<string, any>[] => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const alive = (p: number): boolean => { try { process.kill(p, 0); return true } catch { return false } }

before(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-home-'))
  logFile = path.join(home, 'fake.log')
  Object.assign(process.env, { [TEST_BIN]: FAKE, [TEST_HOME]: home, FAKE_CODEX_LOG: logFile })
})
after(() => {
  for (const k of [TEST_BIN, TEST_HOME, 'FAKE_CODEX_LOG', 'FAKE_CODEX_AUTH']) delete process.env[k]
  fs.rmSync(home, { recursive: true, force: true })
})

// ---- pure: model choice and the approval mapping ----
test('pickModel: a model Codex lists is used; another provider\'s id or a Claude alias falls to Codex\'s default', () => {
  const list = [{ id: 'gpt-5.1-codex', model: 'gpt-5.1-codex' }, { id: 'o9', model: 'o9' }]
  assert.deepEqual(pickModel(list, 'gpt-5.1-codex'), { model: 'gpt-5.1-codex', wanted: 'gpt-5.1-codex', fromBot: true })
  assert.equal(pickModel(list, 'openai:o9').model, 'o9')
  assert.equal(pickModel(list, 'anthropic:claude-sonnet-5-5').model, undefined)
  assert.equal(pickModel(list, 'sonnet').fromBot, false)
  assert.deepEqual(pickModel(list, undefined), { fromBot: false })
})

test('commandCall: a command is a Bash gate call with its exact text; one run elsewhere says so; a network ask is a WebFetch', () => {
  const cwd = '/w/repo'
  assert.deepEqual(commandCall(cwd, { command: 'echo hi', cwd: '/w/repo', reason: 'why' }), { toolName: 'Bash', input: { command: 'echo hi', description: 'why' } })
  assert.equal(commandCall(cwd, { command: 'ls', cwd: '/etc' }).input.command, 'cd /etc && ls')
  assert.equal(commandCall(cwd, {}, { command: 'pwd', cwd: '/w/repo' }).input.command, 'pwd') // the announced item fills in what the request leaves out
  assert.deepEqual(commandCall(cwd, { networkApprovalContext: { host: 'example.test', protocol: 'https' } }), { toolName: 'WebFetch', input: { url: 'https://example.test' } })
})

test('patchCalls: one gate call per file (add = Write, update = Edit, delete = rm), absolute; an unknown patch asks about the root', () => {
  const item = { changes: [{ path: 'a.txt', kind: { type: 'add' }, diff: 'hi' }, { path: '../b.txt', kind: { type: 'update', move_path: null }, diff: '@@' }, { path: 'c.txt', kind: { type: 'delete' }, diff: '' }, { path: 'a.txt', kind: { type: 'add' }, diff: 'hi' }] }
  const calls = patchCalls('/w/repo', {}, item)
  assert.deepEqual(calls.map((c) => [c.toolName, c.input.file_path ?? c.input.command]), [['Write', '/w/repo/a.txt'], ['Edit', '/w/b.txt'], ['Bash', 'rm /w/repo/c.txt']])
  assert.equal(patchCalls('/w/repo', { grantRoot: '/etc' }).at(0)?.input.file_path, '/etc')
  assert.equal(patchCalls('/w/repo', {}).at(0)?.input.file_path, '/') // never "inside the folder" by default
  assert.deepEqual(toolUse('/w/repo', { type: 'fileChange', id: 'p', ...item }).map((t) => t.id), ['p:0', 'p:1', 'p:2'])
})

test('mcpCall: an MCP tool ask is gated as mcp__server__tool, never auto-allowed', () => {
  assert.equal(mcpCall({ serverName: 'github', message: 'create issue', _meta: { tool_title: 'create_issue' } }).toolName, 'mcp__github__create_issue')
  assert.equal(mcpCall({ serverName: 'x', message: 'm' }).toolName, 'mcp__x__tool')
})

test('the thread rules are untrusted + workspace-write, never full access or no approvals', () => {
  assert.equal(APPROVAL_POLICY, 'untrusted')
  assert.equal(SANDBOX, 'workspace-write')
  const src = fs.readFileSync(path.join(import.meta.dirname, 'cli.ts'), 'utf8') + fs.readFileSync(path.join(import.meta.dirname, 'query.ts'), 'utf8')
  assert.ok(!/dangerously|danger-full-access|bypass-approvals/.test(src.replace(/Never `never`, never full access\./, '').replace(/`--dangerously-bypass-approvals-and-sandbox`/, '')), 'no bypass flag in the plugin')
})

// ---- the engine, through the runner, against the fake Codex ----
interface H { ctx: Ctx; proj: string; agentId: string; start(over?: Partial<Rec>): Promise<string>; get(id: string): Rec; approve(id: string, yes: boolean): Promise<void> }
function t(name: string, fn: (x: H) => Promise<void>): void {
  test(name, async () => {
    fs.rmSync(logFile, { force: true })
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
      start: async (over = {}) => { const r = newRec(agentId, proj, { origin: 'user', engine: 'codex', ...over }); await startSession(ctx, r); return r.id },
      get: (id) => sessions(ctx).get(id)!,
      approve: async (id, yes) => {
        await waitFor(() => !!x.get(id).waiting?.approvalId, 20_000).catch((e) => { throw new Error(`${e.message}: ${x.get(id).state} ${x.get(id).error ?? ''}`) })
        ctx.approvals.resolve(x.get(id).waiting!.approvalId!, yes ? 'allow-once' : 'deny')
      },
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

t('a shell command reaches our approval gate; approving it runs it, output streams, the session records the thread', async (x) => {
  const id = await x.start({ prompt: 'SHELL: echo hi > out.txt && echo streamed-line' })
  await x.approve(id, true)
  await idle(x, id)
  assert.equal(x.get(id).error, undefined)
  assert.ok(notes(x, id).some((n) => /Waiting for approval: Bash/.test(n)), notes(x, id).join('\n'))
  assert.equal(fs.readFileSync(path.join(x.proj, 'out.txt'), 'utf8').trim(), 'hi')
  assert.equal(x.get(id).engine, 'codex')
  assert.ok(x.get(id).sdkSessionId?.startsWith('thr-'))
  assert.ok(x.get(id).turns >= 1)
  assert.deepEqual(x.get(id).tokens, { input: 15, output: 10, cacheRead: 5, cacheWrite: 0 })
  const log = lines()
  assert.deepEqual(log.find((l) => l['thread/start'])!['thread/start'], { approvalPolicy: 'untrusted', sandbox: 'workspace-write', cwd: x.proj })
  assert.ok(log.some((l) => l.approval === 'command' && l.decision === 'accept' && /echo hi/.test(l.command)))
})

t('denying a command blocks it: Codex is told "decline" and nothing runs', async (x) => {
  const id = await x.start({ prompt: 'SHELL: echo no > nope.txt' })
  await x.approve(id, false)
  await idle(x, id)
  assert.equal(fs.existsSync(path.join(x.proj, 'nope.txt')), false)
  assert.equal(x.get(id).state, 'idle')
  assert.equal(x.get(id).error, undefined)
  assert.ok(lines().some((l) => l.approval === 'command' && l.decision === 'decline'))
  assert.ok(!lines().some((l) => l.ran))
})

t('a patch is gated per file: a plain file in the worktree follows the policy, a secrets file asks and deny blocks it', async (x) => {
  const id = await x.start({ prompt: 'PATCH: yes.txt=hello' })
  await idle(x, id)
  assert.equal(fs.readFileSync(path.join(x.proj, 'yes.txt'), 'utf8'), 'hello')
  assert.ok(notes(x, id).some((n) => /^Auto-approved by .+: Write yes\.txt .* inside the worktree/.test(n)), notes(x, id).join('\n'))
  const no = await x.start({ prompt: 'PATCH: .env=TOKEN=1' })
  await x.approve(no, false)
  await idle(x, no)
  assert.equal(fs.existsSync(path.join(x.proj, '.env')), false)
  const yes = await x.start({ prompt: 'PATCH: .env=TOKEN=2' })
  await x.approve(yes, true)
  await idle(x, yes)
  assert.equal(fs.readFileSync(path.join(x.proj, '.env'), 'utf8'), 'TOKEN=2')
})

t('Skip permissions and the Coding permission list act exactly as for Claude Code; a tainted session still asks', async (x) => {
  x.ctx.agents.update(x.agentId, { skipPermissions: true })
  const a = await x.start({ prompt: 'SHELL: echo skip > skip.txt' })
  await idle(x, a)
  assert.equal(fs.readFileSync(path.join(x.proj, 'skip.txt'), 'utf8').trim(), 'skip')
  x.ctx.agents.update(x.agentId, { skipPermissions: false })
  saveConfig(x.ctx, { ...config(x.ctx), permissions: { mode: 'allowed', allowedTools: ['echo'], skipPermissions: false, agentDecides: true } })
  const b = await x.start({ prompt: 'SHELL: echo listed' })
  await idle(x, b)
  assert.ok(lines().some((l) => l.ran === 'echo listed')) // ran without a card
  const c = await x.start({ prompt: 'SHELL: echo tainted', tainted: true, taintSources: ['web'] })
  await x.approve(c, false) // the card exists although the list allows echo
  await idle(x, c)
  assert.ok(!lines().some((l) => l.ran === 'echo tainted'))
})

t('stop kills the app-server and the command it started (process groups), and nothing is left running', async (x) => {
  const pidFile = path.join(x.proj, 'cmd.pid')
  const id = await x.start({ prompt: `SHELL: echo $$ > ${pidFile}; sleep 300` })
  await x.approve(id, true)
  await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim() !== '', 15_000)
  const cmd = Number(fs.readFileSync(pidFile, 'utf8').trim())
  const server = x.get(id).pid!
  assert.ok(alive(server) && alive(cmd))
  await stop(x.ctx, id)
  await waitFor(() => !alive(server) && !alive(cmd), 8000)
})

t('boot recovery: isProcess recognises the app-server (and not an unrelated pid), kill reaps it', async (x) => {
  const id = await x.start({ prompt: 'say hi' })
  await idle(x, id)
  const pid = x.get(id).pid!
  const eng = engineFor({ engine: 'codex' })!
  assert.equal(eng.isProcess(pid), true)
  const other = spawn('sleep', ['311'], { stdio: 'ignore' })
  try {
    assert.equal(eng.isProcess(other.pid!), false)
    eng.kill!(pid)
    await waitFor(() => !alive(pid), 5000)
  } finally { try { process.kill(other.pid!, 'SIGKILL') } catch { /* gone */ } }
})

t('steering starts a new turn; stop then resume continues the same Codex thread', async (x) => {
  const id = await x.start({ prompt: 'say hello' })
  await idle(x, id)
  const thread = x.get(id).sdkSessionId!
  const turns = x.get(id).turns
  await steer(x.ctx, id, 'say more')
  await waitFor(() => x.get(id).turns > turns && x.get(id).state === 'idle', 30_000)
  await stop(x.ctx, id)
  assert.equal(x.get(id).live, false)
  const before = x.get(id).turns
  await resume(x.ctx, id, 'say hello again')
  await waitFor(() => x.get(id).turns > before && x.get(id).state === 'idle', 30_000)
  assert.equal(x.get(id).sdkSessionId, thread)
  assert.ok(lines().some((l) => l['thread/resume']?.cwd === x.proj))
})

t('a failed turn ends with its message and the sign-in hint', async (x) => {
  const id = await x.start({ prompt: 'FAIL now' })
  await idle(x, id)
  assert.match(x.get(id).error ?? '', /refused the sign-in.*codex login/)
})

t('not signed in: the session fails with the plain sign-in step and nothing runs', async (x) => {
  process.env.FAKE_CODEX_AUTH = 'none'
  try {
    const id = await x.start({ prompt: 'SHELL: echo x > x.txt' })
    await idle(x, id)
    assert.equal(x.get(id).state, 'failed')
    assert.match(x.get(id).error ?? '', /isn't signed in.*codex login/)
  } finally { delete process.env.FAKE_CODEX_AUTH }
})

t('a ChatGPT sign-in only runs attended chats (typed refusal); an API key runs unattended work', async (x) => {
  const bad = await x.start({ prompt: 'say hi', source: 'routine' })
  await idle(x, bad)
  assert.equal(x.get(bad).state, 'failed')
  assert.match(x.get(bad).error ?? '', /only runs attended chats/)
  process.env.FAKE_CODEX_AUTH = 'apiKey'
  try {
    const ok = await x.start({ prompt: 'say hi', source: 'routine' })
    await idle(x, ok)
    assert.equal(x.get(ok).state, 'idle')
    assert.equal(x.get(ok).error, undefined)
  } finally { delete process.env.FAKE_CODEX_AUTH }
})

test('admit: the CLI missing and the plugin off are plain errors, and pickEngine never falls back', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const eng = engineFor({ engine: 'codex' })!
    assert.doesNotThrow(() => eng.admit(ctx))
    const saved = process.env[TEST_BIN]
    process.env[TEST_BIN] = '/nonexistent/codex'
    try { assert.throws(() => eng.admit(ctx), /Codex is not installed/) } finally { process.env[TEST_BIN] = saved }
    kvSet(ctx.db, 'settings', JSON.stringify({ ...ctx.settings.get(), disabledPlugins: ['codex-cli'] }))
    assert.throws(() => eng.admit(ctx), /Codex is off/)
    const id = ctx.agents.ensureMain().id
    ctx.agents.update(id, { codingEngine: 'codex' })
    assert.throws(() => pickEngine(ctx, id), /Codex is off/) // the Bot chose Codex: no silent fallback to Claude Code
  } finally { cleanup() }
})

test('killGroup: a command in its own process group dies with the server', async () => {
  const parent = spawn(process.execPath, ['-e', "const c = require('child_process').spawn('sleep', ['312'], { detached: true, stdio: 'ignore' }); console.log(c.pid); setInterval(() => {}, 1000)"], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
  const child = await new Promise<number>((r) => parent.stdout!.once('data', (b: Buffer) => r(Number(String(b).trim()))))
  try {
    killGroup(parent.pid!)
    await waitFor(() => !alive(parent.pid!) && !alive(child))
  } finally { for (const p of [child, parent.pid!]) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
})

test('in-app sign-in: device code, completes on its own, never exposes anything but an openai.com link and a code', async () => {
  const { startLogin, loginState, cancelLogin } = await import('./login.js')
  const { codexStatus, resetStatus } = await import('./status.js')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    fs.mkdirSync(path.join(home, 'codex'), { recursive: true })
    fs.writeFileSync(path.join(home, 'codex', 'fake-auth'), 'none')
    resetStatus()
    assert.equal((await codexStatus(ctx, true)).state, 'signed_out')
    process.env.FAKE_CODEX_LOGIN_MS = '300'
    const s = await startLogin()
    assert.deepEqual([s.phase, s.url, s.code], ['waiting', 'https://auth.openai.com/codex/device', 'FAKE-1234'])
    await waitFor(() => loginState().phase === 'done', 10_000)
    const st = await codexStatus(ctx, true)
    assert.equal(st.state, 'ready')
    assert.equal(st.auth, 'chatgpt')
    assert.equal(st.models[0]?.id, 'fake-codex-1')
    assert.equal(st.version, '0.0.0')
    assert.equal(cancelLogin().phase, 'done') // nothing waiting: left as it was
  } finally { delete process.env.FAKE_CODEX_LOGIN_MS; fs.rmSync(path.join(home, 'codex', 'fake-auth'), { force: true }); resetStatus(); cleanup() }
})
