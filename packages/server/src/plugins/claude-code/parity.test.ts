// One test per row of docs/audits/2026-11-30-claude-code-parity.md (A01..A45 without A16/A32, SL01..SL06, S01..S35, C01..C39 without C23), plus S00 for the generic
// fallback. Each drives the feature through Boathouse's own entry point (an owner HTTP route, a Bot tool, or the live terminal's hooks file and a fake pty) and checks the effect.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { codeCommands, type CodeCcOptions, type CodeEvent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { HttpError } from '../../util.js'
import { ntfyNotifier } from '../notify/push.js'
import { forgetProbes } from './caps.js'
import { ccForcesSdk, EXTRA_ARGS_OK } from './ccopts.js'
import { resolveClaudeCli } from './cli.js'
import { claudeCli } from './clistate.js'
import { cliEnv, type CliOut } from './climgmt.js'
import { engineFor, registerEngine } from './engines.js'
import { assistant, done, fakeCtx, Gate, init, installFake, newRec, progress, say, toolResult, toolUse, usage, type FakeQuery, type Step } from './fakesdk.js'
import { claudeArgs } from './interactive.js'
import { mem } from './memory.js'
import { bashEnv } from './routes.claude.js'
import { assertSafe, DENY_RULES, env as runnerEnv, liveRec, stop, timing } from './runner.js'
import { sdkSessions } from './sdksessions.js'
import { statusEnv } from './setup.js'
import { codeBus, config, DEFAULT_CONFIG, env as clock, events, saveConfig, sessions, type Rec } from './store.js'

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' })

interface Pty { argv: string[]; writes: string[]; out: PassThrough; proc: EventEmitter; hooksFile: string; settings(): { hooks: Record<string, unknown[]>; permissions: { deny: string[] } } & Record<string, unknown>; hook(o: Record<string, unknown>): void }
type J = any // eslint-disable-line @typescript-eslint/no-explicit-any
interface X {
  ctx: Ctx; repo: string; cfgDir: string; agentId: string; fakes: FakeQuery[]; ptys: Pty[]
  /** argv of every `claude` management command the routes ran (cliEnv seam), and what the stub answers. */
  cli: string[][]; cliOut: (args: string[]) => CliOut
  http(p: string, o?: { method?: string; body?: unknown; raw?: Uint8Array; token?: string; signal?: AbortSignal }): Promise<Response>
  /** The route answered 200; its JSON. */
  json(p: string, method?: string, body?: unknown): Promise<J>
  ctl(id: string, body: unknown): Promise<Response>
  /** The owner's own start (POST /sessions); the session id. */
  start(o?: { prompt?: string; cc?: CodeCcOptions; workspace?: 'new' | 'current' }): Promise<string>
  /** The Bot's code start; the session id. */
  bot(input?: Record<string, unknown>): Promise<string>
  call(tool: string, input: Record<string, unknown>): Promise<string>
  /** The fake SDK query a session runs on (found by its env, so a discovery probe never shifts it). */
  q(id: string): FakeQuery
  opts(id: string): Options & Record<string, unknown>
  get(id: string): Rec
  evs(id: string): CodeEvent[]
  notes(id: string): string[]
  /** Waits for the session's system/init (so a steer has a turn to interrupt) and its first message. */
  ready(id: string): Promise<void>
  /** Turn the live terminal on or off for the next start. */
  live(on: boolean): void
  pty(): Pty
}

const HOLD = (): Step[][] => Array.from({ length: 4 }, () => [init(), { wait: new Gate().promise }])
const hold = (): Step => ({ wait: new Gate().promise })
const BASE = { uuid: '00000000-0000-0000-0000-0000000000aa', session_id: 'sdk-1' }
/** A scripted SDK message of any type. Never give it a `stderr`, `wait`, `throw` or `end` key: the fake reads those as script steps. */
const msg = (type: string, o: Record<string, unknown> = {}): SDKMessage => ({ ...BASE, type, ...o }) as unknown as SDKMessage
const sys = (subtype: string, o: Record<string, unknown> = {}): SDKMessage => msg('system', { subtype, ...o })
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('0000000d49484452000000010000000108060000001f15c489', 'hex'), Buffer.from('0000000049454e44ae426082', 'hex')])
const START = { repoId: 'r1', engine: 'claude-code', prompt: 'Add a health route', workspace: 'current' }
const has = (argv: string[], ...seq: string[]): boolean => argv.some((_, i) => seq.every((s, k) => argv[i + k] === s))
const calls = (q: FakeQuery, name: string): unknown[][] => q.calls.filter(([n]) => n === name).map(([, a]) => a)
const within = <T>(p: Promise<T>, ms = 3000): Promise<T> => Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(`no answer in ${ms} ms`)), ms).unref())])

/** One parity row: a temp ctx and git repo, the fake SDK, a fake pty, stubbed CLI/bash/status-line/session-store seams, and a temp CLAUDE_CONFIG_DIR and CODEX_HOME. */
function p(id: string, what: string, scripts: (repo: string) => Step[][], fn: (x: X) => Promise<void>): void {
  test(`parity ${id}: ${what}`, { skip: gitOk ? false : 'git is not installed' }, async () => {
    const claude = new FakeClaude([])
    claude.review = async (r) => ((r.schema as { properties?: { answer?: unknown } }).properties?.answer ? {} : r.source === 'auto-mode' ? { verdict: 'allow', reason: 'ok', confidence: 0.97 } : FakeClaude.prototype.review.call(claude, r))
    const { ctx, cleanup } = makeCtx(claude)
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-par-')))
    const cfgDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-par-cfg-')))
    const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-par-cx-'))
    g(repo, 'init', '-q', '-b', 'main')
    g(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
    const env0 = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME, BOATHOUSE_SSE_HEARTBEAT_MS: process.env.BOATHOUSE_SSE_HEARTBEAT_MS }
    process.env.CLAUDE_CONFIG_DIR = cfgDir
    process.env.CODEX_HOME = codexHome
    forgetProbes()
    const fake = installFake(scripts(repo))
    const saved = { level: mem.level, now: clock.now, pty: runnerEnv.spawnPty, poll: timing.pollMs, submit: timing.submitMs, run: cliEnv.run, login: cliEnv.login, bash: bashEnv.run, status: statusEnv.run, rename: sdkSessions.rename, del: sdkSessions.del, cliState: claudeCli.state, push: ntfyNotifier.push, codex: engineFor({ engine: 'codex' }) }
    mem.level = () => 50
    timing.pollMs = 10; timing.submitMs = 0
    claudeCli.state = async () => true
    ntfyNotifier.push = (async () => 'sent') as never
    // The owner's real Codex is never asked (its status runs the CLI): a stand-in that is not installed.
    registerEngine({ id: 'codex', enforcesAsk: true, hint: '', admit: () => { throw new HttpError(409, 'Codex is not installed (test)') }, isProcess: () => false, query: (() => { throw new Error('unused') }) as never })
    const ptys: Pty[] = []
    runnerEnv.spawnPty = ((_c: string, args: string[]) => {
      const out = new PassThrough()
      const settings = args[args.indexOf('--settings') + 1]!
      const hooksFile = settings.replace(/\.settings\.json$/, '.hooks.jsonl')
      const writes: string[] = []
      const proc = Object.assign(new EventEmitter(), { pty: true, stdout: out, stderr: new PassThrough(), write: (d: string) => void writes.push(d), resize() {}, kill: () => true })
      ptys.push({ argv: args, writes, out, proc, hooksFile, settings: () => JSON.parse(fs.readFileSync(settings, 'utf8')), hook: (o) => fs.appendFileSync(hooksFile, `${JSON.stringify({ session_id: 'cc-1234567890', transcript_path: '/t', cwd: repo, ...o })}\n`) })
      return proc as never
    }) as never
    const cli: string[][] = []
    const x = {} as X
    x.cliOut = () => ({ code: 0, stdout: '', stderr: '' })
    cliEnv.run = async (_c, args) => { cli.push(args); return x.cliOut(args) }
    cliEnv.login = async (_c, args) => { cli.push(args); return { url: 'https://claude.ai/oauth/authorize?code=test', out: 'Open this link' } }
    const agentId = ctx.agents.ensureMain().id
    const app = createApp(ctx, 'tok')
    const http: X['http'] = async (p0, o = {}) => app.request(`/api/claude-code${p0}`, { method: o.method ?? 'GET', headers: { ...(o.token === '' ? {} : { authorization: `Bearer ${o.token ?? 'tok'}` }), 'content-type': o.raw ? 'application/octet-stream' : 'application/json' }, body: o.raw ? (o.raw as unknown as BodyInit) : o.body === undefined ? undefined : JSON.stringify(o.body), ...(o.signal ? { signal: o.signal } : {}) })
    const call: X['call'] = (tool, input) => ctx.plugins.get('claude-code')!.tools.find((d) => d.name === tool)!.run(input, { ctx, source: 'user', signal: new AbortController().signal, widget: (type: string, data: unknown, fallback: string) => ctx.tx.add(agentId, ctx.agents.get(agentId)!.currentSessionId, { kind: 'widget', pluginId: 'claude-code', type, data, fallback, state: 'active' }).entryId, t: { agent: ctx.agents.get(agentId)!, tAgentId: agentId, tSessionId: ctx.agents.get(agentId)!.currentSessionId, mSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const } } as never) as Promise<string>
    Object.assign(x, {
      ctx, repo, cfgDir, agentId, fakes: fake.fakes, ptys, cli, http, call,
      json: async (p0: string, method = 'GET', body?: unknown) => { const r = await http(p0, { method, body }); const t = await r.text(); assert.equal(r.status, 200, `${method} ${p0}: ${t}`); return t ? JSON.parse(t) : undefined },
      ctl: (sid: string, body: unknown) => http(`/sessions/${sid}/control`, { method: 'POST', body }),
      start: async (o: { prompt?: string; cc?: CodeCcOptions; workspace?: 'new' | 'current' } = {}) => { const r = await http('/sessions', { method: 'POST', body: { ...START, ...(o.prompt ? { prompt: o.prompt } : {}), ...(o.workspace ? { workspace: o.workspace } : {}), ...(o.cc ? { cc: o.cc } : {}) } }); const j = await r.json() as { id: string; error?: string }; assert.equal(r.status, 200, j.error); return j.id },
      bot: async (input: Record<string, unknown> = {}) => { const out = await call('code', { action: 'start', repo: 'r1', prompt: 'Add a health route', worktree: 'none', ...input }); const m = /Started session (\S+)/.exec(out); assert.ok(m, out); return m[1]! },
      q: (sid: string) => { const f = [...fake.fakes].reverse().find((y) => (y.options.env as Record<string, string | undefined> | undefined)?.BOATHOUSE_CC_SESSION === sid); assert.ok(f, `no SDK query for ${sid}`); return f },
      opts: (sid: string) => x.q(sid).options as Options & Record<string, unknown>,
      get: (sid: string) => liveRec(ctx, sid) ?? sessions(ctx).get(sid)!,
      evs: (sid: string) => events(ctx, sid, 0, 1000),
      notes: (sid: string) => events(ctx, sid, 0, 1000).flatMap((e) => (e.kind === 'note' ? [e.text] : [])),
      ready: async (sid: string) => { await waitFor(() => x.get(sid).sdkSessionId === 'sdk-1'); await waitFor(() => x.q(sid).pushed.length >= 1) },
      live: (on: boolean) => saveConfig(ctx, { ...config(ctx), auth: 'cli', interactive: on }),
      pty: () => { assert.ok(ptys.length, 'no live terminal was spawned'); return ptys.at(-1)! },
    })
    try { await fn(x) } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore()
      Object.assign(mem, { level: saved.level }); clock.now = saved.now; runnerEnv.spawnPty = saved.pty; timing.pollMs = saved.poll; timing.submitMs = saved.submit
      cliEnv.run = saved.run; cliEnv.login = saved.login; bashEnv.run = saved.bash; statusEnv.run = saved.status; sdkSessions.rename = saved.rename; sdkSessions.del = saved.del
      claudeCli.state = saved.cliState; ntfyNotifier.push = saved.push
      if (saved.codex) registerEngine(saved.codex)
      for (const [k, v] of Object.entries(env0)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
      forgetProbes()
      cleanup()
      for (const d of [repo, cfgDir, codexHome]) fs.rmSync(d, { recursive: true, force: true })
    }
  })
}
const none = (): Step[][] => []

