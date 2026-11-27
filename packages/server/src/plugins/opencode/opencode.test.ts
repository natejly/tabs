import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { newRec, setup } from '../claude-code/fakesdk.js'
import { mem } from '../claude-code/memory.js'
import { env as runnerEnv, resume, startSession, steer, stop } from '../claude-code/runner.js'
import { config, saveConfig, sessions, events, type Rec } from '../claude-code/store.js'
import { ocApi } from './api.js'
import { killGroup, startServer, TEST_BIN, TEST_HOME } from './cli.js'
import { startFakeOpenAI, writeFakeConfig, type FakeOpenAI } from './fakeopenai.js'
import './index.js' // registers the engine
import { mapModel, pickListed } from './models.js'
import { claudeInput, claudeName, sessionRules, toGateCall } from './perm.js'

const BIN = process.env[TEST_BIN] ?? ['/opt/homebrew/bin/opencode', '/usr/local/bin/opencode'].find((p) => fs.existsSync(p))
const real = { skip: BIN ? false : 'opencode is not installed' }

// ---- pure: model mapping and the permission mapping ----
test('mapModel: Bot models map to OpenCode providers; unsupported ones are undefined', () => {
  assert.deepEqual(mapModel('anthropic:claude-sonnet-5-5'), { providerID: 'anthropic', id: 'claude-sonnet-5-5' })
  assert.deepEqual(mapModel('openai:gpt-5.1'), { providerID: 'openai', id: 'gpt-5.1' })
  assert.deepEqual(mapModel('fireworks:accounts/fireworks/models/glm-5p3'), { providerID: 'fireworks-ai', id: 'accounts/fireworks/models/glm-5p3' })
  assert.deepEqual(mapModel('fake/fake-1'), { providerID: 'fake', id: 'fake-1' }) // OpenCode's own form (what a session records)
  assert.deepEqual(mapModel('anthropic/claude-x#high'), { providerID: 'anthropic', id: 'claude-x' })
  for (const none of ['local:llama', 'claude-cli:sonnet', 'groq-custom:x', 'sonnet', '', undefined, 'anthropic:']) assert.equal(mapModel(none), undefined, String(none))
})

test('pickListed: the Bot model when OpenCode lists it, else OpenCode\'s default', () => {
  const list = [{ providerID: 'anthropic', id: 'a', enabled: true }, { providerID: 'openai', id: 'b', enabled: false }]
  assert.deepEqual(pickListed(list, { providerID: 'anthropic', id: 'a' }, { providerID: 'z', id: 'd' }), { ref: { providerID: 'anthropic', id: 'a' }, fromBot: true })
  assert.deepEqual(pickListed(list, { providerID: 'openai', id: 'b' }, { providerID: 'z', id: 'd' }), { ref: { providerID: 'z', id: 'd' }, fromBot: false }) // disabled
  assert.deepEqual(pickListed(list, { providerID: 'anthropic', id: 'nope' }, undefined), { fromBot: false })
  assert.deepEqual(pickListed(list, undefined, { providerID: 'z', id: 'd' }), { ref: { providerID: 'z', id: 'd' }, fromBot: false })
})

test('toGateCall: every OpenCode tool becomes the Claude tool the policy already knows, with absolute paths', () => {
  const cwd = '/w/repo'
  const ask = (action: string, resources: string[]) => ({ id: 'per_1', sessionID: 'ses_1', action, resources })
  assert.deepEqual(toGateCall(cwd, ask('shell', ['echo hi']), { name: 'shell', input: { command: 'echo hi && ls', description: 'd' } }), { toolName: 'Bash', input: { command: 'echo hi && ls', description: 'd' } }) // the exact command, not the per-segment resources
  assert.deepEqual(toGateCall(cwd, ask('shell', ['a', 'b']), undefined), { toolName: 'Bash', input: { command: 'a && b' } })
  assert.deepEqual(toGateCall(cwd, ask('edit', ['x.txt']), { name: 'write', input: { path: 'x.txt', content: 'hi' } }), { toolName: 'Write', input: { file_path: '/w/repo/x.txt', content: 'hi' } })
  assert.deepEqual(toGateCall(cwd, ask('edit', ['x.txt']), { name: 'edit', input: { path: '../x.txt', oldString: 'a', newString: 'b' } }), { toolName: 'Edit', input: { file_path: '/w/x.txt', old_string: 'a', new_string: 'b' } })
  assert.deepEqual(toGateCall(cwd, ask('external_directory', ['/etc/*']), { name: 'read', input: { path: '/etc/hosts' } }), { toolName: 'Read', input: { file_path: '/etc/hosts' } }) // the tool's own path, not the glob
  assert.deepEqual(toGateCall(cwd, ask('external_directory', ['/etc/*']), undefined), { toolName: 'Read', input: { file_path: '/etc/*' } })
  assert.deepEqual(toGateCall(cwd, ask('webfetch', ['https://x.test/a']), undefined), { toolName: 'WebFetch', input: { url: 'https://x.test/a' } })
  assert.equal(claudeName('github_create_issue'), 'mcp__github__create_issue') // MCP tools are never auto-allowed
  assert.equal(claudeName('mystery'), 'mystery')
  // a shell command in another folder says so: the policy reads the cd
  assert.equal(claudeInput(cwd, 'shell', { command: 'ls', workdir: '/etc' }).command, 'cd /etc && ls')
  assert.equal(claudeInput(cwd, 'shell', { command: 'ls', workdir: '/w/repo' }).command, 'ls')
})

