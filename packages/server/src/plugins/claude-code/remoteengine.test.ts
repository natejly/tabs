// Codex and Cursor on another paired computer: readiness, the start gates, what is spawned there (and what never is), restart handling.
// The stream is faked at the same seam remotespawn.test.ts uses (`remote.spawn`); the daemon's shell answers are stubbed on `bridge.request`. Nothing here touches a real `codex`, `cursor-agent`, ~/.codex or ~/.cursor.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TEST_BIN, TEST_HOME } from '../cursor-cli/cli.js'
import { PassThrough, Writable } from 'node:stream'
import { afterEach, test } from 'node:test'
import { Hono } from 'hono'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import type { RemoteProcess, RemoteSpawnOpts } from '../../bridge-spawn.js'
import { seal } from '../../secrets.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { deps as codexDeps } from '../codex-cli/query.js'
import '../codex-cli/index.js' // registers the codex engine
import { createProfile } from './profiles.js'
import { cursorQuery } from '../cursor-cli/query.js'
import { forgetRemoteFacts } from '../cursor-cli/remote.js'
import '../cursor-cli/index.js' // registers the cursor-cli engine
import { afterTheFact, pickEngine, registeredEngine } from './engines.js'
import claudeCode from './index.js'
import { setup } from './fakesdk.js'
import { mem } from './memory.js'
import { engineView, setClaudeCliState } from './ownerstart.js'
import { type PeerRow } from './peers.js'
import { remote } from './remotespawn.js'
import { remoteEnv, probeScript } from './remoteengine.js'
import { create, recoverSessions, stop } from './runner.js'
import { startEnginesRoutes, type StartEnginesRes } from './startengines.js'
import { sessions, type Rec } from './store.js'

const HOME = '/Users/tabs-remote-fixture'
const MAC = 'Nate MacBook Pro'
const CWD = `${HOME}/proj`
const HELP = ['Options:', '  -p, --print', '  --trust', '  --workspace <path>', '  --force', '  --mode <mode>', '  --resume [chatId]'].join('\n')

/** The process the daemon would run: a codex app-server that answers JSON-RPC, or a cursor-agent that prints what a test queues. */
class FakeProc extends EventEmitter {
  stdout = new PassThrough({ encoding: 'utf8' })
  killed: string[] = []
  writes: Record<string, any>[] = []
  ready = Promise.resolve({ pid: 4242 })
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  constructor(public rid: string, private answer?: (m: Record<string, any>, say: (o: unknown) => void) => void) { super() }
  stdin = new Writable({ decodeStrings: false, write: (chunk, _e, cb) => { for (const l of String(chunk).split('\n').filter(Boolean)) { const m = JSON.parse(l); this.writes.push(m); this.answer?.(m, (o) => this.stdout.write(JSON.stringify(o) + '\n')) } cb() } })
  say = (o: unknown): boolean => this.stdout.write(JSON.stringify(o) + '\n')
  kill = (sig: NodeJS.Signals): boolean => { if (this.signalCode) return false; this.killed.push(sig); this.signalCode = sig; setImmediate(() => this.emit('exit', null, sig)); return true }
  consumed(): void {}
  resize(): void {}
}

/** Codex's app-server, as far as boot needs it. */
const codexServer = (acct: 'apiKey' | 'chatgpt' | null = 'apiKey') => (m: Record<string, any>, say: (o: unknown) => void): void => {
  if (m.id === undefined) return
  const r = (result: unknown): void => say({ id: m.id, result })
  switch (m.method) {
    case 'initialize': return r({})
    case 'account/read': return r({ account: acct ? { type: acct } : null })
    case 'model/list': return r({ data: [] })
    case 'mcpServerStatus/list': return r({ data: [] })
    case 'thread/start': return r({ thread: { id: 'thread-1' }, activePermissionProfile: { id: 'boathouse' } })
    case 'turn/start': r({ turn: { id: 'turn-1' } }); return void say({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } })
    default: return r({})
  }
}