// ============================== Actions ==============================

p('A01', 'the owner starts a session with POST /sessions: 200, origin user, and a query started with the prompt', HOLD, async (x) => {
  const r = await x.http('/sessions', { method: 'POST', body: START })
  assert.equal(r.status, 200)
  const { id } = (await r.json()) as { id: string }
  assert.equal(x.get(id).origin, 'user')
  assert.equal(x.fakes.length, 1)
  await waitFor(() => x.q(id).pushed.length === 1)
  assert.equal(x.q(id).pushed[0]!.message.content, 'Add a health route')
})

p('A02', 'POST /send to an idle session pushes the owner text into its query', () => [[init(), done(), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  assert.deepEqual(await x.json(`/sessions/${id}/send`, 'POST', { text: 'Now add a test' }), { ok: true, queued: false })
  await waitFor(() => x.q(id).pushed.length === 2)
  assert.equal(x.q(id).pushed[1]!.message.content, 'Now add a test')
})

const gA03 = new Gate()
p('A03', 'a send without steer while a turn runs is queued (queued: true): it goes into the CLI own queue at once', () => [[init(), { wait: gA03.promise }, say('Route added'), done(), hold()]], async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.deepEqual(await x.json(`/sessions/${id}/send`, 'POST', { text: 'then update the docs' }), { ok: true, queued: true })
  await waitFor(() => x.q(id).pushed.length === 2)
  assert.equal(x.q(id).pushed[1]!.message.content, 'then update the docs')
  assert.equal(x.q(id).pushed[1]!.priority, 'next', "straight into the CLI's own queue: it reads it at the next tool result of this turn, or runs it right after")
  gA03.open()
})

p('A04', 'POST /interrupt interrupts the SDK query, and types Esc into a live terminal', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.equal((await x.http(`/sessions/${id}/interrupt`, { method: 'POST' })).status, 200)
  assert.equal(x.q(id).interrupts, 1)
  assert.equal(x.get(id).state, 'idle')
  x.live(true)
  const t = await x.start({ prompt: 'Second' })
  assert.equal((await x.http(`/sessions/${t}/interrupt`, { method: 'POST' })).status, 200)
  assert.deepEqual(x.pty().writes, ['\x1b'])
})

p('A05', 'POST /stop ends the session: state stopped, not live, its query closed', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  await x.json(`/sessions/${id}/stop`, 'POST')
  assert.deepEqual([x.get(id).state, x.get(id).live, x.q(id).closed], ['stopped', false, true])
})

p('A06', 'POST /resume restarts a stopped session with options.resume set to its Claude Code session id', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  await x.json(`/sessions/${id}/stop`, 'POST')
  assert.equal((await x.json(`/sessions/${id}/resume`, 'POST', { prompt: 'carry on' })).live, true)
  assert.equal(x.fakes.length, 2)
  assert.equal(x.fakes[1]!.options.resume, 'sdk-1')
  await waitFor(() => x.fakes[1]!.pushed.length === 1)
  assert.equal(x.fakes[1]!.pushed[0]!.message.content, 'carry on')
})

p('A07', 'an owner start with cc.continueLatest in the current folder passes continue and forkSession (a new worktree is refused)', HOLD, async (x) => {
  const id = await x.start({ cc: { continueLatest: true }, workspace: 'current' })
  const o = x.opts(id)
  assert.deepEqual([o.continue, o.forkSession, o.resume], [true, true, undefined])
  assert.equal((await x.http('/sessions', { method: 'POST', body: { ...START, workspace: 'new', cc: { continueLatest: true } } })).status, 400)
})

p('A08', 'GET /import?repo= lists the repo\'s own Claude Code sessions from the transcript folder', none, async (x) => {
  const sid = '11111111-aaaa-4bbb-8ccc-000000000001'
  const d = path.join(x.cfgDir, 'projects', x.repo.replace(/[^A-Za-z0-9]/g, '-'))
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, `${sid}.jsonl`), [{ type: 'user', cwd: x.repo, gitBranch: 'main', timestamp: '2026-11-01T10:00:00Z', message: { role: 'user', content: 'Fix the login page' } }, { type: 'assistant', timestamp: '2026-11-01T10:01:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Fixed' }] } }].map((l) => JSON.stringify(l)).join('\n') + '\n')
  const r = await x.json('/import?repo=r1')
  assert.equal(r.repo.id, 'r1')
  assert.deepEqual(r.sessions.map((s: J) => [s.engine, s.id]), [['claude-code', sid]])
})

p('A09', 'POST /sessions/:id/fork starts a new session in its own worktree, linked to the source', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  const r = await x.json(`/sessions/${id}/fork`, 'POST', {})
  const n = x.get(r.sessionId)
  assert.equal(n.forkedFrom?.sessionId, id)
  assert.notEqual(n.cwd, x.repo)
  assert.ok(fs.existsSync(n.cwd) && n.cwd.startsWith(path.join(x.repo, '.claude', 'worktrees')), n.cwd)
  assert.equal(x.opts(r.sessionId).cwd, n.cwd)
  assert.ok(x.notes(id).some((t) => t.startsWith(`Forked into session ${r.sessionId}`)))
})

p('A10', 'rewind: the route refuses a running session and says why; a stored rewind point becomes resumeSessionAt on the next start', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  const rp = await x.json(`/sessions/${id}/rewind-points`)
  const r = await x.http(`/sessions/${id}/rewind`, { method: 'POST', body: { turn: 1 } })
  assert.deepEqual(rp.points, []) // a checkout is checkpointed now (P09), but no turn has ended yet
  assert.equal(r.status, 409)
  assert.match(((await r.json()) as { error: string }).error, /Stop the session first/)
  await x.json(`/sessions/${id}/stop`, 'POST')
  const s = sessions(x.ctx).get(id)!
  sessions(x.ctx).put({ ...s, resumeAt: '7f3c2a10-0000-4000-8000-000000000001' }) // what POST /rewind stores for a session it can cut
  await x.json(`/sessions/${id}/resume`, 'POST', { prompt: 'again' })
  assert.equal(x.fakes[1]!.options.resumeSessionAt, '7f3c2a10-0000-4000-8000-000000000001')
})

const gA11 = new Gate()
p('A11', 'control compact sends /compact, and a compact_boundary message is noted with its trigger and token counts', () => [[init(), done(), { wait: gA11.promise }, sys('compact_boundary', { compact_metadata: { trigger: 'manual', pre_tokens: 90000, post_tokens: 8000 } }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  assert.equal((await x.ctl(id, { op: 'compact' })).status, 200)
  await waitFor(() => x.q(id).pushed.length === 2)
  assert.equal(x.q(id).pushed[1]!.message.content, '/compact')
  gA11.open()
  await waitFor(() => x.notes(id).includes('Conversation compacted (manual): 90000 → 8000 tokens'))
})

p('A12', 'conversation_reset is noted, and the session\'s / menu has clear', () => [[init(), msg('conversation_reset', { reason: 'clear' }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.notes(id).some((t) => t.startsWith('Conversation cleared (clear)')))
  assert.equal(codeCommands('claude-code', 'session').find((c) => c.name === 'clear')?.action, 'clear')
})

p('A13', 'POST /model switches the live SDK session\'s model with setModel', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.deepEqual(await x.json(`/sessions/${id}/model`, 'POST', { model: 'opus' }), { applied: 'now', model: 'opus' })
  assert.deepEqual(x.q(id).models, ['opus'])
  assert.equal(x.get(id).model, 'opus')
})

p('A14', 'control mode plan calls setPermissionMode; bypassPermissions is a 400; on a live terminal plan is two Shift+Tabs', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.deepEqual(await (await x.ctl(id, { op: 'mode', value: 'plan' })).json(), { ok: true, applied: 'now' })
  assert.deepEqual(calls(x.q(id), 'setPermissionMode'), [['plan']])
  assert.equal(x.get(id).ccMode, 'plan')
  assert.equal((await x.ctl(id, { op: 'mode', value: 'bypassPermissions' })).status, 400)
  const cfg = await x.json('/config') // Ask: the terminal starts in default, so plan is two Shift+Tabs away (default, acceptEdits, plan)
  await x.json('/config', 'PUT', { ...cfg, permissions: { mode: 'ask', allowedTools: [], skipPermissions: false } })
  x.live(true)
  const t = await x.start({ prompt: 'Second' })
  assert.ok(has(x.pty().argv, '--permission-mode', 'default'))
  assert.deepEqual(await (await x.ctl(t, { op: 'mode', value: 'plan' })).json(), { ok: true, applied: 'typed' })
  assert.deepEqual(x.pty().writes, ['\x1b[Z\x1b[Z'])
  assert.equal(x.get(t).ccMode, 'plan')
  // Auto (the default): the terminal starts in acceptEdits, so plan is one Shift+Tab: the switch counts from the mode it really started in
  await x.json('/config', 'PUT', { ...(await x.json('/config')), permissions: { mode: 'auto', allowedTools: [], skipPermissions: false } })
  const u = await x.start({ prompt: 'Third' })
  assert.ok(has(x.pty().argv, '--permission-mode', 'acceptEdits'))
  assert.equal(x.get(u).ccMode, 'acceptEdits')
  await x.ctl(u, { op: 'mode', value: 'plan' })
  assert.deepEqual(x.pty().writes, ['\x1b[Z'])
})

p('A15', 'the plan route exists and answers 409 when no plan waits', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  const r = await x.http(`/sessions/${id}/plan`, { method: 'POST', body: { decision: 'accept' } })
  assert.equal(r.status, 409)
  assert.match(((await r.json()) as { error: string }).error, /no plan to accept/)
})

p('A17', 'cc.addDirs reach additionalDirectories, a credentials folder is refused, and a live terminal gets /add-dir typed', HOLD, async (x) => {
  const extra = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-par-add-')))
  try {
    const id = await x.start({ cc: { addDirs: [extra] } })
    assert.deepEqual(x.opts(id).additionalDirectories, [extra])
    const bad = await x.http('/sessions', { method: 'POST', body: { ...START, cc: { addDirs: [path.join(os.homedir(), '.ssh')] } } })
    assert.equal(bad.status, 400)
    assert.match(((await bad.json()) as { error: string }).error, /credentials|not found/)
    x.live(true)
    const t = await x.start({ prompt: 'Second' })
    assert.deepEqual(await (await x.ctl(t, { op: 'addDir', value: extra })).json(), { ok: true, applied: 'typed' })
    assert.deepEqual(x.pty().writes, [`/add-dir ${extra}`, '\r'])
    assert.deepEqual(x.get(t).cc?.addDirs, [extra])
  } finally { fs.rmSync(extra, { recursive: true, force: true }) }
})

p('A18', 'GET /question answers null when no AskUserQuestion waits', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.equal(await x.json(`/sessions/${id}/question`), null)
})

p('A19', 'the SDK session gets a canUseTool gate, and GET /approval answers null when nothing waits', HOLD, async (x) => {
  const id = await x.start()
  assert.equal(typeof x.opts(id).canUseTool, 'function')
  assert.equal(x.opts(id).permissionMode, 'default')
  assert.equal(await x.json(`/sessions/${id}/approval`), null)
})