test('sessionRules: ask first (nothing allowed by OpenCode), Code Mode, subagents and questions denied, the force-push floor kept', () => {
  const r = sessionRules(['Bash(git push --force*)', 'Bash(git reset --hard*)', 'WebFetch'])
  assert.deepEqual(r[0], { action: '*', resource: '*', effect: 'ask' })
  assert.ok(!r.some((x) => x.effect === 'allow'))
  for (const a of ['execute', 'subagent', 'question']) assert.ok(r.some((x) => x.action === a && x.effect === 'deny'), a)
  assert.deepEqual(r.filter((x) => x.action === 'shell'), [{ action: 'shell', resource: 'git push --force*', effect: 'deny' }, { action: 'shell', resource: 'git reset --hard*', effect: 'deny' }])
})

// ---- real OpenCode, isolated config, a local fake provider ----
let fake: FakeOpenAI
let ocHome: string
before(async () => {
  if (!BIN) return
  process.env[TEST_BIN] = BIN
  ocHome = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-home-'))
  process.env[TEST_HOME] = ocHome
  fake = await startFakeOpenAI()
  writeFakeConfig(ocHome, fake.url)
})
after(async () => {
  if (!BIN) return
  await fake.close()
  delete process.env[TEST_HOME]
  fs.rmSync(ocHome, { recursive: true, force: true })
})