function world(have: { codex: boolean; cursor: boolean; grok?: boolean } = { codex: true, cursor: true }, acct: 'apiKey' | 'chatgpt' | null = 'apiKey') {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  setClaudeCliState(async () => true)
  setup(ctx, CWD, { repos: [{ id: 'r1', label: 'Repo', path: CWD, base: 'origin/main', machineId: 'mac' }] })
  ctx.bridge.hello('mac', { label: MAC, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }, platform: 'darwin' }, false)
  const cmds: string[] = []
  ctx.bridge.request = (async (f: RequestFrame, o?: { onFrame?: (r: ResponseFrame) => void }) => {
    const cmd = f.type === 'exec' ? f.command : ''
    cmds.push(cmd)
    const requestId = (f as { requestId: string }).requestId
    let out = '', code = 0
    if (/command -v codex/.test(cmd)) { if (have.codex) out = '/opt/homebrew/bin/codex'; else code = 1 }
    else if (/command -v cursor-agent/.test(cmd)) { if (have.cursor) out = `${HOME}/.local/bin/cursor-agent`; else code = 1 }
    else if (/command -v grok/.test(cmd)) { if (have.grok !== false) out = `${HOME}/.local/bin/grok`; else code = 1 }
    else if (/tabs-codex/.test(cmd) && /mkdir/.test(cmd)) out = `${HOME}\n${HOME}/.cache/tabs-codex/${/tabs-codex\/([\w-]+)/.exec(cmd)![1]}\n`
    else if (cmd === 'printf %s "$HOME"') out = HOME
    else if (/--help/.test(cmd)) out = HELP
    else if (/ models /.test(cmd)) out = 'auto - Auto (default)\nsonnet-4 - Claude 4 Sonnet\n'
    if (out) o?.onFrame?.({ type: 'client', requestId, stream: 'stdout', chunk: out } as ResponseFrame)
    return { type: 'control', requestId, event: 'exit', exitCode: code } as ResponseFrame
  }) as never
  const spawned: RemoteSpawnOpts[] = []
  const procs: FakeProc[] = []
  let next: ((p: FakeProc) => void) | undefined
  const orig = remote.spawn
  remote.spawn = ((_b: unknown, o: RemoteSpawnOpts) => {
    spawned.push(o)
    const p = new FakeProc(`rid-${spawned.length}`, o.command === 'codex' ? codexServer(acct) : undefined)
    procs.push(p)
    next?.(p)
    return p as unknown as RemoteProcess
  }) as never
  const origLevel = mem.level
  mem.level = () => 50
  const origStart = codexDeps.start
  codexDeps.start = (() => { throw new Error('the local codex must not start for a session on another computer') }) as never
  const prev = { OPENAI_API_KEY: process.env.OPENAI_API_KEY, CODEX_HOME: process.env.CODEX_HOME, CURSOR_API_KEY: process.env.CURSOR_API_KEY }
  Object.assign(process.env, { OPENAI_API_KEY: 'sk-server-secret', CODEX_HOME: '/srv/server-codex-home', CURSOR_API_KEY: 'cur-server-secret' })
  forgetRemoteFacts()
  return {
    ctx, cmds, spawned, procs, agentId: ctx.agents.ensureMain().id,
    onSpawn: (f: (p: FakeProc) => void) => void (next = f),
    async done() {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      remote.spawn = orig; mem.level = origLevel; codexDeps.start = origStart
      for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
      afterTheFact.needsHuman = undefined
      cleanup()
    },
  }
}
type W = ReturnType<typeof world>
const owner = (w: W, engine: 'codex' | 'cursor-cli' | 'grok', extra: Record<string, unknown> = {}) => create(w.ctx, { agentId: w.agentId, source: 'user', origin: 'user', repoId: 'r1', prompt: 'do it', machineId: 'mac', worktree: 'none', engine, ...extra }) as Promise<Rec>
const hasEnvLeak = (env: Record<string, string | undefined>): string[] => Object.keys(env).filter((k) => /^(PATH|USER|CODEX_HOME|OPENAI_.*|CODEX_API_KEY|CURSOR_.*|XDG_.*)$/.test(k) || /(KEY|TOKEN|SECRET)/i.test(k))