p('A20', 'the always-allow stays session-scoped: assertSafe refuses allowedTools and a started session carries none', HOLD, async (x) => {
  assert.throws(() => assertSafe({ allowedTools: ['Bash(git *)'] } as Options), /allowedTools is not allowed/)
  const id = await x.start()
  assert.ok(!('allowedTools' in x.opts(id)))
  assert.equal(x.get(id).allow, undefined, 'no standing allow until the owner presses Always allow')
})

p('A21', 'a send with steer:true while a turn runs pushes at priority now', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.deepEqual(await x.json(`/sessions/${id}/send`, 'POST', { text: 'stop, use vitest instead', steer: true }), { ok: true, queued: false })
  await waitFor(() => x.q(id).pushed.length === 2)
  assert.deepEqual([x.q(id).pushed[1]!.message.content, x.q(id).pushed[1]!.priority], ['stop, use vitest instead', 'now'])
})

p('A22', 'GET /commands lists init from Claude Code\'s own reported commands', HOLD, async (x) => {
  const r = await x.json('/commands?repoId=r1')
  assert.deepEqual(r.commands.find((c: J) => c.name === 'init'), { name: 'init', desc: 'Initialize a CLAUDE.md file', source: 'builtin', scope: 'claude' })
})

p('A23', 'GET /setup lists memory files at user, project and local scope; PUT /memory writes the project CLAUDE.md and GET /memory reads it back', HOLD, async (x) => {
  const id = await x.start()
  const setup = await x.json(`/sessions/${id}/setup`)
  assert.deepEqual(setup.memory.map((m: J) => [m.scope, m.path]), [['user', path.join(x.cfgDir, 'CLAUDE.md')], ['project', path.join(x.repo, 'CLAUDE.md')], ['project', path.join(x.repo, '.claude', 'CLAUDE.md')], ['local', path.join(x.repo, 'CLAUDE.local.md')]])
  const f = path.join(x.repo, 'CLAUDE.md')
  await x.json(`/sessions/${id}/memory`, 'PUT', { path: f, text: '# Rules\nUse pnpm.\n' })
  assert.equal(fs.readFileSync(f, 'utf8'), '# Rules\nUse pnpm.\n')
  assert.deepEqual(await x.json(`/sessions/${id}/memory?path=${encodeURIComponent(f)}`), { text: '# Rules\nUse pnpm.\n' })
  assert.equal((await x.http(`/sessions/${id}/memory`, { method: 'PUT', body: { path: '/etc/hosts', text: 'x' } })).status, 400)
})

p('A24', 'GET /commands lists code-review (Claude Code\'s own) with its argument hint', HOLD, async (x) => {
  const c = (await x.json('/commands')).commands.find((y: J) => y.name === 'code-review')
  assert.deepEqual([c?.source, c?.arg], ['builtin', '[focus]'])
})

p('A25', 'background tasks: every session keeps them (the variable is never set); control background and stopTask make their calls; task_started lands in s.tasks', () => [[init(), sys('task_started', { task_id: 'task-7', description: 'npm run dev', task_type: 'local_bash' }), hold()], [init(), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => !!x.get(id).tasks?.length)
  assert.equal((x.opts(id).env as Record<string, string | undefined>).CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, undefined)
  assert.deepEqual(x.get(id).tasks!.map((t) => [t.id, t.description, t.status, t.kind]), [['task-7', 'npm run dev', 'running', 'local_bash']])
  assert.deepEqual(await (await x.ctl(id, { op: 'background' })).json(), { ok: true, applied: 'now', result: { moved: true } })
  assert.equal(calls(x.q(id), 'backgroundTasks').length, 1)
  assert.equal((await x.ctl(id, { op: 'stopTask', value: 'task-7' })).status, 200)
  assert.deepEqual(calls(x.q(id), 'stopTask'), [['task-7']])
  const b = await x.bot({ prompt: 'Bot work' })
  assert.equal((x.opts(b).env as Record<string, string | undefined>).CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, undefined)
})

p('A26', 'GET /caps names the agents Claude Code reports, and cc.agent picks one for the main thread', HOLD, async (x) => {
  const id = await x.start({ cc: { agent: 'reviewer' } })
  assert.equal(x.opts(id).agent, 'reviewer')
  await x.ready(id)
  const caps = await x.json(`/sessions/${id}/caps`)
  assert.ok(caps.agents.some((a: J) => a.name === 'reviewer' && a.description === 'Reviews diffs'))
})

p('A27', 'MCP: control mcpToggle and mcpReconnect make their calls; the CLI routes run mcp add-json and mcp remove', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.equal((await x.ctl(id, { op: 'mcpToggle', name: 'github', enabled: false })).status, 200)
  assert.equal((await x.ctl(id, { op: 'mcpReconnect', name: 'github' })).status, 200)
  assert.deepEqual([calls(x.q(id), 'toggleMcpServer'), calls(x.q(id), 'reconnectMcpServer')], [[['github', false]], [['github']]])
  await x.json('/cli/mcp', 'POST', { name: 'local-db', config: { command: 'npx', args: ['db-mcp'] }, scope: 'user' })
  await x.json('/cli/mcp/local-db?scope=user', 'DELETE')
  assert.deepEqual(x.cli, [['mcp', 'add-json', 'local-db', '{"command":"npx","args":["db-mcp"]}', '--scope', 'user'], ['mcp', 'remove', 'local-db', '--scope', 'user']])
})

p('A28', 'POST /cli/mcp/:name/login returns the sign-in link, and a url-mode elicitation puts the link on the session', HOLD, async (x) => {
  assert.deepEqual(await x.json('/cli/mcp/github/login', 'POST'), { url: 'https://claude.ai/oauth/authorize?code=test', out: 'Open this link' })
  assert.deepEqual(x.cli, [['mcp', 'login', 'github']])
  const id = await x.start()
  await x.ready(id)
  const p0 = x.opts(id).onElicitation!({ serverName: 'github', message: 'Sign in to GitHub', mode: 'url', url: 'https://github.com/login/oauth/authorize' } as never, { signal: new AbortController().signal, requestId: 'el-1' })
  await waitFor(() => !!x.get(id).elicit)
  assert.deepEqual([x.get(id).elicit!.mode, x.get(id).elicit!.url], ['url', 'https://github.com/login/oauth/authorize'])
  await x.json(`/sessions/${id}/elicit`, 'POST', { id: x.get(id).elicit!.id, action: 'accept' })
  assert.deepEqual(await p0, { action: 'accept' })
})

p('A29', 'hooks: GET /setup lists the repo\'s hooks, a failed hook_response is noted, and a live terminal\'s settings carry all 17 hook events', () => [[init(), sys('hook_response', { hook_name: 'lint-on-edit', hook_event: 'PostToolUse', outcome: 'error' }), hold()]], async (x) => {
  fs.mkdirSync(path.join(x.repo, '.claude'), { recursive: true })
  fs.writeFileSync(path.join(x.repo, '.claude', 'settings.json'), JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'pnpm lint' }] }] } }))
  const id = await x.start()
  assert.deepEqual((await x.json(`/sessions/${id}/setup`)).hooks, [{ scope: 'project', event: 'PostToolUse', matcher: 'Edit', command: 'pnpm lint' }])
  await waitFor(() => x.notes(id).includes('Hook lint-on-edit (PostToolUse) error'))
  x.live(true)
  await x.start({ prompt: 'Second' })
  assert.deepEqual(Object.keys(x.pty().settings().hooks), ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure', 'Notification', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact', 'PermissionDenied', 'TaskCreated', 'TaskCompleted', 'Elicitation'])
})