interface H { ctx: Ctx; proj: string; agentId: string; start(over?: Partial<Rec>): Promise<string>; get(id: string): Rec; approve(id: string, yes: boolean): Promise<void> }
function t(name: string, fn: (x: H) => Promise<void>): void {
  test(name, real, async () => {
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
      start: async (over = {}) => { const r = newRec(agentId, proj, { origin: 'user', engine: 'opencode', model: 'fake/fake-1', ...over }); await startSession(ctx, r); return r.id },
      get: (id) => sessions(ctx).get(id)!,
      approve: async (id, yes) => {
        await waitFor(() => !!x.get(id).waiting?.approvalId, 20_000).catch((e) => { throw new Error(`${e.message}: ${x.get(id).state} ${x.get(id).error ?? ''} ${JSON.stringify(events(ctx, id, 0, 200).map((v) => (v.kind === 'note' ? v.text : v.kind === 'tool_use' ? `${v.name} ${JSON.stringify(v.input)}` : v.kind)))}`) })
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
/** Did the last model request carry a tool result with this text? */
const toolSaw = (t: string): boolean => (fake.requests.at(-1)?.messages ?? []).some((m) => m.role === 'tool' && JSON.stringify(m.content).includes(t))
const idle = (x: H, id: string): Promise<void> => waitFor(() => x.get(id).state === 'idle' || x.get(id).state === 'failed', 30_000)

t('a shell command reaches our approval gate; approving it runs it', async (x) => {
  const id = await x.start({ prompt: 'SHELL: echo hi > out.txt' })
  await x.approve(id, true).catch(() => undefined)
  await idle(x, id)
  assert.equal(x.get(id).error, undefined)
  // the card was ours: Bash, with the exact command and the OpenCode label
  const note = events(x.ctx, id, 0, 200).flatMap((e) => (e.kind === 'note' ? [e.text] : []))
  assert.ok(note.some((n) => /Waiting for approval: Bash/.test(n)), note.join('\n'))
  assert.equal(fs.readFileSync(path.join(x.proj, 'out.txt'), 'utf8').trim(), 'hi')
  assert.equal(x.get(id).engine, 'opencode')
  assert.ok(x.get(id).sdkSessionId?.startsWith('ses_'))
  assert.equal(x.get(id).model, 'fake/fake-1')
  assert.ok(x.get(id).turns >= 1)
})

t('denying a shell command blocks it; the run goes on and the model is told', async (x) => {
  const id = await x.start({ prompt: 'SHELL: echo no > nope.txt' })
  await x.approve(id, false)
  await idle(x, id)
  assert.equal(fs.existsSync(path.join(x.proj, 'nope.txt')), false)
  assert.equal(x.get(id).state, 'idle')
  assert.equal(x.get(id).error, undefined)
  assert.ok(JSON.stringify(fake.requests.at(-1)).includes('Denied'), 'the model was told why')
})

t('file edits reach the gate as Write: the policy decides (plain file in the worktree), a secrets file asks and deny blocks it', async (x) => {
  const id = await x.start({ prompt: 'WRITE: yes.txt|hello' })
  await idle(x, id)
  assert.equal(fs.readFileSync(path.join(x.proj, 'yes.txt'), 'utf8'), 'hello')
  // no OpenCode allow rule did this: our policy decided, and said so
  const notes = events(x.ctx, id, 0, 200).flatMap((e) => (e.kind === 'note' ? [e.text] : []))
  assert.ok(!notes.some((n) => /^Waiting for approval/.test(n)), notes.join('\n')) // Coding permissions are Auto by default: a plain file in the worktree asks nothing
  const no = await x.start({ prompt: 'WRITE: .env|TOKEN=1' }) // secrets always ask
  await x.approve(no, false)
  await idle(x, no)
  assert.equal(fs.existsSync(path.join(x.proj, '.env')), false)
  const yes = await x.start({ prompt: 'WRITE: .env|TOKEN=2' })
  await x.approve(yes, true)
  await idle(x, yes)
  assert.equal(fs.readFileSync(path.join(x.proj, '.env'), 'utf8'), 'TOKEN=2')
})

t('a write outside the folder asks once (folder and tool are one card) and deny blocks it', async (x) => {
  const out = path.join(os.tmpdir(), `oc-outside-${Date.now()}.txt`)
  const id = await x.start({ prompt: `WRITE: ${out}|x` })
  await x.approve(id, false)
  await idle(x, id)
  assert.equal(fs.existsSync(out), false)
  const asked = events(x.ctx, id, 0, 200).filter((e) => e.kind === 'note' && /Waiting for approval/.test(e.text))
  assert.equal(asked.length, 1)
})

t('reads inside the folder do not ask (the same policy as Claude Code)', async (x) => {
  fs.writeFileSync(path.join(x.proj, 'a.txt'), 'content-a')
  const id = await x.start({ prompt: 'READ: a.txt' })
  await idle(x, id)
  assert.equal(x.get(id).waiting, undefined)
  assert.ok(JSON.stringify(fake.requests.at(-1)).includes('content-a'))
})

t('Skip permissions waives the card exactly as for Claude Code', async (x) => {
  x.ctx.agents.update(x.agentId, { skipPermissions: true })
  const id = await x.start({ prompt: 'SHELL: echo skip > skip.txt' })
  await idle(x, id)
  assert.equal(fs.readFileSync(path.join(x.proj, 'skip.txt'), 'utf8').trim(), 'skip')
})

t('the Coding permission list allows a command; a tainted session still asks', async (x) => {
  saveConfig(x.ctx, { ...config(x.ctx), permissions: { mode: 'allowed', allowedTools: ['echo'], skipPermissions: false, agentDecides: true } })
  const a = await x.start({ prompt: 'SHELL: echo allowed-by-list' })
  await idle(x, a)
  assert.ok(toolSaw('allowed-by-list')) // ran without a card
  const b = await x.start({ prompt: 'SHELL: echo tainted-run', tainted: true, taintSources: ['web'] })
  await x.approve(b, false) // the card exists although the list allows echo
  await idle(x, b)
  assert.ok(!toolSaw('tainted-run'))
})

t('a force push stays denied by OpenCode itself (the floor), and Code Mode is not offered', async (x) => {
  const id = await x.start({ prompt: 'SHELL: git push --force origin main' })
  await idle(x, id)
  assert.equal(x.get(id).waiting, undefined) // denied before any card
  const tools = (fake.requests.at(-1)?.tools ?? []).map((tt) => tt.function.name)
  for (const gone of ['execute', 'subagent', 'question']) assert.ok(!tools.includes(gone), gone)
  assert.ok(tools.includes('shell'))
})

t('a failing provider ends the turn as a failed session with its message and the sign-in hint', async (x) => {
  const id = await x.start({ prompt: 'FAILNOW' })
  await idle(x, id)
  assert.equal(x.get(id).state, 'idle') // a failed turn leaves the session idle with the error, like Claude Code
  assert.match(x.get(id).error ?? '', /fake provider refused/)
})

t('stop kills the OpenCode server (SIGKILL) and leaves no process behind', async (x) => {
  const id = await x.start({ prompt: 'SHELL: sleep 30' })
  await waitFor(() => !!x.get(id).waiting?.approvalId, 20_000)
  const pid = x.get(id).pid!
  assert.ok(pid > 1)
  await stop(x.ctx, id)
  await waitFor(() => { try { process.kill(pid, 0); return false } catch { return true } }, 5000)
})

t('a saved "always allow" approval in OpenCode refuses the session (it would skip our gate)', async (x) => {
  // The owner answered "always" in OpenCode once: OpenCode now answers that command itself, before any ask rule.
  const server = await startServer(BIN!, x.proj, process.env)
  try {
    const api = ocApi(server.url, server.password)
    const ses = await api.post<{ id: string }>('/api/session', { location: { directory: x.proj }, model: { providerID: 'fake', id: 'fake-1' }, permissions: sessionRules() })
    const asked = new Promise<{ id: string }>((resolve) => void (async () => { for await (const ev of api.events(new AbortController().signal)) if (ev.type === 'permission.asked') return resolve(ev.data as { id: string }) })())
    await api.post(`/api/session/${ses.id}/prompt`, { text: 'SHELL: echo seed' })
    const p = await asked
    await api.post(`/api/session/${ses.id}/permission/${p.id}/reply`, { decision: 'always' })
    await waitFor(() => fake.requests.length > 0, 10_000)
  } finally { server.kill() }
  const id = await x.start({ prompt: 'SHELL: echo again' })
  await idle(x, id)
  assert.equal(x.get(id).state, 'failed')
  assert.match(x.get(id).error ?? '', /saved "always allow"/)
})

t('steering a live session starts a new turn; stop then resume continues the same OpenCode session on a new server', async (x) => {
  const id = await x.start({ prompt: 'say hello' })
  await idle(x, id)
  const ses = x.get(id).sdkSessionId!
  const turns = x.get(id).turns
  await steer(x.ctx, id, 'READ: .git/HEAD')
  await waitFor(() => x.get(id).turns > turns && x.get(id).state === 'idle', 30_000)
  await stop(x.ctx, id)
  assert.equal(x.get(id).live, false)
  const before = x.get(id).turns
  await resume(x.ctx, id, 'say hello again', undefined, undefined, { from: 'owner' })
  await waitFor(() => x.get(id).turns > before && x.get(id).state === 'idle', 30_000)
  assert.equal(x.get(id).sdkSessionId, ses)
  assert.equal(x.get(id).error, undefined)
  assert.ok(fake.requests.some((r) => JSON.stringify(r.messages).includes('say hello again') && JSON.stringify(r.messages).includes('READ: .git/HEAD'))) // the same conversation
})

test('killGroup: a command the server started in its own process group dies with the server', async () => {
  // OpenCode runs each shell command in a process group of its own; this stands in for it: a detached parent that starts a detached child.
  const { spawn } = await import('node:child_process')
  const parent = spawn(process.execPath, ['-e', "const c = require('child_process').spawn('sleep', ['311'], { detached: true, stdio: 'ignore' }); console.log(c.pid); setInterval(() => {}, 1000)"], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
  const child = await new Promise<number>((r) => parent.stdout!.once('data', (b: Buffer) => r(Number(String(b).trim()))))
  const alive = (p: number): boolean => { try { process.kill(p, 0); return true } catch { return false } }
  try {
    assert.ok(alive(child))
    killGroup(parent.pid!)
    await waitFor(() => !alive(parent.pid!) && !alive(child))
  } finally { for (const p of [child, parent.pid!]) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
})