afterEach(() => { for (const e of ['codex', 'cursor-cli'] as const) registeredEngine(e)!.runsRemote = true })

test('the probe script is fixed text per binary name: no shell can be smuggled in', () => {
  assert.match(probeScript('codex'), /command -v codex$/)
  assert.throws(() => probeScript('codex; rm -rf ~'), /binary name/)
  assert.throws(() => probeScript('$(id)'), /binary name/)
})

test('remoteEnv: the engine\'s own scrub, then nothing of the server\'s, then that computer\'s HOME and TMPDIR', () => {
  const e = remoteEnv((b) => ({ ...b as Record<string, string>, HOME: '/srv/home', CODEX_HOME: '/srv/codex', OPENAI_API_KEY: 'k', CODEX_API_KEY: 'k', CURSOR_API_KEY: 'k', USER: 'srv', TMPDIR: '/srv/tmp', XDG_CONFIG_HOME: '/srv/c', MY_TOKEN: 't', GH_SECRET: 's', LANG: 'C' }), { home: HOME, tmp: `${HOME}/.cache/tabs-codex/s1` })
  assert.deepEqual(e, { LANG: 'C', HOME, TMPDIR: `${HOME}/.cache/tabs-codex/s1` })
  assert.deepEqual(remoteEnv((b) => b as Record<string, string>, { home: '/h' }), { HOME: '/h' }) // Cursor: HOME only
})

// ---- readiness ----
test('engineView on another computer: Codex and Cursor are ready when their CLI is there (one probe each, no sign-in probe); Claude Code needs none', async () => {
  const w = world()
  try {
    const before = w.cmds.length
    const cc = await engineView(w.ctx, 'claude-code', true, false, 'mac')
    assert.deepEqual([cc.ready, w.cmds.length], [true, before], 'no probe for Claude Code')
    const cx = await engineView(w.ctx, 'codex', true, false, 'mac')
    assert.deepEqual([cx.ready, cx.models], [true, [{ id: 'default', label: 'Default', isDefault: true }]])
    assert.match(cx.hint ?? '', /Nate MacBook Pro's own Codex sign-in/)
    assert.equal(cx.defaultWorkspace, 'current')
    const cu = await engineView(w.ctx, 'cursor-cli', true, false, 'mac')
    assert.deepEqual([cu.ready, cu.models], [true, [{ id: 'auto', label: 'Auto', isDefault: true }]])
    assert.deepEqual(w.cmds.slice(before).map((c) => /command -v (\S+)/.exec(c)![1]), ['codex', 'cursor-agent'])
    assert.ok(!w.cmds.some((c) => /login|status|app-server/.test(c)), 'nothing signs in or starts anything to check')
  } finally { await w.done() }
})

test('engineView on another computer: a missing CLI names the computer; a plugin that is off stays off; any other engine keeps the server-only hint', async () => {
  const w = world({ codex: false, cursor: false })
  try {
    const cx = await engineView(w.ctx, 'codex', true, false, 'mac')
    assert.equal(cx.ready, false)
    assert.match(cx.hint!, /Codex is not installed on Nate MacBook Pro\. .*brew install codex/)
    const cu = await engineView(w.ctx, 'cursor-cli', true, false, 'mac')
    assert.match(cu.hint!, /Cursor is not installed on Nate MacBook Pro\. .*curl https:\/\/cursor\.com\/install/)
    w.ctx.plugins.isOff = ((id: string) => id === 'codex-cli') as never
    const n = w.cmds.length
    const off = await engineView(w.ctx, 'codex', true, false, 'mac')
    assert.deepEqual([off.ready, /Codex is off/.test(off.hint!), w.cmds.length], [false, true, n], 'off is answered without asking the computer')
    registeredEngine('cursor-cli')!.runsRemote = false
    const other = await engineView(w.ctx, 'cursor-cli', true, false, 'mac')
    assert.deepEqual([other.ready, other.hint], [false, 'Cursor can only run on the server for now.'])
  } finally { await w.done() }
})

test('start-engines for another computer: its own server\'s list when linked, the daemon probe when not', async () => {
  const w = world()
  const realFetch = globalThis.fetch
  try {
    const app = new Hono()
    app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind: 'owner' }); await next() })
    startEnginesRoutes(app, w.ctx)
    const get = async (q: string) => (await (await app.request(`/api/claude-code/start-engines${q}`)).json()) as StartEnginesRes
    const probed = await get('?machineId=mac')
    assert.deepEqual(probed.engines.map((e) => [e.id, e.ready]), [['claude-code', true], ['codex', true], ['cursor-cli', true], ['grok', true], ['acp', false], ['cursor', false]])
    assert.ok(w.cmds.some((c) => /command -v codex/.test(c)))
    // linked: the peer's own list is what a start will run
    w.ctx.store<PeerRow>('claude_code_peers').put({ id: 'p1', name: 'mac-server', url: 'http://127.0.0.1:1', tokenSealed: seal(w.ctx.cfg.dataRoot, 'tok'), pairedAt: 1, machine: { id: 'mac', label: MAC, platform: 'darwin' }, bound: true })
    const urls: string[] = []
    const theirs = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, defaultWorkspace: 'current', models: [] }, { id: 'codex', label: 'Codex', ready: false, hint: 'their own hint', decides: false, defaultWorkspace: 'new', models: [] }]
    globalThis.fetch = (async (u: unknown) => { if (String(u).includes('/device-proof')) return new Response('Not Found', { status: 404 }); urls.push(String(u)); return new Response(JSON.stringify({ engines: theirs, at: 1, stale: false }), { status: 200 }) }) as typeof fetch
    const n = w.cmds.length
    const linked = await get('?machineId=mac')
    assert.deepEqual(linked.engines.map((e) => [e.id, e.ready, e.hint]), [['claude-code', true, undefined], ['codex', false, 'their own hint']])
    assert.ok(urls[0]!.endsWith('/api/claude-code/start-engines'))
    assert.equal(w.cmds.length, n, 'no daemon probe when the peer answered')
    // the peer cannot be reached: the daemon's view, not a hang
    globalThis.fetch = (async () => { throw new Error('connect ECONNREFUSED') }) as typeof fetch
    assert.equal((await get('?machineId=mac')).engines.find((e) => e.id === 'codex')!.ready, true)
  } finally { globalThis.fetch = realFetch; await w.done() }
})