p('A30', 'plugins: GET /cli/plugins lists them, POST installs with the CLI\'s args, control reloadPlugins makes its call, cc.pluginDirs loads a local plugin', HOLD, async (x) => {
  x.cliOut = (a) => ({ code: 0, stdout: a.includes('marketplace') ? '[{"name":"official"}]' : '[{"id":"formatter@official","enabled":true}]', stderr: '' })
  assert.deepEqual(await x.json('/cli/plugins'), { plugins: [{ id: 'formatter@official', enabled: true }], marketplaces: [{ name: 'official' }] })
  await x.json('/cli/plugins', 'POST', { action: 'install', plugin: 'formatter@official', scope: 'user' })
  assert.deepEqual(x.cli.at(-1), ['plugin', 'install', 'formatter@official', '--scope', 'user'])
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-par-plugin-'))
  try {
    const id = await x.start({ cc: { pluginDirs: [dir] } })
    assert.deepEqual(x.opts(id).plugins, [{ type: 'local', path: dir }])
    await x.ready(id)
    assert.equal((await x.ctl(id, { op: 'reloadPlugins' })).status, 200)
    assert.equal(calls(x.q(id), 'reloadPlugins').length, 1)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

p('A31', 'permission rules: GET /setup lists them from the settings files; config denyRules reach disallowedTools and the live terminal\'s deny list', HOLD, async (x) => {
  fs.writeFileSync(path.join(x.cfgDir, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(npm test)'], deny: ['Read(.env)'] } }))
  await x.json('/config', 'PUT', { ...(await x.json('/config')), denyRules: ['Bash(curl *)'] }) // the owner's Settings save keeps them
  assert.deepEqual(config(x.ctx).denyRules, ['Bash(curl *)'])
  const id = await x.start()
  assert.deepEqual((await x.json(`/sessions/${id}/setup`)).rules, [{ scope: 'user', kind: 'allow', rule: 'Bash(npm test)' }, { scope: 'user', kind: 'deny', rule: 'Read(.env)' }])
  assert.deepEqual(x.opts(id).disallowedTools, [...DENY_RULES, 'Bash(curl *)'])
  x.live(true)
  await x.start({ prompt: 'Second' })
  assert.ok(x.pty().settings().permissions.deny.includes('Bash(curl *)'))
})

p('A33', 'GET /commands carries Claude Code\'s own commands with their descriptions, as builtin', HOLD, async (x) => {
  const own = (await x.json('/commands')).commands.filter((c: J) => c.source === 'builtin')
  assert.deepEqual(own.map((c: J) => [c.name, c.desc]), [['compact', 'Compact the conversation'], ['context', 'Show context usage'], ['init', 'Initialize a CLAUDE.md file'], ['code-review', 'Review the changes'], ['simplify', 'Simplify the code (skill)']])
})

p('A34', 'PATCH /sessions/:id renames the session and Claude Code\'s own session too', HOLD, async (x) => {
  const seen: unknown[][] = []
  sdkSessions.rename = async (...a) => void seen.push(a)
  const id = await x.start()
  await x.ready(id)
  assert.deepEqual(await x.json(`/sessions/${id}`, 'PATCH', { title: '  Health   route  ' }), { title: 'Health route' })
  assert.equal(x.get(id).title, 'Health route')
  assert.deepEqual(seen, [['sdk-1', 'Health route', { dir: x.repo }]])
})

p('A35', 'DELETE ?purge=1 on a stopped session also deletes Claude Code\'s transcript; without purge it is kept', HOLD, async (x) => {
  const seen: unknown[][] = []
  sdkSessions.del = async (...a) => void seen.push(a)
  const a = await x.start()
  await x.ready(a)
  await x.json(`/sessions/${a}/stop`, 'POST')
  await x.json(`/sessions/${a}`, 'DELETE')
  assert.deepEqual(seen, [])
  const b = await x.start({ prompt: 'Second' })
  await x.ready(b)
  await x.json(`/sessions/${b}/stop`, 'POST')
  await x.json(`/sessions/${b}?purge=1`, 'DELETE')
  assert.deepEqual(seen, [['sdk-1', { dir: x.repo }]])
  assert.equal(sessions(x.ctx).get(b), undefined)
})

p('A36', 'a PNG uploaded to /attachments rides the next message as an image block', () => [[init(), done(), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  const up = await x.http(`/sessions/${id}/attachments?name=shot.png`, { method: 'POST', raw: new Uint8Array(PNG) })
  assert.equal(up.status, 200)
  const a = (await up.json()) as { id: string; kind: string; mime: string }
  assert.deepEqual([a.kind, a.mime], ['image', 'image/png'])
  await x.json(`/sessions/${id}/send`, 'POST', { text: 'What is wrong here?', attachments: [a.id] })
  await waitFor(() => x.q(id).pushed.length === 2)
  const content = x.q(id).pushed[1]!.message.content as { type: string; text?: string; source?: { media_type?: string } }[]
  assert.deepEqual(content.map((b) => b.type), ['text', 'image'])
  assert.equal(content[1]!.source?.media_type, 'image/png')
})

p('A37', 'GET /mentions answers the @ list: the session folder\'s files', HOLD, async (x) => {
  fs.writeFileSync(path.join(x.repo, 'notes.md'), 'n\n')
  const id = await x.start()
  const r = await x.json(`/sessions/${id}/mentions?q=notes`)
  assert.deepEqual(r, { files: ['notes.md'], machines: [], models: [], projects: [], sessions: [] }) // P36/P59 added @machine and @project lists
})

p('A38', 'bash mode: POST /bash records the command and its output, and the next owner message carries <bash-input>', () => [[init(), done(), hold()]], async (x) => {
  const ran: string[] = []
  bashEnv.run = async (cmd, cwd) => (ran.push(`${cwd}$ ${cmd}`), { out: 'a.ts\nb.ts\n', err: '', code: 0 })
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  assert.deepEqual(await x.json(`/sessions/${id}/bash`, 'POST', { command: 'ls' }), { ok: true, code: 0, output: 'a.ts\nb.ts\n' })
  assert.deepEqual(ran, [`${x.repo}$ ls`])
  const use = x.evs(id).find((e) => e.kind === 'tool_use' && e.name === 'Bash') as Extract<CodeEvent, { kind: 'tool_use' }>
  const res = x.evs(id).find((e) => e.kind === 'tool_result' && e.toolUseId === use.id) as Extract<CodeEvent, { kind: 'tool_result' }>
  assert.deepEqual([(use.input as { command: string }).command, res.tail, res.isError], ['ls', 'a.ts\nb.ts\n', false])
  await x.json(`/sessions/${id}/send`, 'POST', { text: 'Which one has the bug?' })
  await waitFor(() => x.q(id).pushed.length === 2)
  assert.equal(x.q(id).pushed[1]!.message.content, 'Which one has the bug?\n\n<bash-input>ls</bash-input>\n<bash-stdout>a.ts\nb.ts\n</bash-stdout>')
})

p('A39', 'the Bot\'s code start with worktree new makes a git worktree and runs the session there', HOLD, async (x) => {
  const id = await x.bot({ worktree: 'new', branch: 'health-route' })
  const wt = path.join(x.repo, '.claude', 'worktrees', 'health-route')
  assert.ok(fs.existsSync(wt))
  assert.match(g(x.repo, 'worktree', 'list'), /health-route/)
  assert.deepEqual([x.get(id).cwd, x.get(id).branch, x.opts(id).cwd], [wt, 'health-route', wt])
})

p('A40', 'POST /cli/doctor runs claude doctor and returns its output', none, async (x) => {
  x.cliOut = () => ({ code: 0, stdout: 'Claude Code diagnostics\n✓ all good\n', stderr: '' })
  assert.deepEqual(await x.json('/cli/doctor', 'POST'), { ok: true, output: 'Claude Code diagnostics\n✓ all good' })
  assert.deepEqual(x.cli, [['doctor']])
})

p('A41', 'sign-in: GET /cli/auth parses auth status JSON, logout runs auth logout, setup-token uses the login seam', none, async (x) => {
  x.cliOut = (a) => ({ code: 0, stdout: a[0] === 'auth' && a[1] === 'status' ? '{"loggedIn":true,"authMethod":"claude.ai","email":"t@t.t"}' : 'Logged out', stderr: '' })
  assert.deepEqual(await x.json('/cli/auth'), { loggedIn: true, authMethod: 'claude.ai', email: 't@t.t' })
  assert.deepEqual(await x.json('/cli/auth/logout', 'POST'), { ok: true, output: 'Logged out' })
  assert.equal((await x.json('/cli/setup-token', 'POST')).url, 'https://claude.ai/oauth/authorize?code=test')
  assert.deepEqual(x.cli, [['auth', 'status', '--json'], ['auth', 'logout'], ['setup-token']])
})

p('A42', 'N/A (the app ships the SDK\'s own binary): resolveClaudeCli prefers the bundled binary over an installed CLI', none, async () => {
  assert.equal(resolveClaudeCli(undefined, { bundled: () => '/app/bundled/claude', shell: () => '/usr/local/bin/claude', home: '/nohome', ok: () => true }), '/app/bundled/claude')
  assert.equal(resolveClaudeCli(undefined, { bundled: () => '/app/bundled/claude', shell: () => '/usr/local/bin/claude', home: '/nohome', ok: () => true, preferInstalled: true }), '/usr/local/bin/claude')
})

p('A43', 'background sessions: GET /cli/agents lists them, POST /cli/agents/:id/logs runs claude logs <id>', none, async (x) => {
  x.cliOut = (a) => ({ code: 0, stdout: a[0] === 'agents' ? '[{"id":"bg-1","status":"running","cwd":"/w"}]' : 'line 1\nline 2', stderr: '' })
  assert.deepEqual(await x.json('/cli/agents'), { agents: [{ id: 'bg-1', status: 'running', cwd: '/w' }] })
  assert.deepEqual(await x.json('/cli/agents/bg-1/logs', 'POST'), { ok: true, output: 'line 1\nline 2' })
  assert.deepEqual(x.cli, [['agents', '--json', '--all'], ['logs', 'bg-1']])
  // a session Tabs runs itself is counted, not listed, and cannot be stopped from here
  sessions(x.ctx).put(newRec(x.agentId, x.repo, { id: 's-own', sdkSessionId: 'cc-own-1', state: 'idle' }))
  x.cliOut = () => ({ code: 0, stdout: '[{"id":"bg-1","status":"running"},{"sessionId":"cc-own-1","status":"running"}]', stderr: '' })
  assert.deepEqual(await x.json('/cli/agents'), { agents: [{ id: 'bg-1', status: 'running' }], tabs: 1 })
  assert.equal((await x.http('/cli/agents/cc-own-1/stop', { method: 'POST' })).status, 409)
})

p('A44', 'N/A (cloud, teleport, remote control, IDE and Chrome hand the session to another host; Boathouse is the host): those flags are refused', none, async () => {
  for (const flag of ['teleport', 'remote-control', 'cloud', 'ide', 'chrome']) assert.throws(() => assertSafe({ extraArgs: { [flag]: null } } as Options), /is not one Tabs passes/, flag)
})

p('A45', 'N/A (import, gateway, auto-mode and plugin authoring are setup tools, not a session): the plugin route takes no authoring action', none, async (x) => {
  for (const action of ['init', 'eval', 'tag', 'test', 'validate']) assert.equal((await x.http('/cli/plugins', { method: 'POST', body: { action, plugin: 'p' } })).status, 400, action)
  assert.deepEqual(x.cli, [])
})

// ============================== Built-in slash commands ==============================

p('SL01', 'local_command_output (a typed /usage) becomes a text event', () => [[init(), sys('local_command_output', { content: 'Session usage: 12% of your 5-hour limit' }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.evs(id).some((e) => e.kind === 'text' && e.text === 'Session usage: 12% of your 5-hour limit'))
})

p('SL02', 'control outputStyle, fast and autocompact each call applyFlagSettings', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  for (const b of [{ op: 'outputStyle', value: 'Explanatory' }, { op: 'fast', value: true }, { op: 'autocompact', value: false }]) assert.equal((await x.ctl(id, b)).status, 200)
  assert.deepEqual(x.q(id).flags, [{ outputStyle: 'Explanatory' }, { fastMode: true }, { autoCompactEnabled: false }])
  assert.equal(x.get(id).cc?.outputStyle, 'Explanatory')
})

p('SL03', 'control reloadPlugins calls reloadPlugins, and GET /caps reports MCP servers and agents', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.equal((await x.ctl(id, { op: 'reloadPlugins' })).status, 200)
  assert.equal(calls(x.q(id), 'reloadPlugins').length, 1)
  const caps = await x.json(`/sessions/${id}/caps`)
  assert.deepEqual([caps.mcp, caps.agents], [[{ name: 'github', status: 'connected', scope: 'user' }], [{ name: 'reviewer', description: 'Reviews diffs' }]])
})

p('SL04', 'a typed /context reaches the query verbatim', () => [[init(), done(), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  await x.json(`/sessions/${id}/send`, 'POST', { text: '/context' })
  await waitFor(() => x.q(id).pushed.length === 2)
  assert.equal(x.q(id).pushed[1]!.message.content, '/context')
})

p('SL05', 'N/A (/color, /focus and /heapdump are terminal cosmetics and diagnostics): the session\'s / menu does not list them', none, async () => {
  const names = codeCommands('claude-code', 'session').map((c) => c.name)
  for (const n of ['color', 'focus', 'heapdump']) assert.ok(!names.includes(n), n)
})

p('SL06', 'GET /commands lists Claude Code\'s simplify skill and a repo .claude/commands file', HOLD, async (x) => {
  fs.mkdirSync(path.join(x.repo, '.claude', 'commands'), { recursive: true })
  fs.writeFileSync(path.join(x.repo, '.claude', 'commands', 'deploy.md'), '---\ndescription: Deploy to staging\n---\nDeploy it.\n')
  const list = (await x.json('/commands?repoId=r1')).commands as J[]
  assert.deepEqual(list.find((c) => c.name === 'deploy'), { name: 'deploy', desc: 'Deploy to staging', source: 'command', scope: 'repo' })
  assert.deepEqual(list.find((c) => c.name === 'simplify'), { name: 'simplify', desc: 'Simplify the code (skill)', source: 'builtin', scope: 'claude' })
})

// ============================== Surfaces ==============================

p('S00', 'an unknown message type and an unknown system subtype each become a note', () => [[init(), msg('mystery_event', { detail: 1 }), sys('brand_new_subtype', { detail: 2 }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.notes(id).length >= 3)
  assert.ok(x.notes(id).includes('Claude Code mystery_event: {"detail":1}'), x.notes(id).join('\n'))
  assert.ok(x.notes(id).includes('Claude Code system/brand_new_subtype: {"detail":2}'))
})

const gS01 = new Gate()
const delta = (text: string): SDKMessage => msg('stream_event', { parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
p('S01', 'stream_event text deltas reach codeBus as partial text, and the SSE route writes event: partial', () => [[init(), { wait: gS01.promise }, msg('stream_event', { parent_tool_use_id: null, event: { type: 'message_start' } }), delta('Hel'), delta('lo'), hold()]], async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.equal(x.opts(id).includePartialMessages, true)
  const seen: (string | null)[] = []
  const on = (sid: string, text: string | null) => { if (sid === id) seen.push(text) }
  codeBus.on('partial', on)
  process.env.BOATHOUSE_SSE_HEARTBEAT_MS = '20'
  const ac = new AbortController()
  const r = await x.http(`/sessions/${id}/events/stream`, { signal: ac.signal })
  assert.equal(r.status, 200)
  const reader = r.body!.getReader()
  let buf = ''
  const pump = (async () => { for (;;) { const c = await reader.read(); if (c.done) return; buf += new TextDecoder().decode(c.value) } })().catch(() => {})
  let t = 5_000_000
  clock.now = () => (t += 100) // the stream is throttled to one push per 80 ms
  try {
    gS01.open()
    await waitFor(() => seen.includes('Hello'))
    assert.deepEqual(seen, ['Hel', 'Hello'])
    await waitFor(() => /event: partial\ndata: \{"text":"Hello"\}/.test(buf))
  } finally { codeBus.off('partial', on); ac.abort(); await reader.cancel().catch(() => {}); await pump }
})

p('S02', 'assistant text becomes a text event and the session\'s last message', () => [[init(), say('Added GET /health with a test.'), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.evs(id).some((e) => e.kind === 'text'))
  assert.equal((x.evs(id).find((e) => e.kind === 'text') as { text: string }).text, 'Added GET /health with a test.')
  assert.equal(x.get(id).lastText, 'Added GET /health with a test.')
})

p('S03', 'a thinking block becomes a thinking event', () => [[init(), assistant({ type: 'thinking', thinking: 'The router is in src/app.ts; add the route there.' }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.evs(id).some((e) => e.kind === 'thinking'))
  assert.equal((x.evs(id).find((e) => e.kind === 'thinking') as { text: string }).text, 'The router is in src/app.ts; add the route there.')
})

p('S04', 'a tool_use block becomes a tool_use event, and a live terminal\'s PreToolUse hook records one too', () => [[init(), toolUse('tu-1', 'Bash', { command: 'ls' }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.evs(id).some((e) => e.kind === 'tool_use'))
  assert.deepEqual(x.evs(id).filter((e) => e.kind === 'tool_use').map((e) => [e.id, e.name, e.input]), [['tu-1', 'Bash', { command: 'ls' }]])
  assert.equal(x.get(id).step, 'Running ls')
  x.live(true)
  const t = await x.start({ prompt: 'Second' })
  x.pty().hook({ hook_event_name: 'SessionStart', source: 'startup', model: 'claude-opus-4' })
  x.pty().hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'pnpm test' }, tool_use_id: 'tu-9' })
  await waitFor(() => x.evs(t).some((e) => e.kind === 'tool_use'))
  assert.deepEqual(x.evs(t).filter((e) => e.kind === 'tool_use').map((e) => [e.id, e.name, e.input]), [['tu-9', 'Bash', { command: 'pnpm test' }]])
})

p('S05', 'a tool_result becomes a tool_result event, and a live terminal\'s PostToolUse hook records one too', () => [[init(), toolUse('tu-1', 'Bash', { command: 'ls' }), toolResult('tu-1', 'a.ts\nb.ts'), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.evs(id).some((e) => e.kind === 'tool_result'))
  assert.deepEqual(x.evs(id).filter((e) => e.kind === 'tool_result').map((e) => [e.toolUseId, e.tail, e.isError]), [['tu-1', 'a.ts\nb.ts', false]])
  x.live(true)
  const t = await x.start({ prompt: 'Second' })
  x.pty().hook({ hook_event_name: 'SessionStart', source: 'startup', model: 'claude-opus-4' })
  x.pty().hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'tu-9' })
  x.pty().hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'tu-9', tool_response: { stdout: 'c.ts', stderr: '' } })
  await waitFor(() => x.evs(t).some((e) => e.kind === 'tool_result'))
  assert.deepEqual(x.evs(t).filter((e) => e.kind === 'tool_result').map((e) => [e.toolUseId, e.tail, e.isError]), [['tu-9', 'c.ts', false]])
})

p('S06', 'an Edit call keeps its old and new text on the event (the diff\'s input)', () => [[init(), toolUse('ed-1', 'Edit', { file_path: 'src/app.ts', old_string: 'let port = 3000', new_string: 'const port = 3000' }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.evs(id).some((e) => e.kind === 'tool_use'))
  assert.deepEqual((x.evs(id).find((e) => e.kind === 'tool_use') as { input: unknown }).input, { file_path: 'src/app.ts', old_string: 'let port = 3000', new_string: 'const port = 3000' })
})

p('S07', 'edited files are listed on the session (from the edit input and from tool_use_result.filePath)', (repo) => [[init(), toolUse('ed-1', 'Edit', { file_path: path.join(repo, 'src', 'app.ts'), old_string: 'a', new_string: 'b' }), toolResult('ed-1', 'ok'), toolUse('rn-1', 'Bash', { command: 'git mv a.md README.md' }), toolResult('rn-1', 'ok', { structured: { filePath: path.join(repo, 'README.md') } }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).files.length >= 2)
  assert.deepEqual(x.get(id).files, ['src/app.ts', 'README.md'])
  assert.deepEqual((await x.json(`/sessions/${id}`)).files, ['src/app.ts', 'README.md'])
})

p('S08', 'a TodoWrite call keeps its todo list on the event', () => [[init(), toolUse('td-1', 'TodoWrite', { todos: [{ content: 'Add the route', status: 'in_progress', activeForm: 'Adding the route' }, { content: 'Write a test', status: 'pending', activeForm: 'Writing a test' }] }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.evs(id).some((e) => e.kind === 'tool_use'))
  assert.deepEqual((x.evs(id).find((e) => e.kind === 'tool_use') as { input: unknown }).input, { todos: [{ content: 'Add the route', status: 'in_progress', activeForm: 'Adding the route' }, { content: 'Write a test', status: 'pending', activeForm: 'Writing a test' }] })
})

p('S09', 'canUseTool turns a risky call into an approval card that GET /approval shows; the owner\'s deny goes back to Claude Code', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  const v = x.opts(id).canUseTool!('Bash', { command: 'git push --force' }, { signal: new AbortController().signal, suggestions: [], toolUseID: 'tu-1' } as never)
  await waitFor(() => !!x.get(id).waiting?.approvalId)
  assert.equal(x.get(id).state, 'waiting')
  const card = await x.json(`/sessions/${id}/approval`)
  assert.deepEqual([card.kind, card.approvalId, card.status], ['approval', x.get(id).waiting!.approvalId, 'pending'])
  assert.match(JSON.stringify(card), /git push --force/)
  x.ctx.approvals.resolve(x.get(id).waiting!.approvalId!, 'deny')
  assert.equal((await within(v))!.behavior, 'deny')
})

p('S10', 'AskUserQuestion waits as a question GET /question shows, and POST /question answers it', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  const qs = { questions: [{ question: 'Which database?', header: 'DB', multiSelect: false, options: [{ label: 'Postgres', description: '' }, { label: 'SQLite', description: '' }] }] }
  const v = x.opts(id).canUseTool!('AskUserQuestion', qs, { signal: new AbortController().signal, suggestions: [], toolUseID: 'tu-q' } as never)
  await waitFor(() => x.get(id).waiting?.kind === 'question')
  const card = await x.json(`/sessions/${id}/question`)
  assert.equal(card.entryId, x.get(id).waiting!.entryId)
  assert.equal(card.questions[0].question, 'Which database?')
  await x.json(`/sessions/${id}/question`, 'POST', { entryId: card.entryId, answers: JSON.stringify({ q1: { options: ['o2'] } }) })
  const r = await within(v) as { behavior: string; updatedInput?: { answers?: Record<string, string> } }
  assert.deepEqual([r.behavior, r.updatedInput?.answers], ['allow', { 'Which database?': 'SQLite' }])
})

p('S11', 'ExitPlanMode waits for the owner, and POST /plan accept lets the plan through', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  const plan = '1. add the route\n2. cover it with a test'
  const v = x.opts(id).canUseTool!('ExitPlanMode', { plan }, { signal: new AbortController().signal, suggestions: [], toolUseID: 'tu-p' } as never)
  await waitFor(() => x.get(id).waiting?.toolName === 'ExitPlanMode')
  await x.json(`/sessions/${id}/plan`, 'POST', { decision: 'accept', approvalId: x.get(id).waiting!.approvalId, plan })
  assert.deepEqual(await within(v), { behavior: 'allow', updatedInput: { plan } })
})

p('S12', 'a result\'s cost lands in costUsd, and so does a live terminal\'s StatusLine cost', () => [[init(), done({ cost: 0.42 }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).costUsd === 0.42)
  x.live(true)
  const t = await x.start({ prompt: 'Second' })
  x.pty().hook({ hook_event_name: 'StatusLine', status: { cost: { total_cost_usd: 0.73 } } })
  await waitFor(() => x.get(t).costUsd === 0.73)
})

p('S13', 'a result\'s modelUsage becomes the session\'s token totals', () => [[init(), done({ models: { 'claude-sonnet-4-5': usage(1000, 200, 300, 40) } }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).tokens.input === 1000)
  assert.deepEqual(x.get(id).tokens, { input: 1000, output: 200, cacheRead: 300, cacheWrite: 40 })
})

p('S14', 'context %: getContextUsage after a result, and the transcript\'s last usage at a live terminal\'s Stop', () => [[init(), done(), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => !!x.get(id).context)
  assert.deepEqual(x.get(id).context, { pct: 42, tokens: 84000, max: 200000, breakdown: [{ label: 'System prompt', tokens: 4000 }, { label: 'Messages', tokens: 80000 }, { label: 'Free space', tokens: 116000, kind: 'free' }] })
  assert.equal(calls(x.q(id), 'getContextUsage').length, 1)
  const tr = path.join(x.cfgDir, 'projects', 'p', 'tr.jsonl')
  fs.mkdirSync(path.dirname(tr), { recursive: true })
  fs.writeFileSync(tr, `${JSON.stringify({ type: 'assistant', message: { id: 'm1', usage: { input_tokens: 30000, output_tokens: 10, cache_read_input_tokens: 10000, cache_creation_input_tokens: 0 } } })}\n`)
  x.live(true)
  const t = await x.start({ prompt: 'Second' })
  x.pty().hook({ hook_event_name: 'SessionStart', source: 'startup', model: 'claude-opus-4' })
  x.pty().hook({ hook_event_name: 'Stop', transcript_path: tr, last_assistant_message: 'done' })
  await waitFor(() => !!x.get(t).context)
  assert.deepEqual(x.get(t).context, { pct: 20, tokens: 40000, max: 200000, cachedPct: 25 })
})

p('S15', 'a rejected rate_limit_event sets the session\'s rate limit', () => [[init(), msg('rate_limit_event', { rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1900000000 } }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => !!x.get(id).rateLimit)
  assert.deepEqual(x.get(id).rateLimit, { status: 'rejected', kind: 'five_hour', resetsAt: 1900000000000 })
  assert.equal(x.notes(id).some((t) => /usage limit/i.test(t)), false, 'the tab reads rateLimit, not a row')
})

p('S16', 'the owner\'s own statusLine command runs after a result and its output becomes s.statusLine', () => [[init(), done(), hold()]], async (x) => {
  fs.writeFileSync(path.join(x.cfgDir, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'my-status --short' } }))
  const ran: { cmd: string; input: J }[] = []
  statusEnv.run = async (cmd, input) => (ran.push({ cmd, input: JSON.parse(input) }), '\x1b[32mOpus\x1b[0m · ctx 12%\n')
  const id = await x.start()
  await waitFor(() => !!x.get(id).statusLine)
  assert.equal(x.get(id).statusLine, 'Opus · ctx 12%')
  assert.equal(ran[0]!.cmd, 'my-status --short')
  assert.equal(ran[0]!.input.session_id, 'sdk-1')
})

