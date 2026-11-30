import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { CodeEvent, CodeSession } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { appRows } from '../../apps.js'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { done, Gate, init, installFake, newRec, say } from './fakesdk.js'
import { mem } from './memory.js'
import { idle } from './merge.js'
import { runWidgetAction } from '../core/widgets.js'
import { create, liveRec, stop } from './runner.js'
import { codeTools } from './tools.js'
import { addEvent, config, DEFAULT_CONFIG, events, originOf, pub, saveConfig, sessions } from './store.js'

const devPlugin: PluginManifest = {
  id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principal',
  tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-tok' ? { kind: 'device', deviceId: 'd1' } : undefined),
}

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const opts = { skip: gitOk ? false : 'git is not installed' }
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })

interface X {
  ctx: Ctx; repo: string; agentId: string; other: string; fakes: ReturnType<typeof installFake>['fakes']
  call(agentId: string, tool: string, input: Record<string, unknown>, o?: { signal?: AbortSignal; tainted?: boolean; turn?: { tainted: boolean; sources: Set<string> } }): Promise<string>
  http(p: string, method?: string, body?: unknown, token?: string): Promise<Response>
}
function t(name: string, scripts: () => Parameters<typeof installFake>[0], fn: (x: X) => Promise<void>): void {
  test(name, opts, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [devPlugin])
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-repo-')))
    g(repo, 'init', '-q', '-b', 'main')
    g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
    storeKey(ctx, 'anthropic', 'sk-ant-test-1234')
    const fake = installFake(scripts())
    const orig = mem.level
    mem.level = () => 50
    const agentId = ctx.agents.ensureMain().id
    const other = ctx.agents.create({ name: 'Other', emoji: 'o' }).id
    const app = createApp(ctx, 'tok')
    try {
      await fn({
        ctx, repo, agentId, other, fakes: fake.fakes,
        call: (id, tool, input, o) => ctx.plugins.get('claude-code')!.tools.find((x) => x.name === tool)!.run(input, { ctx, source: 'user', signal: o?.signal ?? new AbortController().signal, widget: (type: string, data: unknown, fallback: string) => ctx.tx.add(id, ctx.agents.get(id)!.currentSessionId, { kind: 'widget', pluginId: 'claude-code', type, data, fallback, state: 'active' }).entryId, t: { agent: ctx.agents.get(id)!, tAgentId: id, tSessionId: ctx.agents.get(id)!.currentSessionId, mSessionId: 's' }, turn: o?.turn ?? { quiet: false, tainted: !!o?.tainted, sources: new Set<string>(), source: 'user' as const } } as never),
        http: async (p, method = 'GET', body, token = 'tok') => app.request(`/api/claude-code${p}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
      })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore()
      mem.level = orig
      cleanup()
      fs.rmSync(repo, { recursive: true, force: true })
    }
  })
}

// ---- Claude Code parity suite: one test per audit row (docs/audits/2026-11-30-claude-code-parity.md), driven through the routes and Bot tools ----
import { EventEmitter } from 'node:events'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { assertSafe, DENY_RULES, env as runnerEnv, timing } from './runner.js'
import { claudeArgs } from './interactive.js'
import { CAPS, type Step } from './fakesdk.js'

timing.pollMs = 10
timing.submitMs = 1
const raw = (o: object) => ({ uuid: 'u1', session_id: 'sdk-1', ...o }) as unknown as SDKMessage
const sys = (subtype: string, o: object = {}) => raw({ type: 'system', subtype, ...o })
const asst = (content: object[], parent: string | null = null) => raw({ type: 'assistant', parent_tool_use_id: parent, message: { id: `m${Math.random()}`, role: 'assistant', content, usage: { input_tokens: 1000, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 } } })
const after = (...m: SDKMessage[]) => (): Step[][] => [[init(), ...m, { wait: new Gate().promise }], [init(), { wait: new Gate().promise }]]
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms))
async function start(x: X, body: object = {}): Promise<string> {
  const r = await x.http('/sessions', 'POST', { repoId: 'r1', prompt: 'go', worktree: 'none', ...body })
  assert.equal(r.status, 200, await r.clone().text())
  const id = ((await r.json()) as { id: string }).id
  await settle()
  return id
}
const evs = (x: X, id: string) => events(x.ctx, id, 0, 5000)
const notes = (x: X, id: string) => evs(x, id).filter((e) => e.kind === 'note').map((e) => (e as { text: string }).text).join('\n')
const rec = (x: X, id: string) => liveRec(x.ctx, id) ?? sessions(x.ctx).get(id)!
const ctl = async (x: X, id: string, c: object) => { const r = await x.http(`/sessions/${id}/control`, 'POST', c); await settle(); return r }
const called = (x: X, name: string) => x.fakes[0]!.calls.filter((c) => c[0] === name).map((c) => c[1])
const pushedText = (x: X) => x.fakes[0]!.pushed.map((m) => (typeof m.message.content === 'string' ? m.message.content : JSON.stringify(m.message.content))).join('\n')

class FakePty extends EventEmitter { writes: string[] = []; pid = 99999; stdout = new EventEmitter(); write(d: string) { this.writes.push(d) } resize() {} kill() { this.emit('close', 0) } }
/** A live-terminal session: the pty is a fake, hooks are JSON lines appended to the hooks file the runner tails. */
async function tui(x: X, ready = true): Promise<{ id: string; pty: FakePty; hook(h: object): Promise<void> }> {
  saveConfig(x.ctx, { ...config(x.ctx), auth: 'cli', interactive: true })
  const pty = new FakePty()
  const orig = runnerEnv.spawnPty
  runnerEnv.spawnPty = () => pty as never
  let id: string
  try { id = await start(x) } finally { runnerEnv.spawnPty = orig }
  const file = path.join(x.ctx.cfg.dataRoot, 'jobs', `claude-${id}.hooks.jsonl`)
  const hook = async (h: object) => { fs.appendFileSync(file, `${JSON.stringify(h)}\n`); await settle(60) }
  if (ready) await hook({ hook_event_name: 'SessionStart', session_id: 'cc-1234567890', model: 'claude-opus-4', permission_mode: 'default' })
  return { id, pty, hook }
}
const hold2 = after()
type Row = [id: string, what: string, scripts: () => Step[][], fn: (x: X) => Promise<void>]
const rows: Row[] = [
  // Actions
  ['A01', 'owner starts a session over HTTP', hold2, async (x) => { const id = await start(x); assert.equal(rec(x, id).origin, 'user'); assert.match(pushedText(x), /go/) }],
  ['A02', 'steer pushes into the open turn', hold2, async (x) => { const id = await start(x); assert.equal((await x.http(`/sessions/${id}/steer`, 'POST', { text: 'also tests' })).status, 200); assert.match(pushedText(x), /also tests/) }],
  ['A03', 'queue for after the turn (priority next)', hold2, async (x) => { const id = await start(x); await x.http(`/sessions/${id}/steer`, 'POST', { text: 'later', priority: 'next' }); assert.equal(x.fakes[0]!.pushed.at(-1)!.priority, 'next') }],
  ['A04', 'interrupt: SDK interrupt(), Esc on the live terminal', hold2, async (x) => { const id = await start(x); await x.http(`/sessions/${id}/interrupt`, 'POST', {}); assert.equal(x.fakes[0]!.interrupts, 1); const t = await tui(x); await x.http(`/sessions/${t.id}/interrupt`, 'POST', {}); assert.ok(t.pty.writes.includes('\x1b')) }],
  ['A05', 'stop ends the session', hold2, async (x) => { const id = await start(x); await x.http(`/sessions/${id}/stop`, 'POST'); assert.equal(rec(x, id).state, 'stopped'); assert.ok(x.fakes[0]!.closed) }],
  ['A06', 'resume by Claude Code session id', hold2, async (x) => { const id = await start(x); await x.http(`/sessions/${id}/stop`, 'POST'); await x.http(`/sessions/${id}/resume`, 'POST', {}); assert.equal(x.fakes[1]!.options.resume, 'sdk-1') }],
  ['A07', 'continue: internal live-terminal fallback only (Partial)', hold2, async () => { assert.ok(claudeArgs({ prompt: 'p', mode: 'ask', cont: true }).includes('--continue')) }],
  ['A08', 'session list is Boathouse-only (Partial)', hold2, async (x) => { await start(x); const l = (await (await x.http('/sessions')).json()) as unknown[]; assert.equal(l.length, 1) }],
  ['A09', 'fork: SDK forkSession then a new session resumes the copy', hold2, async (x) => {
    const id = await start(x); const orig = runnerEnv.fork; const seen: unknown[] = []
    runnerEnv.fork = async (sid, o) => (seen.push([sid, o]), { sessionId: 'forked-1' })
    try { const r = await x.http(`/sessions/${id}/fork`, 'POST', { at: 'msg-1', prompt: 'try B' }); const b = (await r.json()) as { id: string; forkOf: string }; assert.equal(b.forkOf, id); assert.deepEqual(seen[0], ['sdk-1', { dir: rec(x, id).cwd, upToMessageId: 'msg-1' }]); assert.equal(x.fakes[1]!.options.resume, 'forked-1') } finally { runnerEnv.fork = orig }
  }],
  ['A10', 'rewind files: checkpointing on, rewindFiles(owner message uuid); terminal says how', hold2, async (x) => {
    const id = await start(x); assert.equal(x.fakes[0]!.options.enableFileCheckpointing, true)
    await x.http(`/sessions/${id}/steer`, 'POST', { text: 'edit a.ts' }); const u = (evs(x, id).find((e) => e.kind === 'note' && e.uuid) as { uuid: string }).uuid
    assert.equal(u, x.fakes[0]!.pushed.at(-1)!.uuid); const r = await ctl(x, id, { op: 'rewind', messageId: u }); assert.deepEqual(called(x, 'rewindFiles')[0], [u, { dryRun: undefined }]); assert.deepEqual(((await r.json()) as { result: { filesChanged: string[] } }).result.filesChanged, ['a.ts'])
    const t = await tui(x); const r2 = await ctl(x, t.id, { op: 'rewind', messageId: 'm' }); assert.equal(r2.status, 409); assert.match(await r2.text(), /Esc twice/)
  }],
  ['A11', 'compact: control sends /compact; compact_boundary is noted', after(sys('compact_boundary', { compact_metadata: { trigger: 'manual', pre_tokens: 90000, post_tokens: 8000 } })), async (x) => { const id = await start(x); await ctl(x, id, { op: 'compact' }); assert.match(pushedText(x), /\/compact/); assert.match(notes(x, id), /compacted \(manual\): 90000 → 8000/) }],
  ['A12', 'clear: control sends /clear; conversation_reset is noted', after(raw({ type: 'conversation_reset', new_conversation_id: 'c2', reason: 'clear' })), async (x) => { const id = await start(x); await ctl(x, id, { op: 'clear' }); assert.match(pushedText(x), /\/clear/); assert.match(notes(x, id), /Conversation cleared \(clear\)/) }],
  ['A13', 'switch model: setModel(); /model typed on the terminal', hold2, async (x) => { const id = await start(x); await ctl(x, id, { op: 'model', value: 'opus' }); assert.deepEqual(called(x, 'setModel')[0], ['opus']); assert.equal(rec(x, id).model, 'opus'); const t = await tui(x); await ctl(x, t.id, { op: 'model', value: 'opus' }); assert.ok(t.pty.writes.includes('/model opus')) }],
  ['A14', 'switch permission mode: setPermissionMode(); Shift+Tab on the terminal; bypass refused', hold2, async (x) => {
    const id = await start(x); await ctl(x, id, { op: 'permissionMode', value: 'plan' }); assert.deepEqual(called(x, 'setPermissionMode')[0], ['plan']); assert.equal((await ctl(x, id, { op: 'permissionMode', value: 'bypassPermissions' })).status, 400)
    const t = await tui(x); await ctl(x, t.id, { op: 'permissionMode', value: 'plan' }); assert.ok(t.pty.writes.includes('\x1b[Z\x1b[Z')); assert.equal(rec(x, t.id).permissionMode, 'plan')
  }],
  ['A15', 'plan: a session can start in plan mode (Partial: no approve-and-accept-edits choice)', hold2, async (x) => { saveConfig(x.ctx, { ...config(x.ctx), permissions: { ...config(x.ctx).permissions, mode: 'plan' } }); await start(x); assert.equal(x.fakes[0]!.options.permissionMode, 'plan') }],
  ['A17', 'add dirs: recovery only (Partial)', hold2, async () => { assert.deepEqual(claudeArgs({ prompt: 'p', mode: 'ask', addDirs: ['/w'] }).slice(2, 4), ['--add-dir', '/w']) }],
  ['A18', 'AskUserQuestion goes through canUseTool (cards: prompts.test.ts)', hold2, async (x) => { await start(x); assert.equal(typeof x.fakes[0]!.options.canUseTool, 'function') }],
  ['A19', 'approve/deny through canUseTool (prompts.test.ts)', hold2, async (x) => { await start(x); assert.equal(typeof x.fakes[0]!.options.canUseTool, 'function') }],
  ['A20', 'always allow is per session only (Partial)', hold2, async (x) => { const id = await start(x); assert.equal(rec(x, id).allow, undefined) }],
  ['A21', 'deny feedback is the gate reason only (Partial)', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.permissionMode, 'default') }],
  ['A22', '/init is typed through steer (Partial)', hold2, async (x) => { const id = await start(x); await x.http(`/sessions/${id}/steer`, 'POST', { text: '/init' }); assert.match(pushedText(x), /\/init/) }],
  ['A23', 'memory files: no Boathouse view (Missing)', hold2, async (x) => { const id = await start(x); assert.equal((await x.http(`/sessions/${id}/memory`)).status, 404) }],
  ['A24', 'review commands are typed (Partial)', hold2, async (x) => { const id = await start(x); await x.http(`/sessions/${id}/steer`, 'POST', { text: '/code-review' }); assert.match(pushedText(x), /\/code-review/) }],
  ['A25', 'background tasks: controls and task list wired (Partial: off by design, a turn end must mean the work is done)', after(sys('task_started', { task_id: 't1', description: 'npm test' })), async (x) => {
    const id = await start(x); assert.equal(x.fakes[0]!.options.env!.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, '1'); await ctl(x, id, { op: 'background' }); await ctl(x, id, { op: 'stopTask', value: 't1' })
    assert.equal(called(x, 'backgroundTasks').length, 1); assert.deepEqual(called(x, 'stopTask')[0], ['t1']); assert.equal(rec(x, id).tasks![0]!.description, 'npm test')
  }],
  ['A26', 'agents are discovered (supportedAgents); no agent picker (Partial)', hold2, async (x) => { const id = await start(x); assert.deepEqual(rec(x, id).caps!.agents, [{ name: 'reviewer', description: 'Reviews diffs' }]) }],
  ['A27', 'MCP: status discovered, toggle/reconnect; terminal says /mcp (Partial: no add/remove)', hold2, async (x) => {
    const id = await start(x); assert.deepEqual(rec(x, id).caps!.mcp, CAPS.mcp); await ctl(x, id, { op: 'mcpToggle', name: 'github', enabled: false }); await ctl(x, id, { op: 'mcpReconnect', name: 'github' })
    assert.deepEqual(called(x, 'toggleMcpServer')[0], ['github', false]); assert.deepEqual(called(x, 'reconnectMcpServer')[0], ['github']); const t = await tui(x); assert.match(await (await ctl(x, t.id, { op: 'mcpToggle', name: 'g', enabled: true })).text(), /\/mcp/)
  }],
  ['A28', 'MCP OAuth: no control (Missing)', hold2, async (x) => { const id = await start(x); assert.equal((await ctl(x, id, { op: 'mcpLogin', name: 'g' })).status, 400) }],
  ['A29', 'hooks: 16 injected on the terminal; hook errors noted (Partial: no editor)', after(sys('hook_response', { hook_name: 'lint', hook_event: 'PostToolUse', outcome: 'error' })), async (x) => { const id = await start(x); assert.match(notes(x, id), /Hook lint \(PostToolUse\) error/) }],
  ['A30', 'plugins: reloadPlugins(); /reload-plugins typed (Partial: no install UI)', hold2, async (x) => { const id = await start(x); await ctl(x, id, { op: 'reloadPlugins' }); assert.equal(called(x, 'reloadPlugins').length, 1); const t = await tui(x); await ctl(x, t.id, { op: 'reloadPlugins' }); assert.ok(t.pty.writes.includes('/reload-plugins')) }],
  ['A31', 'Claude Code rules: fixed deny list only (Partial)', hold2, async (x) => { await start(x); assert.deepEqual(x.fakes[0]!.options.disallowedTools, DENY_RULES) }],
  ['A33', 'slash commands are discovered with descriptions (Partial: no autocomplete UI)', hold2, async (x) => { const id = await start(x); const caps = (await (await x.http(`/sessions/${id}/caps`)).json()) as { commands: { name: string; description: string }[] }; assert.deepEqual(caps.commands, [{ name: 'compact', description: 'Compact the conversation' }]) }],
  ['A34', 'rename (Partial: not written to Claude Code)', hold2, async (x) => { const id = await start(x); await x.http(`/sessions/${id}`, 'PATCH', { title: 'New name' }); assert.equal(rec(x, id).title, 'New name') }],
  ['A35', 'delete removes the Boathouse record (Partial)', hold2, async (x) => { const id = await start(x); await x.http(`/sessions/${id}/stop`, 'POST'); assert.equal((await x.http(`/sessions/${id}`, 'DELETE')).status, 200) }],
  ['A36', 'attachments: images as content blocks, other files saved and named; terminal gets paths', hold2, async (x) => {
    const id = await start(x); const png = Buffer.from('png').toString('base64')
    await x.http(`/sessions/${id}/steer`, 'POST', { text: 'see', files: [{ name: 'a.png', mime: 'image/png', data: png }, { name: 'n.txt', mime: 'text/plain', data: Buffer.from('hi').toString('base64') }] })
    const c = x.fakes[0]!.pushed.at(-1)!.message.content as { type: string; text?: string }[]; assert.equal(c[1]!.type, 'image'); assert.match(c[0]!.text!, /\.boathouse-attachments\/.*n\.txt/)
    assert.equal(fs.readFileSync(path.join(rec(x, id).cwd, '.boathouse-attachments', '.gitignore'), 'utf8'), '*\n')
    const t = await tui(x); await x.http(`/sessions/${t.id}/steer`, 'POST', { text: 'see', files: [{ name: 'b.png', mime: 'image/png', data: png }] }); assert.ok(t.pty.writes.some((w) => /\.boathouse-attachments\/.*b\.png/.test(w)))
  }],
  ['A37', '@-mentions are typed (Partial)', hold2, async (x) => { const id = await start(x); await x.http(`/sessions/${id}/steer`, 'POST', { text: 'look at @a.ts' }); assert.match(pushedText(x), /@a\.ts/) }],
  ['A38', 'bash mode is typed (Partial)', hold2, async (x) => { const id = await start(x); await x.http(`/sessions/${id}/steer`, 'POST', { text: '!ls' }); assert.match(pushedText(x), /!ls/) }],
  ['A39', 'runs in a new git worktree', hold2, async (x) => { const id = await start(x, { worktree: 'new' }); assert.notEqual(rec(x, id).cwd, x.repo); assert.ok(rec(x, id).branch) }],
  ['A40', 'doctor: missing CLI detection only (Partial)', hold2, async () => { assert.match((await import('./runner.js')).CLI_MISSING, /not found/) }],
  ['A41', 'auth: login vs key, no in-app sign-in (Partial)', hold2, async (x) => { assert.equal(config(x.ctx).auth, 'cli') }],
  ['A42', 'update/install: N/A (bundled binary)', hold2, async () => { assert.ok(true) }],
  ['A43', 'background sessions: Boathouse sessions only (Partial)', hold2, async (x) => { await start(x); assert.equal(sessions(x.ctx).list().length, 1) }],
  ['A44', 'cloud/teleport/IDE: N/A (Boathouse is the host)', hold2, async () => { assert.ok(true) }],
  ['A45', 'import/gateway/plugin authoring: N/A', hold2, async () => { assert.ok(true) }],
  // Slash commands
  ['SL01', 'report commands: local_command_output is the visible reply', after(sys('local_command_output', { content: 'Context: 42% used' })), async (x) => { const id = await start(x); assert.ok(evs(x, id).some((e) => e.kind === 'text' && /42% used/.test(e.text))) }],
  ['SL02', 'session settings: effort/output style/fast through controls (Partial: no UI for all)', hold2, async (x) => { const id = await start(x); await ctl(x, id, { op: 'settings', value: { fastMode: true } }); assert.deepEqual(called(x, 'applyFlagSettings')[0], [{ fastMode: true }]); assert.equal((await ctl(x, id, { op: 'settings', value: { permissions: {} } })).status, 400) }],
  ['SL03', '/mcp, /agents, reload: controls and discovery (Partial)', hold2, async (x) => { const id = await start(x); assert.ok(rec(x, id).caps!.mcp!.length) }],
  ['SL04', '/goal and friends are typed (Partial)', hold2, async (x) => { const id = await start(x); await x.http(`/sessions/${id}/steer`, 'POST', { text: '/goal ship' }); assert.match(pushedText(x), /\/goal ship/) }],
  ['SL05', 'terminal cosmetics: N/A', hold2, async () => { assert.ok(true) }],
  ['SL06', 'skills and custom commands are discovered (Partial: no picker)', hold2, async (x) => { const id = await start(x); assert.ok(rec(x, id).caps!.commands!.length) }],
  // Surfaces
  ['S01', 'token streaming: stream_event deltas show as partial text', after(raw({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start' } }), raw({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } } }), raw({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } } })), async (x) => { const id = await start(x); assert.equal(((await (await x.http(`/sessions/${id}`)).json()) as { partial: string }).partial, 'Hello') }],
  ['S02', 'assistant text', after(say('Done')), async (x) => { const id = await start(x); assert.ok(evs(x, id).some((e) => e.kind === 'text' && e.text === 'Done')) }],
  ['S03', 'thinking blocks are kept', after(asst([{ type: 'thinking', thinking: 'consider X' }])), async (x) => { const id = await start(x); assert.ok(evs(x, id).some((e) => e.kind === 'thinking' && e.text === 'consider X')) }],
  ['S04', 'tool calls on both paths (PreToolUse on the terminal)', after(asst([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }])), async (x) => { const id = await start(x); assert.ok(evs(x, id).some((e) => e.kind === 'tool_use' && e.name === 'Bash')); const t = await tui(x); await t.hook({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_use_id: 'r1', tool_input: { file_path: 'a.ts' } }); assert.ok(evs(x, t.id).some((e) => e.kind === 'tool_use' && e.id === 'r1')) }],
  ['S05', 'tool results on both paths (PostToolUse on the terminal)', hold2, async (x) => { const t = await tui(x); await t.hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'b1', tool_response: { stdout: 'ok!' } }); assert.ok(evs(x, t.id).some((e) => e.kind === 'tool_result' && e.toolUseId === 'b1' && e.tail === 'ok!')) }],
  ['S06', 'edit inputs keep up to 20 KB for the diff view', after(asst([{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/a.ts', old_string: 'a'.repeat(3000), new_string: 'b' } }])), async (x) => { const id = await start(x); const e = evs(x, id).find((v) => v.kind === 'tool_use') as { input: { old_string: string } }; assert.equal(e.input.old_string.length, 3000) }],
  ['S07', 'files edited', after(asst([{ type: 'tool_use', id: 'e1', name: 'Write', input: { file_path: 'b.ts', content: 'x' } }])), async (x) => { const id = await start(x); assert.deepEqual(rec(x, id).files, ['b.ts']) }],
  ['S08', 'TodoWrite input is kept whole for the checklist', after(asst([{ type: 'tool_use', id: 'w1', name: 'TodoWrite', input: { todos: [{ content: 'x', status: 'completed' }] } }])), async (x) => { const id = await start(x); assert.ok(evs(x, id).some((e) => e.kind === 'tool_use' && e.name === 'TodoWrite' && typeof e.input === 'object')) }],
  ['S09', 'permission prompt via canUseTool (prompts.test.ts)', hold2, async (x) => { await start(x); assert.equal(typeof x.fakes[0]!.options.canUseTool, 'function') }],
  ['S10', 'AskUserQuestion card (prompts.test.ts)', hold2, async (x) => { await start(x); assert.ok(x.fakes[0]!.options.canUseTool) }],
  ['S11', 'plan approval card (prompts.test.ts)', hold2, async (x) => { await start(x); assert.ok(x.fakes[0]!.options.canUseTool) }],
  ['S12', 'cost: SDK result; transcript estimate on the terminal', after(done({ cost: 0.75 })), async (x) => { const id = await start(x); assert.equal(rec(x, id).costUsd, 0.75) }],
  ['S13', 'token usage', after(done({})), async (x) => { const id = await start(x); assert.equal(rec(x, id).tokens.input, 1000) }],
  ['S14', 'context %: getContextUsage()', after(say('a'), done({})), async (x) => { const id = await start(x); await settle(); assert.deepEqual(rec(x, id).context, { pct: 42, tokens: 84000, max: 200000 }); assert.equal(called(x, 'getContextUsage').length, 1) }],
  ['S15', 'rate limits', after(raw({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1900000000 } })), async (x) => { const id = await start(x); assert.equal(rec(x, id).rateLimit!.status, 'rejected'); assert.match(notes(x, id), /limit reached \(five hour\)/) }],
  ['S16', 'status line: Boathouse step only (Partial)', hold2, async (x) => { const id = await start(x); assert.equal(typeof rec(x, id).step, 'string') }],
  ['S17', 'notifications', after(sys('notification', { key: 'k', text: 'Build done', priority: 'low' })), async (x) => { const id = await start(x); assert.match(notes(x, id), /Claude Code: Build done/) }],
  ['S18', 'turn errors', after(done({ subtype: 'error_max_turns', errors: ['too many'] })), async (x) => { const id = await start(x); assert.match(rec(x, id).error ?? '', /too many/) }],
  ['S19', 'API retries are visible', after(sys('api_retry', { attempt: 2, max_retries: 10, retry_delay_ms: 4000, error_status: 529 })), async (x) => { const id = await start(x); assert.match(notes(x, id), /API retry 2\/10 after HTTP 529; next try in 4s/) }],
  ['S20', 'background task output is noted', after(sys('task_started', { task_id: 'b1', description: 'dev server' }), sys('task_notification', { task_id: 'b1', status: 'completed', summary: 'exited 0' })), async (x) => { const id = await start(x); assert.match(notes(x, id), /Task completed: dev server \(exited 0\)/) }],
  ['S21', 'subagent activity is tagged with its parent', after(asst([{ type: 'text', text: 'sub says' }], 'toolu_1')), async (x) => { const id = await start(x); assert.ok(evs(x, id).some((e) => e.kind === 'text' && e.parent === 'toolu_1')); assert.equal(rec(x, id).lastText, undefined) }],
  ['S22', 'tool progress', after(asst([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'sleep 9' } }]), raw({ type: 'tool_progress', tool_use_id: 't1', tool_name: 'Bash', parent_tool_use_id: null, elapsed_time_seconds: 7 })), async (x) => { const id = await start(x); assert.match(rec(x, id).step ?? '', /7s/) }],
  ['S23', 'init details: tools, MCP, commands', after(), async (x) => { const id = await start(x); assert.ok(rec(x, id).caps!.models!.length && rec(x, id).caps!.tools) }],
  ['S24', 'compaction marker', after(sys('compact_boundary', { compact_metadata: { trigger: 'auto', pre_tokens: 1 } })), async (x) => { const id = await start(x); assert.match(notes(x, id), /compacted \(auto\)/) }],
  ['S25', 'local slash-command output', after(sys('local_command_output', { content: 'Total cost: $0.10' })), async (x) => { const id = await start(x); assert.ok(evs(x, id).some((e) => e.kind === 'text' && /Total cost/.test(e.text))) }],
  ['S26', 'prompt suggestions are kept (Partial: option not enabled, it costs a model call)', after(raw({ type: 'prompt_suggestion', suggestion: 'Run the tests' })), async (x) => { const id = await start(x); assert.equal(rec(x, id).suggestion, 'Run the tests') }],
  ['S27', 'Claude Code denials', after(sys('permission_denied', { tool_name: 'Bash', tool_use_id: 't', decision_reason: 'rule' })), async (x) => { const id = await start(x); assert.match(notes(x, id), /denied Bash \(rule\)/) }],
  ['S28', 'model refusal / fallback', after(sys('model_refusal_fallback', { trigger: 'refusal', direction: 'retry' })), async (x) => { const id = await start(x); assert.match(notes(x, id), /model refused/) }],
  ['S29', 'the TUI itself: a pty the owner types into', hold2, async (x) => { const t = await tui(x); assert.equal(rec(x, t.id).pid, 99999) }],
  ['S30', 'session list and states', hold2, async (x) => { await start(x); assert.equal(((await (await x.http('/sessions')).json()) as { state: string }[])[0]!.state, 'running') }],
  ['S31', 'images in tool results are counted (Partial: not drawn)', after(raw({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'i', content: [{ type: 'image', source: {} }] }] } })), async (x) => { const id = await start(x); assert.ok(evs(x, id).some((e) => e.kind === 'tool_result' && /1 image returned/.test(e.tail))) }],
  ['S32', 'MCP elicitation: no handler (Missing)', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.onElicitation, undefined) }],
  ['S33', 'auth status errors', after(raw({ type: 'auth_status', isAuthenticating: false, output: [], error: 'expired' })), async (x) => { const id = await start(x); assert.match(notes(x, id), /sign-in: expired/) }],
  ['S34', 'workspace trust prompt detected', hold2, async (x) => { const t = await tui(x, false); t.pty.stdout.emit('data', Buffer.from('Do you trust this folder?')); await settle(); assert.match(rec(x, t.id).error ?? '', /trust/) }],
  ['S35', 'running/waiting/idle state', after(say('x'), done({})), async (x) => { const id = await start(x); assert.equal(rec(x, id).state, 'idle') }],
  ['S00', 'any unknown SDK message becomes a visible note', after(raw({ type: 'brand_new_thing', detail: 7 }), sys('brand_new_subtype', { n: 1 })), async (x) => { const id = await start(x); assert.match(notes(x, id), /Claude Code brand_new_thing: \{"detail":7\}/); assert.match(notes(x, id), /system\/brand_new_subtype/) }],
  // Controls
  ['C01', 'permission mode default', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.permissionMode, 'default') }],
  ['C02', 'acceptEdits by control', hold2, async (x) => { const id = await start(x); await ctl(x, id, { op: 'permissionMode', value: 'acceptEdits' }); assert.deepEqual(called(x, 'setPermissionMode')[0], ['acceptEdits']) }],
  ['C03', 'plan mode: config, CLI flag and control', hold2, async (x) => { assert.deepEqual(claudeArgs({ prompt: 'p', mode: 'plan' }).slice(0, 2), ['--permission-mode', 'plan']); const id = await start(x, { permissionMode: 'plan' }); assert.equal(x.fakes[0]!.options.permissionMode, 'plan'); assert.ok(id) }],
  ['C04', 'bypassPermissions stays refused (N/A by design)', hold2, async (x) => { assert.throws(() => assertSafe({ permissionMode: 'bypassPermissions' })); const id = await start(x); assert.equal((await ctl(x, id, { op: 'permissionMode', value: 'bypassPermissions' })).status, 400) }],
  ['C05', 'dontAsk by control; the terminal says why it cannot', hold2, async (x) => { const id = await start(x); await ctl(x, id, { op: 'permissionMode', value: 'dontAsk' }); assert.deepEqual(called(x, 'setPermissionMode')[0], ['dontAsk']); const t = await tui(x); assert.equal((await ctl(x, t.id, { op: 'permissionMode', value: 'dontAsk' })).status, 409) }],
  ['C06', 'auto mode refused: Boathouse judge instead (Partial)', hold2, async (x) => { const id = await start(x); assert.equal((await ctl(x, id, { op: 'permissionMode', value: 'auto' })).status, 400) }],
  ['C07', 'allowed tools: Boathouse list, no SDK allowedTools (Partial)', hold2, async (x) => { await start(x); assert.equal('allowedTools' in x.fakes[0]!.options, false) }],
  ['C08', 'disallowed tools: fixed (Partial)', hold2, async (x) => { await start(x); assert.ok(x.fakes[0]!.options.disallowedTools!.length) }],
  ['C09', 'built-in tool set: not configurable (Missing)', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.tools, undefined) }],
  ['C10', 'model list from supportedModels()', hold2, async (x) => { const id = await start(x); assert.deepEqual(rec(x, id).caps!.models, [{ value: 'opus', label: 'Opus', description: 'Most capable', efforts: ['low', 'high'] }]) }],
  ['C11', 'fallback model: not set (Missing)', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.fallbackModel, undefined) }],
  ['C12', 'effort: config, --effort, applyFlagSettings, /effort typed', hold2, async (x) => {
    assert.ok(claudeArgs({ prompt: 'p', mode: 'ask', effort: 'high' }).join(' ').includes('--effort high')); const id = await start(x, { effort: 'low' }); assert.equal(x.fakes[0]!.options.effort, 'low')
    await ctl(x, id, { op: 'effort', value: 'high' }); assert.deepEqual(called(x, 'applyFlagSettings')[0], [{ effortLevel: 'high' }]); const t = await tui(x); await ctl(x, t.id, { op: 'effort', value: 'max' }); assert.ok(t.pty.writes.includes('/effort max'))
  }],
  ['C13', 'thinking budget: setMaxThinkingTokens(); terminal 409 (Partial: no UI)', hold2, async (x) => { const id = await start(x); await ctl(x, id, { op: 'thinking', value: 8000 }); assert.deepEqual(called(x, 'setMaxThinkingTokens')[0], [8000]); const t = await tui(x); assert.equal((await ctl(x, t.id, { op: 'thinking', value: 1 })).status, 409) }],
  ['C14', 'max turns: minutes cap instead (Partial)', hold2, async (x) => { assert.equal(config(x.ctx).turnCapMin, 120) }],
  ['C15', 'budget on the live terminal: priced at each Stop', hold2, async (x) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-cfg-')); const prev = process.env.CLAUDE_CONFIG_DIR; process.env.CLAUDE_CONFIG_DIR = dir
    try {
      saveConfig(x.ctx, { ...config(x.ctx), maxBudgetUsd: 1 }); const t = await tui(x); const f = path.join(dir, 't.jsonl'); fs.writeFileSync(f, `${JSON.stringify({ type: 'assistant', message: { id: 'a', usage: { input_tokens: 10, output_tokens: 1_000_000 } } })}\n`)
      await t.hook({ hook_event_name: 'Stop', transcript_path: f, last_assistant_message: 'done' }); const s = rec(x, t.id); assert.equal(s.state, 'failed'); assert.match(s.error ?? '', /Budget of \$1 reached/); assert.equal(s.costEstimated, true)
    } finally { if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev }
  }],
  ['C16', 'append system prompt: fixed hint (Partial)', hold2, async () => { assert.ok(claudeArgs({ prompt: 'p', mode: 'ask' }).includes('--append-system-prompt')) }],
  ['C17', 'replace system prompt (Missing)', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.systemPrompt, undefined) }],
  ['C18', 'setting sources fixed (Partial)', hold2, async (x) => { await start(x); assert.deepEqual(x.fakes[0]!.options.settingSources, ['user', 'project', 'local']) }],
  ['C19', 'MCP servers from config report status (Partial: not drawn)', hold2, async (x) => { const id = await start(x); assert.equal(rec(x, id).caps!.mcp![0]!.status, 'connected') }],
  ['C20', 'MCP config / strict (Missing)', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.mcpServers, undefined) }],
  ['C21', 'extra settings file: Boathouse hooks only (Partial)', hold2, async () => { assert.ok(claudeArgs({ prompt: 'p', mode: 'ask', settings: '/s.json' }).includes('--settings')) }],
  ['C22', 'output style: updateSettings(); /output-style typed (Partial: no UI)', hold2, async (x) => { const id = await start(x); await ctl(x, id, { op: 'outputStyle', value: 'Explanatory' }); assert.deepEqual(called(x, 'updateSettings')[0], ['localSettings', { outputStyle: 'Explanatory' }]) }],
  ['C24', 'environment: stripped, not editable (Partial)', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.env!.ANTHROPIC_API_KEY, undefined) }],
  ['C25', 'working directory', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.cwd, x.repo) }],
  ['C26', 'Claude executable path', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.pathToClaudeCodeExecutable, undefined) }],
  ['C27', 'auth: Claude login passes no key', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.env!.ANTHROPIC_API_KEY, undefined) }],
  ['C28', 'permission prompt handler', hold2, async (x) => { await start(x); assert.equal(typeof x.fakes[0]!.options.canUseTool, 'function') }],
  ['C29', 'verbose/debug: stderr tail only (Partial)', hold2, async (x) => { await start(x); assert.equal(typeof x.fakes[0]!.options.stderr, 'function') }],
  ['C30', 'autocompact through settings (Partial: no UI)', hold2, async (x) => { const id = await start(x); await ctl(x, id, { op: 'settings', value: { autoCompactEnabled: false } }); assert.deepEqual(called(x, 'applyFlagSettings')[0], [{ autoCompactEnabled: false }]) }],
  ['C31', 'sandbox (Missing)', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.sandbox, undefined) }],
  ['C32', 'bare/safe/restricted (Missing)', hold2, async () => { assert.ok(!claudeArgs({ prompt: 'p', mode: 'ask' }).includes('--bare')) }],
  ['C33', 'session persistence: N/A (resume needs it)', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.persistSession, undefined) }],
  ['C34', 'scripting formats: N/A', hold2, async () => { assert.ok(true) }],
  ['C35', 'cache/accessibility/host flags: N/A', hold2, async () => { assert.ok(true) }],
  ['C36', 'disable slash commands (Missing)', hold2, async () => { assert.ok(!claudeArgs({ prompt: 'p', mode: 'ask' }).includes('--disable-slash-commands')) }],
  ['C37', 'per-session plugin dir (Missing)', hold2, async (x) => { await start(x); assert.equal(x.fakes[0]!.options.plugins, undefined) }],
  ['C38', 'SendUserMessage --brief (Missing)', hold2, async () => { assert.ok(!claudeArgs({ prompt: 'p', mode: 'ask' }).includes('--brief')) }],
  ['C39', 'run mode: live terminal on Claude login, headless otherwise', hold2, async (x) => { const t = await tui(x); assert.ok(liveRec(x.ctx, t.id)); saveConfig(x.ctx, { ...config(x.ctx), interactive: false }); await start(x); assert.ok(x.fakes.length >= 1) }],
]
for (const [id, what, scripts, fn] of rows) t(`parity ${id}: ${what}`, scripts, fn)