// ---- create(): the owner's coding tab and a Bot's start ----
test('owner start: Codex runs on the computer through its daemon, with that computer\'s HOME and TMPDIR and nothing of the server\'s', async () => {
  const w = world()
  try {
    const rec = await owner(w, 'codex')
    assert.deepEqual([rec.remote, rec.machineId, rec.cwd, rec.engine], [true, 'mac', CWD, 'codex'])
    await waitFor(() => w.procs[0]?.writes.some((m) => m.method === 'turn/start') === true)
    const o = w.spawned[0]!
    assert.deepEqual([o.machineId, o.command, o.lookup, o.cwd, o.authorizedBy, o.replay], ['mac', 'codex', true, CWD, 'approval', false])
    assert.ok(o.args.includes('app-server'))
    assert.deepEqual(o.args.slice(0, 6), ['--disable', 'plugins', '--disable', 'apps', '--disable', 'hooks'], 'the isolation flags stay on')
    assert.equal(o.env.HOME, HOME)
    assert.notEqual(o.env.HOME, process.env.HOME)
    assert.equal(o.env.TMPDIR, `${HOME}/.cache/tabs-codex/${rec.id}`)
    assert.deepEqual(hasEnvLeak(o.env), [])
    assert.equal(o.env.OPENAI_API_KEY, undefined)
    assert.ok(w.cmds.some((c) => c.includes(`mkdir -p -m 700`) && c.includes(`/.cache/tabs-codex/${rec.id}`)), 'the private tmp is made on that computer')
    // the thread: the Tabs profile, deny list from the other computer's home, no server paths, no MCP servers of ours
    const t = w.procs[0]!.writes.find((m) => m.method === 'thread/start')!.params
    assert.equal(t.permissions, 'boathouse')
    assert.equal(t.approvalPolicy, 'untrusted')
    const fs = t.config.permissions.boathouse.filesystem as Record<string, string>
    assert.equal(fs[`${HOME}/.ssh`], 'none')
    assert.equal(fs[`${HOME}/.codex`], 'none')
    assert.deepEqual([fs[':project_roots'] !== undefined, fs[':tmpdir']], [true, 'write'])
    assert.ok(Object.keys(fs).every((k) => k.startsWith(':') || k.startsWith(HOME + '/')), `no server path in ${Object.keys(fs).join(', ')}`)
    assert.equal(t.config.mcp_servers, undefined)
    // what a restart needs, and nothing local
    assert.deepEqual(sessions(w.ctx).get(rec.id)!.remoteRun, { rid: 'rid-1', machineId: 'mac', off: 0 })
    assert.equal(sessions(w.ctx).get(rec.id)!.pid, undefined, 'a pid on another computer is never stored as a local one')
  } finally { await w.done() }
})