p('S17', 'a notification message is noted, and so is a live terminal\'s non-permission Notification hook', () => [[init(), sys('notification', { text: 'Build finished in the background' }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.notes(id).includes('Claude Code: Build finished in the background'))
  x.live(true)
  const t = await x.start({ prompt: 'Second' })
  x.pty().hook({ hook_event_name: 'SessionStart', source: 'startup', model: 'claude-opus-4' })
  x.pty().hook({ hook_event_name: 'Notification', notification_type: 'auth_success', message: 'Signed in to GitHub' })
  await waitFor(() => x.notes(t).includes('Claude Code: Signed in to GitHub'))
})

p('S18', 'a result error subtype fails the turn: the error is kept, noted, and the result row says failed', () => [[init(), done({ subtype: 'error_max_turns', errors: ['Reached the maximum number of turns'] }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle' && !!x.get(id).error)
  assert.equal(x.get(id).error, 'Reached the maximum number of turns')
  assert.equal(x.notes(id).some((t) => t.startsWith('Turn ended')), false, 'the error bar shows it, not a row')
  assert.equal((x.evs(id).find((e) => e.kind === 'result') as { failed?: boolean }).failed, true)
})

p('S19', 'api_retry gives a note and a step', () => [[init(), sys('api_retry', { attempt: 1, max_retries: 10, retry_delay_ms: 2000, error_status: 529 }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.notes(id).includes('API retry 1/10 after HTTP 529; next try in 2s'))
  assert.equal(x.get(id).step, 'Retrying the API (1/10)')
})

p('S20', 'task_notification gives a note and a finished entry in the task list', () => [[init(), sys('task_started', { task_id: 'b-1', description: 'npm run build', task_type: 'local_bash' }), sys('task_notification', { task_id: 'b-1', status: 'completed', summary: 'Build passed' }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).tasks?.[0]?.status === 'completed')
  assert.deepEqual(x.get(id).tasks!.map((t) => [t.id, t.description, t.status]), [['b-1', 'npm run build', 'completed']])
  assert.ok(x.notes(id).includes('Task completed: npm run build (Build passed)'), x.notes(id).join('\n'))
})

p('S21', 'a subagent\'s message (parent_tool_use_id) tags its events with the parent call and the agent', () => [[init(), toolUse('ag-1', 'Agent', { subagent_type: 'reviewer', description: 'Review the diff', prompt: 'Review' }), { ...(toolUse('rd-1', 'Read', { file_path: 'src/app.ts' }) as object), parent_tool_use_id: 'ag-1' } as unknown as SDKMessage, hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.evs(id).filter((e) => e.kind === 'tool_use').length === 2)
  const sub = x.evs(id).find((e) => e.kind === 'tool_use' && e.id === 'rd-1') as { parent?: string; agent?: string }
  assert.deepEqual([sub.parent, sub.agent], ['ag-1', 'reviewer'])
})

p('S22', 'tool_progress updates the step with the elapsed time', () => [[init(), toolUse('b-1', 'Bash', { command: 'pnpm test' }), progress('b-1', 'Bash', 7), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).step === 'Running pnpm test · 7s')
})

p('S23', 'system/init caps (tools, MCP servers) plus the models discovered from supportedModels', () => [[{ ...(init() as object), tools: ['Read', 'Edit', 'Bash'], mcp_servers: [{ name: 'github', status: 'connected' }], slash_commands: ['compact', 'context'] } as unknown as SDKMessage, hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => !!x.get(id).caps?.models?.length)
  const c = x.get(id).caps!
  assert.deepEqual(c.tools, ['Read', 'Edit', 'Bash'])
  assert.deepEqual(c.mcp, [{ name: 'github', status: 'connected', scope: 'user' }])
  assert.deepEqual(c.models!.map((m) => m.id), ['default', 'opus'])
  assert.equal(c.from, 'session')
})

const gS24 = new Gate()
/** A main-thread assistant message carrying real usage (what getContextUsage would be counting). */
const asstUsing = (model: string, u: Record<string, number>): SDKMessage => msg('assistant', { parent_tool_use_id: null, message: { id: `m-${model}`, type: 'message', role: 'assistant', model, content: [{ type: 'text', text: 'ok' }], stop_reason: null, usage: u } })
const mu = (window: number) => ({ ...usage(1, 1), contextWindow: window })
const gCtx = new Gate()
p('S24a', 'context from the stream when getContextUsage is gone: input + cache, its own model\'s window (1M), cached share', () => [[init(), asstUsing('claude-haiku-5-5', { input_tokens: 2, cache_read_input_tokens: 22_340, output_tokens: 4 }), done({ models: { 'claude-haiku-5-5': mu(1_000_000) } }), hold()]], async (x) => {
  fakeCtx.fail = true
  try {
    const id = await x.start()
    await waitFor(() => !!x.get(id).context)
    assert.deepEqual(x.get(id).context, { pct: 2, tokens: 22_342, max: 1_000_000, cachedPct: 100 })
  } finally { fakeCtx.fail = false }
})
p('S24b', 'after /model the window is the new model\'s (the old one is still in the cumulative modelUsage)', () => [[init(), asstUsing('claude-sonnet-4-5', { input_tokens: 40_000, output_tokens: 9 }), done({ models: { 'claude-opus-5-5': mu(1_000_000), 'claude-sonnet-4-5': mu(200_000) } }), hold()]], async (x) => {
  fakeCtx.fail = true
  try {
    const id = await x.start()
    await waitFor(() => !!x.get(id).context)
    assert.deepEqual(x.get(id).context, { pct: 20, tokens: 40_000, max: 200_000, cachedPct: 0 })
  } finally { fakeCtx.fail = false }
})
p('S24c', 'a compaction drops the old count for good: the next result counts from the post-compact tokens', () => [[init(), asstUsing('claude-sonnet-4-5', { input_tokens: 180_000 }), done({ models: { 'claude-sonnet-4-5': mu(200_000) } }), { wait: gCtx.promise }, sys('compact_boundary', { compact_metadata: { trigger: 'auto', pre_tokens: 180_000, post_tokens: 20_000 } }), done({ models: { 'claude-sonnet-4-5': mu(200_000) } }), hold()]], async (x) => {
  fakeCtx.fail = true
  try {
    const id = await x.start()
    await waitFor(() => x.get(id).context?.tokens === 180_000)
    gCtx.open()
    await waitFor(() => x.get(id).context?.tokens === 20_000)
    await new Promise((r) => setTimeout(r, 100)) // the second result must not bring 180000 back
    assert.equal(x.get(id).context?.tokens, 20_000)
  } finally { fakeCtx.fail = false }
})
p('S24d', 'the live terminal\'s Stop reads the transcript: its model\'s window, and a [1m] pick is 1M', () => [[init(), done(), hold()]], async (x) => {
  const tr = path.join(x.cfgDir, 'projects', 'p', 'tr2.jsonl')
  fs.mkdirSync(path.dirname(tr), { recursive: true })
  fs.writeFileSync(tr, `${JSON.stringify({ type: 'assistant', message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 100_000, output_tokens: 10, cache_read_input_tokens: 100_000, cache_creation_input_tokens: 0 } } })}\n`)
  x.live(true)
  const t = await x.start({ prompt: 'Terminal' })
  x.pty().hook({ hook_event_name: 'SessionStart', source: 'startup', model: 'claude-opus-5-5' })
  x.pty().hook({ hook_event_name: 'Stop', transcript_path: tr, last_assistant_message: 'done' })
  await waitFor(() => !!x.get(t).context)
  assert.deepEqual(x.get(t).context, { pct: 20, tokens: 200_000, max: 1_000_000, cachedPct: 50 })
})

p('S24', 'compact_boundary is noted and moves the context to the post-compact tokens', () => [[init(), done(), { wait: gS24.promise }, sys('compact_boundary', { compact_metadata: { trigger: 'auto', pre_tokens: 180000, post_tokens: 20000 } }), hold()]], async (x) => {
  try {
  const id = await x.start()
  await waitFor(() => !!x.get(id).context)
  fakeCtx.fail = true // the fake's fixed getContextUsage would answer after the boundary
  gS24.open()
  await waitFor(() => x.notes(id).includes('Conversation compacted (auto): 180000 → 20000 tokens'))
  assert.deepEqual(x.get(id).context, { pct: 10, tokens: 20000, max: 200000 })
  } finally { fakeCtx.fail = false }
})

p('S25', 'local slash-command output (a typed /context) is shown as the reply', () => [[init(), sys('local_command_output', { content: 'Context usage: 42% (84k / 200k)' }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.evs(id).some((e) => e.kind === 'text'))
  assert.equal((x.evs(id).find((e) => e.kind === 'text') as { text: string }).text, 'Context usage: 42% (84k / 200k)')
})

p('S26', 'prompt_suggestion sets s.suggestion, and cc.promptSuggestions turns them on', () => [[init(), msg('prompt_suggestion', { suggestion: 'Run the tests' }), hold()]], async (x) => {
  const id = await x.start({ cc: { promptSuggestions: true } })
  assert.equal(x.opts(id).promptSuggestions, true)
  await waitFor(() => x.get(id).suggestion === 'Run the tests')
})

p('S27', 'Claude Code\'s own permission_denied is noted', () => [[init(), sys('permission_denied', { tool_name: 'Bash', decision_reason: 'deny rule Bash(curl *)' }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.notes(id).includes('Claude Code denied Bash (deny rule Bash(curl *))'))
})

p('S28', 'model_refusal_fallback is noted', () => [[init(), sys('model_refusal_fallback', { direction: 'retry' }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.notes(id).includes('The model refused; Claude Code retried with the fallback model'))
})

p('S29', 'a live-terminal session runs in a pty and is marked pty', none, async (x) => {
  x.live(true)
  const id = await x.start()
  assert.equal(x.ptys.length, 1)
  assert.equal(x.get(id).pty, true)
  assert.equal((await x.json(`/sessions/${id}`)).pty, true)
})

p('S30', 'GET /sessions lists the session with its state', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  const list = (await x.json('/sessions')) as J[]
  assert.deepEqual(list.map((s) => [s.id, s.state, s.live, s.origin]), [[id, 'running', true, 'user']])
})

p('S31', 'an image block in a tool_result becomes the event\'s images, served by GET /tool-images/:name', () => [[init(), toolUse('sc-1', 'mcp__browser__screenshot', {}), msg('user', { parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'sc-1', is_error: false, content: [{ type: 'text', text: 'Screenshot taken' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') } }] }] } }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.evs(id).some((e) => e.kind === 'tool_result'))
  const ev = x.evs(id).find((e) => e.kind === 'tool_result') as { tail: string; images?: { id: string; kind: string; mime: string; size: number }[] }
  assert.equal(ev.tail, 'Screenshot taken')
  assert.deepEqual(ev.images!.map((i) => [i.kind, i.mime, i.size]), [['image', 'image/png', PNG.length]])
  const r = await x.http(`/sessions/${id}/tool-images/${ev.images![0]!.id}`)
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG)
})

p('S32', 'an MCP form elicitation shows on the session, and POST /elicit accept answers it with the content', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  const v = x.opts(id).onElicitation!({ serverName: 'jira', message: 'Which project?', mode: 'form', requestedSchema: { type: 'object', properties: { project: { type: 'string', title: 'Project' } }, required: ['project'] } } as never, { signal: new AbortController().signal, requestId: 'el-2' })
  await waitFor(() => !!x.get(id).elicit)
  const e = x.get(id).elicit!
  assert.deepEqual([e.server, e.mode, e.fields], ['jira', 'form', [{ name: 'project', label: 'Project', type: 'string', required: true }]])
  assert.equal((await x.http(`/sessions/${id}/elicit`, { method: 'POST', body: { id: e.id, action: 'accept', content: {} } })).status, 400) // a required field is missing
  await x.json(`/sessions/${id}/elicit`, 'POST', { id: e.id, action: 'accept', content: { project: 'WEB' } })
  assert.deepEqual(await within(v), { action: 'accept', content: { project: 'WEB' } })
  await waitFor(() => !x.get(id).elicit)
})

p('S33', 'an auth_status error is noted', () => [[init(), msg('auth_status', { isAuthenticating: false, output: [], error: 'OAuth token expired' }), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).notice?.text === 'Claude Code sign-in: OAuth token expired')
  assert.equal(x.notes(id).includes('Claude Code sign-in: OAuth token expired'), false)
})

p('S34', 'the live terminal\'s folder-trust prompt is detected before SessionStart: the session waits and says so', none, async (x) => {
  x.live(true)
  const id = await x.start()
  x.pty().out.write('\x1b[1mQuick safety check\x1b[0m: Is this a project you trust?\r\n ❯ No, exit\r\n   Yes, I trust this folder\r\n')
  await waitFor(() => x.get(id).state === 'waiting')
  assert.match(x.get(id).error!, /trust .*Yes, I trust this folder/)
  x.pty().hook({ hook_event_name: 'SessionStart', source: 'startup', model: 'claude-opus-4' })
  await waitFor(() => x.get(id).state === 'running' && !x.get(id).error)
})

p('S35', 'the session moves running, then idle at the turn\'s end, then stopped', () => [[init(), say('done'), done(), hold()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  await x.json(`/sessions/${id}/stop`, 'POST')
  assert.deepEqual(x.evs(id).flatMap((e) => (e.kind === 'status' ? [e.state] : [])), ['running', 'idle', 'stopped'])
})

// ============================== Controls ==============================

p('C01', 'permission mode default: the SDK path always starts in default, and the Ask setting maps the live terminal to --permission-mode default', HOLD, async (x) => {
  const id = await x.start()
  assert.equal(x.opts(id).permissionMode, 'default')
  const cfg = await x.json('/config')
  await x.json('/config', 'PUT', { ...cfg, permissions: { mode: 'ask', allowedTools: [], skipPermissions: false } })
  x.live(true)
  await x.start({ prompt: 'Second' })
  assert.ok(has(x.pty().argv, '--permission-mode', 'default'), x.pty().argv.join(' '))
})

p('C02', 'control acceptEdits calls setPermissionMode for the owner; the Bot\'s code_control may not', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.equal((await x.ctl(id, { op: 'mode', value: 'acceptEdits' })).status, 200)
  assert.deepEqual(calls(x.q(id), 'setPermissionMode'), [['acceptEdits']])
  const b = await x.bot({ prompt: 'Bot work' })
  await x.ready(b)
  await assert.rejects(x.call('code_control', { session: b, op: 'mode', value: 'acceptEdits' }), /Only the owner can let Claude Code accept edits/)
  assert.deepEqual(calls(x.q(b), 'setPermissionMode'), [])
  assert.match(await x.call('code_control', { session: b, op: 'mode', value: 'plan' }), /mode applied to/)
  assert.deepEqual(calls(x.q(b), 'setPermissionMode'), [['plan']])
  x.live(true) // the default Auto setting maps the live terminal to acceptEdits
  await x.start({ prompt: 'Third' })
  assert.ok(has(x.pty().argv, '--permission-mode', 'acceptEdits'), x.pty().argv.join(' '))
})

p('C03', 'cc.mode plan starts in plan mode on the SDK path and on the live terminal\'s argv', HOLD, async (x) => {
  const id = await x.start({ cc: { mode: 'plan' } })
  assert.equal(x.opts(id).permissionMode, 'plan')
  assert.ok(has(claudeArgs({ prompt: 'p', mode: 'ask', ccMode: 'plan' }), '--permission-mode', 'plan'))
  x.live(true)
  await x.start({ prompt: 'Second', cc: { mode: 'plan' } })
  assert.ok(has(x.pty().argv, '--permission-mode', 'plan'))
})

p('C04', 'bypassPermissions is refused by assertSafe, by the control route and by the start options', HOLD, async (x) => {
  assert.throws(() => assertSafe({ permissionMode: 'bypassPermissions' } as Options), /bypassPermissions is not allowed/)
  assert.throws(() => assertSafe({ allowDangerouslySkipPermissions: true } as Options), /allowDangerouslySkipPermissions/)
  const id = await x.start()
  await x.ready(id)
  assert.equal((await x.ctl(id, { op: 'mode', value: 'bypassPermissions' })).status, 400)
  assert.equal((await x.http('/sessions', { method: 'POST', body: { ...START, cc: { mode: 'bypassPermissions' } } })).status, 400)
  assert.deepEqual(calls(x.q(id), 'setPermissionMode'), [])
})

p('C05', 'cc.mode dontAsk starts in dontAsk; a live terminal cannot switch to it (409)', HOLD, async (x) => {
  const id = await x.start({ cc: { mode: 'dontAsk' } })
  assert.equal(x.opts(id).permissionMode, 'dontAsk')
  x.live(true)
  const t = await x.start({ prompt: 'Second' })
  assert.equal((await x.ctl(t, { op: 'mode', value: 'dontAsk' })).status, 409)
  assert.deepEqual(x.pty().writes, [])
})

p('C06', 'mode auto is refused like bypass (400)', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.equal((await x.ctl(id, { op: 'mode', value: 'auto' })).status, 400)
  assert.equal((await x.http('/sessions', { method: 'POST', body: { ...START, cc: { mode: 'auto' } } })).status, 400)
  assert.deepEqual(calls(x.q(id), 'setPermissionMode'), [])
})

p('C07', 'allowed tools: assertSafe refuses the SDK\'s allowedTools; config.permissions.allowedTools is the gate\'s own list', HOLD, async (x) => {
  assert.throws(() => assertSafe({ allowedTools: ['Read'] } as Options), /allowedTools is not allowed/)
  const cfg = await x.json('/config')
  await x.json('/config', 'PUT', { ...cfg, permissions: { mode: 'allowed', allowedTools: ['python3 gen.py'], skipPermissions: false } })
  assert.deepEqual((await x.json('/config')).permissions.allowedTools, ['python3 gen.py'])
  const id = await x.start()
  assert.ok(!('allowedTools' in x.opts(id)))
  const v = await within(x.opts(id).canUseTool!('Bash', { command: 'python3 gen.py' }, { signal: new AbortController().signal, suggestions: [], toolUseID: 'tu-a' } as never))
  assert.equal(v!.behavior, 'allow')
})

p('C08', 'cc.disallowedTools add to the fixed deny list on both paths', HOLD, async (x) => {
  const id = await x.start({ cc: { disallowedTools: ['Bash(rm *)'] } })
  assert.deepEqual(x.opts(id).disallowedTools, [...DENY_RULES, 'Bash(rm *)'])
  x.live(true)
  await x.start({ prompt: 'Second', cc: { disallowedTools: ['Bash(rm *)'] } })
  assert.deepEqual(x.pty().settings().permissions.deny, [...DENY_RULES, 'Bash(rm *)'])
})

p('C09', 'cc.tools sets the built-in tool set: options.tools, and --tools on the live terminal', HOLD, async (x) => {
  const id = await x.start({ cc: { tools: ['Read', 'Grep'] } })
  assert.deepEqual(x.opts(id).tools, ['Read', 'Grep'])
  x.live(true)
  await x.start({ prompt: 'Second', cc: { tools: ['Read', 'Grep'] } })
  assert.ok(has(x.pty().argv, '--tools', 'Read,Grep'))
})

p('C10', 'GET /start-engines lists Claude Code\'s models from discovery, and a session\'s caps list them', HOLD, async (x) => {
  const r = await x.json('/start-engines')
  const cc = r.engines.find((e: J) => e.id === 'claude-code')
  assert.equal(cc.ready, true)
  assert.deepEqual(cc.models.map((m: J) => m.id), ['default', 'opus'])
  const id = await x.start()
  await x.ready(id)
  assert.deepEqual((await x.json(`/sessions/${id}/caps`)).models.map((m: J) => [m.id, m.label]), [['default', 'Default'], ['opus', 'Opus']])
})

p('C11', 'cc.fallbackModel sets options.fallbackModel and --fallback-model on the live terminal', HOLD, async (x) => {
  const id = await x.start({ cc: { fallbackModel: 'sonnet' } })
  assert.equal(x.opts(id).fallbackModel, 'sonnet')
  x.live(true)
  await x.start({ prompt: 'Second', cc: { fallbackModel: 'sonnet' } })
  assert.ok(has(x.pty().argv, '--fallback-model', 'sonnet'))
})

p('C12', 'POST /model with an effort applies effortLevel to the live session', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  const r = await x.json(`/sessions/${id}/model`, 'POST', { effort: 'high' })
  assert.deepEqual([r.applied, r.effort], ['now', 'high'])
  assert.equal(x.get(id).effort, 'high')
  assert.deepEqual(x.q(id).flags, [{ effortLevel: 'high' }])
})

p('C13', 'cc.thinking sets options.thinking; control thinking calls setMaxThinkingTokens; a live terminal answers 409', HOLD, async (x) => {
  const id = await x.start({ cc: { thinking: { type: 'enabled', budgetTokens: 4096 } } })
  assert.deepEqual(x.opts(id).thinking, { type: 'enabled', budgetTokens: 4096 })
  await x.ready(id)
  assert.equal((await x.ctl(id, { op: 'thinking', value: 2048 })).status, 200)
  assert.deepEqual(calls(x.q(id), 'setMaxThinkingTokens'), [[2048]])
  x.live(true)
  const t = await x.start({ prompt: 'Second' })
  assert.equal((await x.ctl(t, { op: 'thinking', value: 2048 })).status, 409)
})

p('C14', 'cc.maxTurns sets options.maxTurns; on a live terminal the Stop that reaches the cap closes the session with a note', HOLD, async (x) => {
  const id = await x.start({ cc: { maxTurns: 3 } })
  assert.equal(x.opts(id).maxTurns, 3)
  x.live(true)
  const t = await x.start({ prompt: 'Second', cc: { maxTurns: 1 } })
  x.pty().hook({ hook_event_name: 'SessionStart', source: 'startup', model: 'claude-opus-4' })
  x.pty().hook({ hook_event_name: 'Stop', last_assistant_message: 'first turn done' })
  await waitFor(() => !x.get(t).live)
  assert.equal(x.get(t).state, 'idle')
  assert.ok(x.notes(t).includes('Reached the limit of 1 turns; Resume continues it'))
})

p('C15', 'an old cc.maxBudgetUsd is accepted and dropped: no process gets it, and a live terminal goes on whatever the StatusLine says it cost', HOLD, async (x) => {
  const cc = { maxBudgetUsd: 2, maxTurns: 9 } as never
  const id = await x.start({ cc })
  assert.equal('maxBudgetUsd' in x.opts(id), false)
  assert.deepEqual(x.get(id).cc, { maxTurns: 9 })
  x.live(true)
  const t = await x.start({ prompt: 'Second', cc })
  x.pty().hook({ hook_event_name: 'SessionStart', source: 'startup', model: 'claude-opus-4' })
  x.pty().hook({ hook_event_name: 'StatusLine', status: { cost: { total_cost_usd: 250 } } })
  x.pty().hook({ hook_event_name: 'Stop', last_assistant_message: 'spent it' })
  await waitFor(() => x.get(t).costUsd === 250)
  assert.equal(x.get(t).live, true)
  assert.notEqual(x.get(t).state, 'failed')
})

p('C16', 'an append system prompt is added to Claude Code\'s own preset', HOLD, async (x) => {
  const id = await x.start({ cc: { systemPrompt: { mode: 'append', text: 'Answer tersely.' } } })
  const sp = x.opts(id).systemPrompt as { type: string; preset: string; append: string }
  assert.deepEqual([sp.type, sp.preset], ['preset', 'claude_code'])
  assert.ok(sp.append.endsWith('\n\nAnswer tersely.'), sp.append)
})

p('C17', 'a replace system prompt is passed as the whole system prompt', HOLD, async (x) => {
  const id = await x.start({ cc: { systemPrompt: { mode: 'replace', text: 'You are a release engineer.' } } })
  assert.equal(x.opts(id).systemPrompt, 'You are a release engineer.')
})

p('C18', 'cc.settingSources replaces the setting sources', HOLD, async (x) => {
  const id = await x.start()
  assert.deepEqual(x.opts(id).settingSources, ['user', 'project', 'local'])
  const t = await x.start({ prompt: 'Second', cc: { settingSources: ['project'] } })
  assert.deepEqual(x.opts(t).settingSources, ['project'])
})

p('C19', 'GET /caps reports the MCP servers\' status as Claude Code sees it', HOLD, async (x) => {
  const id = await x.start()
  await x.ready(id)
  assert.deepEqual((await x.json(`/sessions/${id}/caps`)).mcp, [{ name: 'github', status: 'connected', scope: 'user' }])
  assert.ok(calls(x.q(id), 'mcpServerStatus').length >= 1)
})

p('C20', 'cc.mcpConfig and strictMcp: strictMcpConfig is on and the owner session\'s servers ride a 0600 --mcp-config file', HOLD, async (x) => {
  const f = path.join(x.cfgDir, 'team-mcp.json')
  fs.writeFileSync(f, JSON.stringify({ mcpServers: { 'team-db': { command: 'npx', args: ['db-mcp'], env: { DB_URL: 'postgres://x' } } } }))
  const id = await x.start({ cc: { mcpConfig: f, strictMcp: true } })
  const o = x.opts(id)
  assert.equal(o.strictMcpConfig, true)
  assert.equal(o.mcpServers, undefined, 'the servers (and their env) never ride argv')
  const file = (o.extraArgs as Record<string, string>)['mcp-config']!
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  const servers = (JSON.parse(fs.readFileSync(file, 'utf8')) as { mcpServers: Record<string, { env?: Record<string, string> }> }).mcpServers
  assert.deepEqual(servers['team-db']!.env, { DB_URL: 'postgres://x' }) // with the session's own Boathouse host beside it
})

p('C21', 'cc.settings passes the file\'s settings as an object; one that turns on bypassPermissions is refused', HOLD, async (x) => {
  const f = path.join(x.cfgDir, 'session-settings.json')
  fs.writeFileSync(f, JSON.stringify({ includeCoAuthoredBy: false, env: { LOG_LEVEL: 'debug' } }))
  const id = await x.start({ cc: { settings: f } })
  assert.deepEqual(x.opts(id).settings, { includeCoAuthoredBy: false, env: { LOG_LEVEL: 'debug' } })
  const bad = path.join(x.cfgDir, 'bypass.json')
  fs.writeFileSync(bad, JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' } }))
  const r = await x.http('/sessions', { method: 'POST', body: { ...START, cc: { settings: bad } } })
  assert.equal(r.status, 400)
  assert.match(((await r.json()) as { error: string }).error, /bypassPermissions/)
})

p('C22', 'cc.outputStyle lands in the session\'s settings', HOLD, async (x) => {
  const id = await x.start({ cc: { outputStyle: 'Explanatory' } })
  assert.deepEqual(x.opts(id).settings, { outputStyle: 'Explanatory' })
})

p('C24', 'cc.env reaches the session\'s env; a credential-like name is refused', HOLD, async (x) => {
  const id = await x.start({ cc: { env: { FOO_BAR: '1' } } })
  assert.equal((x.opts(id).env as Record<string, string>).FOO_BAR, '1')
  for (const k of ['GITHUB_TOKEN', 'ANTHROPIC_BASE_URL', 'PATH']) assert.equal((await x.http('/sessions', { method: 'POST', body: { ...START, cc: { env: { [k]: 'x' } } } })).status, 400, k)
})

p('C25', 'the session runs in the chosen folder (cwd)', HOLD, async (x) => {
  const id = await x.start({ workspace: 'current' })
  assert.equal(x.opts(id).cwd, x.repo)
  const t = await x.start({ prompt: 'In a worktree', workspace: 'new' })
  assert.equal(x.opts(t).cwd, x.get(t).cwd)
  assert.ok(x.get(t).cwd.startsWith(path.join(x.repo, '.claude', 'worktrees')), x.get(t).cwd)
})

p('C26', 'config cliPath round-trips through PUT /config and becomes pathToClaudeCodeExecutable', HOLD, async (x) => {
  const cfg = await x.json('/config')
  await x.json('/config', 'PUT', { ...cfg, cliPath: '/opt/claude/bin/claude' })
  assert.equal((await x.json('/config')).cliPath, '/opt/claude/bin/claude')
  runnerEnv.resolveCli = (o) => o // the real seam checks the file is executable
  const id = await x.start()
  assert.equal(x.opts(id).pathToClaudeCodeExecutable, '/opt/claude/bin/claude')
})

p('C27', 'auth is always the Claude login: an apiKey setting is coerced to cli, and the env carries no Anthropic key', HOLD, async (x) => {
  const cfg = await x.json('/config')
  await x.json('/config', 'PUT', { ...cfg, auth: 'apiKey' })
  assert.equal((await x.json('/config')).auth, 'cli')
  const prev = process.env.ANTHROPIC_API_KEY
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test-not-real'
  try {
    const id = await x.start()
    assert.equal((x.opts(id).env as Record<string, string | undefined>).ANTHROPIC_API_KEY, undefined)
  } finally { if (prev === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = prev }
})

p('C28', 'the permission prompt handler: canUseTool answers a rule-denied call on the SDK path; the live terminal\'s PermissionRequest hook asks the server', HOLD, async (x) => {
  const id = await x.start()
  const v = await within(x.opts(id).canUseTool!('Bash', { command: 'rm -rf ~' }, { signal: new AbortController().signal, suggestions: [], toolUseID: 'tu-r' } as never))
  assert.equal(v!.behavior, 'deny')
  assert.match(String((v as { message?: string }).message), /^Auto-denied: /)
  x.live(true)
  const t = await x.start({ prompt: 'Second' })
  const hook = (x.pty().settings().hooks.PermissionRequest![0] as { hooks: { command: string; timeout: number }[] }).hooks[0]!
  assert.match(hook.command, new RegExp(`http://127\\.0\\.0\\.1:${x.ctx.cfg.port}/claude-code-hook/${t}'; exit 0$`))
  assert.equal(hook.timeout, 86400)
})

p('C29', 'cc.debug sets debug and a debug file, and GET /debug-log reads it', HOLD, async (x) => {
  const id = await x.start({ cc: { debug: true } })
  const f = path.join(x.ctx.cfg.dataRoot, 'jobs', `claude-${id}.debug.log`)
  assert.deepEqual([x.opts(id).debug, x.opts(id).debugFile], [true, f])
  assert.deepEqual(await x.json(`/sessions/${id}/debug-log`), { text: '', on: true })
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, '[DEBUG] MCP server github connected\n')
  assert.deepEqual(await x.json(`/sessions/${id}/debug-log`), { text: '[DEBUG] MCP server github connected\n', on: true })
})

p('C30', 'cc.autocompact passes --autocompact, and control autocompact calls applyFlagSettings', HOLD, async (x) => {
  const id = await x.start({ cc: { autocompact: 'auto' } })
  assert.equal((x.opts(id).extraArgs as Record<string, string>).autocompact, 'auto')
  await x.ready(id)
  assert.equal((await x.ctl(id, { op: 'autocompact', value: true })).status, 200)
  assert.deepEqual(x.q(id).flags, [{ autoCompactEnabled: true }])
})

p('C30b', 'a default start leaves auto-compact to Claude Code; the owner\'s threshold reaches a start, and the start\'s own choice wins', HOLD, async (x) => {
  const flag = (id: string) => (x.opts(id).extraArgs as Record<string, string> | undefined)?.autocompact
  const a = await x.start()
  assert.equal(flag(a), undefined)
  assert.equal(x.get(a).cc?.autocompact, undefined)
  assert.doesNotMatch(JSON.stringify(x.opts(a).settings ?? {}), /compact/i) // nothing of ours turns it off either
  x.ctx.settings.put({ codeAutoCompact: 400_000 }, 'owner')
  assert.equal(flag(await x.start({ prompt: 'Second' })), '400000')
  assert.equal(flag(await x.start({ prompt: 'Third', cc: { autocompact: 'auto' } })), 'auto')
  x.ctx.settings.put({ codeAutoCompact: 0 }, 'owner')
  x.live(true)
  await x.start({ prompt: 'Fourth' })
  assert.ok(!x.pty().argv.includes('--autocompact'))
  const st = x.pty().settings() // its PreCompact/PostCompact hooks only report a compaction
  assert.equal(st.autoCompactEnabled, undefined)
  assert.equal(st.autoCompactWindow, undefined)
})

p('C31', 'cc.sandbox turns on the sandbox in the session\'s settings', HOLD, async (x) => {
  const id = await x.start({ cc: { sandbox: true } })
  assert.deepEqual(x.opts(id).settings, { sandbox: { enabled: true } })
})

p('C32', 'bare, restricted and safeMode pass their flags; bare forces the SDK path even with the live terminal on', HOLD, async (x) => {
  const id = await x.start({ cc: { bare: true, restricted: true, safeMode: true } })
  assert.deepEqual(x.opts(id).extraArgs, { 'replay-user-messages': null, bare: null, restricted: null, 'safe-mode': null })
  assert.ok(ccForcesSdk({ bare: true }))
  x.live(true)
  const t = await x.start({ prompt: 'Second', cc: { bare: true } })
  assert.equal(x.ptys.length, 0)
  assert.equal(x.get(t).pty, undefined)
  assert.deepEqual(x.opts(t).extraArgs, { 'replay-user-messages': null, bare: null })
})

p('C33', 'N/A (Boathouse needs persisted sessions to resume them): no-session-persistence and a fixed session id are never passed', none, async () => {
  for (const flag of ['no-session-persistence', 'session-id']) { assert.ok(!EXTRA_ARGS_OK.has(flag)); assert.throws(() => assertSafe({ extraArgs: { [flag]: null } } as Options), /is not one Tabs passes/) }
})

p('C34', 'N/A (scripting formats; Boathouse drives the SDK directly): output and input formats are never passed as flags', none, async () => {
  for (const flag of ['output-format', 'input-format', 'json-schema']) assert.throws(() => assertSafe({ extraArgs: { [flag]: 'json' } } as Options), /is not one Tabs passes/, flag)
})

p('C35', 'N/A (cache, accessibility and host flags do not apply to an embedded host): those flags are never passed', none, async () => {
  for (const flag of ['tmux', 'ax-screen-reader', 'betas', 'exclude-dynamic-system-prompt-sections']) assert.throws(() => assertSafe({ extraArgs: { [flag]: null } } as Options), /is not one Tabs passes/, flag)
})

p('C36', 'cc.disableSlashCommands passes --disable-slash-commands', HOLD, async (x) => {
  const id = await x.start({ cc: { disableSlashCommands: true } })
  assert.deepEqual(x.opts(id).extraArgs, { 'replay-user-messages': null, 'disable-slash-commands': null })
})

p('C37', 'cc.pluginDirs load local plugins for the session (and --plugin-dir on the live terminal)', HOLD, async (x) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-par-plugin-'))
  try {
    const id = await x.start({ cc: { pluginDirs: [dir] } })
    assert.deepEqual(x.opts(id).plugins, [{ type: 'local', path: dir }])
    assert.equal((await x.http('/sessions', { method: 'POST', body: { ...START, cc: { pluginDirs: [path.join(dir, 'missing')] } } })).status, 400)
    x.live(true)
    await x.start({ prompt: 'Second', cc: { pluginDirs: [dir] } })
    assert.ok(has(x.pty().argv, '--plugin-dir', dir))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

p('C38', 'cc.brief passes --brief, and a SendUserMessage call becomes a text event', () => [[init(), toolUse('su-1', 'SendUserMessage', { message: 'Halfway: the route is in, tests next.' }), hold()]], async (x) => {
  const id = await x.start({ cc: { brief: true } })
  assert.deepEqual(x.opts(id).extraArgs, { 'replay-user-messages': null, brief: null })
  await waitFor(() => x.evs(id).some((e) => e.kind === 'text'))
  assert.equal((x.evs(id).find((e) => e.kind === 'text') as { text: string }).text, 'Halfway: the route is in, tests next.')
  assert.ok(!x.evs(id).some((e) => e.kind === 'tool_use'))
})

p('C39', 'with config interactive on, the live terminal is used: a pty is spawned and no SDK query starts', none, async (x) => {
  x.live(true)
  const id = await x.start()
  assert.equal(x.ptys.length, 1)
  assert.equal(x.fakes.length, 0)
  assert.equal(x.get(id).pty, true)
  const a = x.pty().argv
  assert.ok(a.includes('--settings') && a.at(-1) === 'Add a health route' && a.at(-2) === '--')
})