test('a Bot the owner is talking to starts Codex there too: a standing authorization, the same remote process', async () => {
  const w = world({ codex: true, cursor: true }, 'chatgpt') // a ChatGPT sign-in: attended only, and this start is attended
  try {
    const rec = await create(w.ctx, { agentId: w.agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'bot job', machineId: 'mac', worktree: 'none', engine: 'codex', confirm: true }) as Rec
    assert.deepEqual([rec.remote, rec.engine, rec.machineId], [true, 'codex', 'mac'])
    await waitFor(() => w.procs[0]?.writes.some((m) => m.method === 'turn/start') === true)
    assert.deepEqual([w.spawned[0]!.command, w.spawned[0]!.authorizedBy], ['codex', 'standing'])
    assert.equal(sessions(w.ctx).get(rec.id)!.state === 'failed', false)
  } finally { await w.done() }
})

test('attended-only is not weakened: an unattended source on a ChatGPT sign-in over there is refused by the engine itself', async () => {
  const w = world({ codex: true, cursor: true }, 'chatgpt')
  try {
    const rec = await create(w.ctx, { agentId: w.agentId, source: 'routine', origin: 'agent', repoId: 'r1', prompt: 'bg', machineId: 'mac', worktree: 'none', engine: 'codex', confirm: true }) as Rec
    await waitFor(() => sessions(w.ctx).get(rec.id)?.state === 'failed')
    assert.match(String(sessions(w.ctx).get(rec.id)!.error), /only runs attended chats/)
    assert.ok(!w.procs[0]!.writes.some((m) => m.method === 'thread/start' || m.method === 'turn/start'))
    assert.ok(w.procs[0]!.killed.includes('SIGKILL'), 'the remote process is stopped over the bridge')
  } finally { await w.done() }
})

test('signed out over there: the sentence says whose sign-in it is', async () => {
  const w = world({ codex: true, cursor: true }, null)
  try {
    const rec = await owner(w, 'codex')
    await waitFor(() => sessions(w.ctx).get(rec.id)?.state === 'failed')
    assert.match(String(sessions(w.ctx).get(rec.id)!.error), /Codex isn't signed in\. Run `codex login` in Terminal\..*Nate MacBook Pro/)
  } finally { await w.done() }
})

test('owner start: Cursor runs print mode there, flags from that computer\'s own help, HOME only, stdin closed', async () => {
  const w = world()
  try {
    const rec = await owner(w, 'cursor-cli')
    assert.deepEqual([rec.remote, rec.machineId, rec.engine], [true, 'mac', 'cursor-cli'])
    await waitFor(() => w.spawned.length === 1)
    const o = w.spawned[0]!
    assert.deepEqual([o.machineId, o.command, o.lookup, o.cwd, o.authorizedBy, o.replay], ['mac', 'cursor-agent', true, CWD, 'approval', false])
    assert.ok(o.args.includes('-p') && o.args.includes('--output-format') && o.args.includes('stream-json'))
    assert.ok(o.args.includes('--trust') && o.args.join(' ').includes(`--workspace ${CWD}`), 'flags the other computer\'s help lists')
    assert.deepEqual(o.env, { HOME })
    assert.equal(o.args.at(-1), 'do it')
    assert.ok(w.cmds.some((c) => /cursor-agent' --help/.test(c)) && w.cmds.some((c) => /cursor-agent' models/.test(c)), 'help and models asked of that computer, not read here')
    assert.deepEqual(sessions(w.ctx).get(rec.id)!.remoteRun, { rid: 'rid-1', machineId: 'mac', off: 0 })
  } finally { await w.done() }
})

test('owner start: Grok runs headless there (its own `grok`, HOME only, stdin closed, the prompt after `--`), models asked of that computer', async () => {
  const w = world()
  try {
    const rec = await owner(w, 'grok')
    assert.deepEqual([rec.remote, rec.machineId, rec.engine], [true, 'mac', 'grok'])
    await waitFor(() => w.spawned.length === 1)
    const o = w.spawned[0]!
    assert.deepEqual([o.machineId, o.command, o.lookup, o.cwd, o.authorizedBy, o.replay], ['mac', 'grok', true, CWD, 'approval', false])
    assert.deepEqual(o.args.slice(0, 3), ['-p', '--output-format', 'streaming-messages-json'])
    assert.ok(o.args.includes('--allow') && !o.args.includes('--always-approve') && !o.args.includes('--yolo'))
    assert.deepEqual(o.env, { HOME, GROK_DISABLE_AUTOUPDATER: '1' })
    assert.deepEqual(o.args.slice(-2), ['--', 'do it'])
    assert.ok(w.cmds.some((c) => /grok' models/.test(c)), 'models asked of that computer, not read here')
  } finally { await w.done() }
})

test('a Bot start of Cursor on the computer (attended: the owner is in the chat) uses a standing authorization', async () => {
  const w = world()
  try {
    const rec = await create(w.ctx, { agentId: w.agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'bot', machineId: 'mac', worktree: 'none', engine: 'cursor-cli', confirm: true }) as Rec
    await waitFor(() => w.spawned.length === 1)
    assert.deepEqual([rec.remote, w.spawned[0]!.command, w.spawned[0]!.authorizedBy], [true, 'cursor-agent', 'standing'])
  } finally { await w.done() }
})

test('the CLI is not on that computer: refused naming it, nothing is started and no record is left', async () => {
  const w = world({ codex: false, cursor: false })
  try {
    await assert.rejects(owner(w, 'codex'), /Codex is not installed on Nate MacBook Pro/)
    await assert.rejects(owner(w, 'cursor-cli'), /Cursor is not installed on Nate MacBook Pro/)
    assert.equal(w.spawned.length, 0)
    assert.equal(sessions(w.ctx).list().length, 0)
  } finally { await w.done() }
})

test('a plugin that is off is refused even when the CLI is there; an account and a new worktree stay server-only', async () => {
  const w = world()
  try {
    w.ctx.plugins.isOff = ((id: string) => id === 'codex-cli') as never
    await assert.rejects(owner(w, 'codex'), /Codex is off/)
    w.ctx.plugins.isOff = (() => false) as never
    const acct = createProfile(w.ctx, 'codex', 'Work')
    await assert.rejects(owner(w, 'codex', { profile: acct.id }), (e: Error & { status?: number }) => e.status === 400 && /account lives on this server.*own sign-in/.test(e.message))
    await assert.rejects(owner(w, 'codex', { worktree: 'new' }), /worktree is made on the server/)
    await assert.rejects(owner(w, 'cursor-cli', { scratch: true }), /scratch folder lives on the server/)
    assert.equal(w.spawned.length, 0)
  } finally { await w.done() }
})

test('an engine that cannot run there keeps the old refusal', async () => {
  const w = world()
  try {
    registeredEngine('codex')!.runsRemote = false
    await assert.rejects(owner(w, 'codex'), /Only Claude Code can run on Nate MacBook Pro for now/)
  } finally { await w.done() }
})

// ---- Cursor's tripwire and Stop, over the bridge ----
test('Cursor over the bridge: the tripwire still asks the policy and kills the REMOTE process, never a local pid', async () => {
  const w = world()
  const asked: [string, unknown][] = []
  afterTheFact.needsHuman = (_c, _r, name, input) => { asked.push([name, input]); return 'a force push or hard reset' }
  try {
    const rec = { id: 'cs-remote', agentId: w.agentId, cwd: CWD, engine: 'cursor-cli', remote: true, machineId: 'mac', source: 'user', origin: 'user', parent: { agentId: 'owner' } } as unknown as Rec
    w.onSpawn((p) => setImmediate(() => { p.say({ type: 'system', subtype: 'init', session_id: 'chat-1', cwd: CWD, model: 'Auto', permissionMode: 'default', apiKeySource: 'login' }); p.say({ type: 'tool_call', subtype: 'started', call_id: 'c1', tool_call: { shellToolCall: { args: { command: 'git push --force origin main' } } }, session_id: 'chat-1' }) }))
    const input = (async function* () { yield { type: 'user', message: { role: 'user', content: 'go' }, parent_tool_use_id: null } as never; await new Promise(() => {}) })()
    const q = cursorQuery(w.ctx, rec, { prompt: input, options: { cwd: CWD, env: {} } as never })
    let last: Record<string, any> = {}
    for (;;) { const r = await q.next(); if (r.done) break; last = r.value as Record<string, any>; if (last.type === 'result') break }
    assert.equal(last.subtype, 'error_during_execution')
    assert.match(String(last.errors[0]), /^Cursor stopped this turn: a force push or hard reset\.$/) // the long "may already have run" text goes to stderr; the result keeps one short line (the Mac app hides errors over 160 characters)
    assert.deepEqual(asked, [['Bash', { command: 'git push --force origin main' }]])
    assert.deepEqual(w.procs[0]!.killed.slice(0, 1), ['SIGKILL'], 'killed over the bridge')
    assert.equal(rec.pid, undefined)
    await waitFor(() => rec.remoteRun === undefined) // the process is over: nothing for a restart to stop
    await q.return?.()
  } finally { await w.done() }
})

// ---- restart ----
test('restart: a Codex session on another computer is not adopted as Claude, its daemon process is stopped, and a pid that happens to be alive here is never signalled', async () => {
  const w = world()
  const e = registeredEngine('codex')!
  const orig = { isProcess: e.isProcess, kill: e.kill }
  const killed: number[] = []
  const stops: [string, string][] = []
  e.isProcess = () => true // it would match, were it ours: the point is that it is not
  e.kill = (pid) => void killed.push(pid)
  w.ctx.bridge.stopSpawn = (m: string, r: string) => void stops.push([m, r])
  try {
    const me = w.agentId
    sessions(w.ctx).put({ id: 'far-codex', agentId: me, repoId: 'r1', cwd: CWD, title: 't', prompt: 'p', source: 'user', state: 'running', live: true, files: [], costUsd: 0, turns: 1, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1, engine: 'codex', remote: true, machineId: 'mac', sdkSessionId: 'thread-9', pid: process.pid, remoteRun: { rid: 'rid-9', machineId: 'mac', off: 0 } } as unknown as Rec)
    const out = recoverSessions(w.ctx)
    assert.equal(out.length, 1, 'settled like any cut-off session, not held for adoption')
    assert.deepEqual(stops, [['mac', 'rid-9']])
    assert.deepEqual(killed, [], 'no local kill')
    const s = sessions(w.ctx).get('far-codex')!
    assert.deepEqual([s.live, s.state, s.pid, s.remoteRun, s.sdkSessionId], [false, 'idle', undefined, undefined, 'thread-9'], 'Resume continues the stored thread')
    assert.equal(out[0]!.cut, true)
  } finally { Object.assign(e, orig); await w.done() }
})

// A Bot's own coding engine (Bot editor or the global default) is what a start that names none uses, on this server or on a paired computer.
test('a Bot set to Cursor starts cursor-agent on the paired computer when the start names no engine (standing authorization)', async () => {
  const w = world()
  try {
    w.ctx.agents.update(w.agentId, { codingEngine: 'cursor-cli' })
    const rec = await create(w.ctx, { agentId: w.agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'bot job', machineId: 'mac', worktree: 'none', confirm: true }) as Rec
    await waitFor(() => w.spawned.length === 1)
    assert.deepEqual([rec.remote, rec.engine, rec.machineId, w.spawned[0]!.command, w.spawned[0]!.authorizedBy], [true, 'cursor-cli', 'mac', 'cursor-agent', 'standing'])
  } finally { await w.done() }
})

test('a Bot set to Codex starts codex on the paired computer with no engine named; the owner coding with that Bot gets the same', async () => {
  const w = world()
  try {
    w.ctx.agents.update(w.agentId, { codingEngine: 'codex' })
    const bot = await create(w.ctx, { agentId: w.agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'bot job', machineId: 'mac', worktree: 'none', confirm: true }) as Rec
    await waitFor(() => w.spawned.length === 1)
    assert.deepEqual([bot.engine, w.spawned[0]!.command, w.spawned[0]!.authorizedBy], ['codex', 'codex', 'standing'])
    const mine = await create(w.ctx, { agentId: w.agentId, source: 'user', origin: 'user', repoId: 'r1', prompt: 'mine', machineId: 'mac', worktree: 'none' }) as Rec
    await waitFor(() => w.spawned.length === 2)
    assert.deepEqual([mine.engine, w.spawned[1]!.command, w.spawned[1]!.authorizedBy], ['codex', 'codex', 'approval'])
  } finally { await w.done() }
})

/** Hermetic Cursor: admit() resolves a cursor-agent binary, which this machine may lack. Point the test seams at the in-repo stand-in (never a real CLI, never a Cursor login). */
const FAKE_CURSOR = fileURLToPath(new URL('../cursor-cli/fakecursor.mjs', import.meta.url))
function withFakeCursor(): () => void {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fakecursor-home-'))
  const saved = [process.env[TEST_BIN], process.env[TEST_HOME]]
  process.env[TEST_BIN] = FAKE_CURSOR
  process.env[TEST_HOME] = home
  return () => {
    for (const [k, v] of [[TEST_BIN, saved[0]], [TEST_HOME, saved[1]]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    fs.rmSync(home, { recursive: true, force: true })
  }
}

test('a Bot with no coding engine set stays on Claude Code, here and away; pickEngine reads the Bot and ignores a local-only gate away', () => {
  const restore = withFakeCursor()
  const w = world()
  try {
    assert.equal(pickEngine(w.ctx, w.agentId, { remote: true }), 'claude-code')
    w.ctx.agents.update(w.agentId, { codingEngine: 'cursor-cli' })
    assert.equal(pickEngine(w.ctx, w.agentId), 'cursor-cli')
    assert.equal(pickEngine(w.ctx, w.agentId, { remote: true }), 'cursor-cli')
    w.ctx.agents.update(w.agentId, { codingEngine: '' as never })
    assert.equal(pickEngine(w.ctx, w.agentId), 'claude-code')
  } finally { void w.done(); restore() }
})

for (const source of ['routine', 'heartbeat', 'agent']) {
  test(`attended-only: a ${source} turn cannot start a Cursor session through the Bot's code start`, async () => {
    const restore = withFakeCursor()
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [claudeCode])
    try {
      const agentId = ctx.agents.ensureMain().id
      ctx.agents.update(agentId, { codingEngine: 'cursor-cli' })
      const tool = ctx.plugins.get('claude-code')!.tools.find((x) => x.name === 'code')!
      const agent = ctx.agents.get(agentId)!
      const tc = { ctx, source, signal: new AbortController().signal, t: { agent, tAgentId: agentId, tSessionId: agent.currentSessionId, mSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source } } as never
      await assert.rejects(Promise.resolve(tool.run({ action: 'start', prompt: 'do it' }, tc)), /only you can send it work/)
      assert.equal(sessions(ctx).list().length, 0)
    } finally { cleanup(); restore() }
  })
}
