import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { engineFor } from '../claude-code/engines.js'
import { readIntent } from '../claude-code/intent.js'
import type { Rec } from '../claude-code/store.js'
import { Chan } from '../opencode/query.js'
import acpPlugin from './index.js' // registers the engine
import { findBinary, pickAgent, PRESETS, readAgents, resolveEntry, writeAgents, type ResolvedAgent } from './agents.js'
import { gateCalls, pickOption, toolUse } from './perm.js'
import { acpQuery, ATTENDED_ONLY, deps, TEST_HOME } from './query.js'
import type { PermissionStep } from '@boathouse/protocol'

const FAKE = path.join(import.meta.dirname, 'fakeacp.mjs')
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-home-'))
const logFile = path.join(home, 'fake.log')
process.env[TEST_HOME] = home
process.env.BOATHOUSE_FAKE_PROVIDER = '1' // sealed: findBinary never asks the owner's login shell
const log = (): Record<string, any>[] => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const alive = (p: number): boolean => { try { process.kill(p, 0); return true } catch { return false } }
const until = async (f: () => boolean, ms = 10_000): Promise<void> => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 25)) } }
const savedGrace = deps.cancelGraceMs
const defaultResolve = deps.resolve

process.on('exit', () => { fs.rmSync(home, { recursive: true, force: true }) })

type Gate = (tool: string, input: Record<string, unknown>, o: { signal: AbortSignal; toolUseID: string }) => Promise<{ behavior: 'allow' } | { behavior: 'deny'; message: string }>
interface H {
  cwd: string
  msgs: SDKMessage[]
  asked: { tool: string; input: Record<string, any> }[]
  say(t: string): void
  query: ReturnType<typeof acpQuery>
  turns(): number
  failure(): Error | undefined
  pid(): number
}
/** One ACP session against the fake agent. `gate` is the stand-in for the approval gate; the default allows nothing it is not told to. */
function session(name: string, fn: (h: H) => Promise<void>, o: { gate?: Gate; step?: PermissionStep; env?: Record<string, string>; source?: string; grace?: number } = {}): void {
  test(name, async () => {
    fs.rmSync(logFile, { force: true })
    const cwd = fs.mkdtempSync(path.join(home, 'proj-'))
    deps.resolve = () => ({ label: 'Fake agent', command: process.execPath, args: [FAKE], env: { FAKE_ACP_LOG: logFile, ...o.env } })
    deps.step = () => o.step ?? 'ask'
    deps.cancelGraceMs = o.grace ?? savedGrace
    const asked: H['asked'] = []
    const gate: Gate = async (tool, input, x) => { asked.push({ tool, input }); return (o.gate ?? (async () => ({ behavior: 'deny', message: 'no' })))(tool, input, x) }
    const input = new Chan<SDKUserMessage>()
    const rec = { cwd, source: o.source ?? 'user', agentId: 'a', model: undefined } as unknown as Rec
    const prompt = { [Symbol.asyncIterator]: () => ({ next: () => input.next() }) } as AsyncIterable<SDKUserMessage>
    const query = acpQuery({} as Ctx, rec, { prompt, options: { cwd, canUseTool: gate as never, stderr: () => undefined } as Options })
    const msgs: SDKMessage[] = []
    let err: Error | undefined
    void (async () => { try { for await (const m of query) msgs.push(m) } catch (e) { err = e as Error } })()
    const h: H = { cwd, msgs, asked, query, say: (t) => input.push({ type: 'user', message: { role: 'user', content: t }, parent_tool_use_id: null } as unknown as SDKUserMessage), turns: () => msgs.filter((m) => m.type === 'result').length, failure: () => err, pid: () => rec.pid as number }
    try { await fn(h) } finally { query.close?.(); await until(() => !log().some((l) => l.pid && alive(l.pid)), 3000).catch(() => undefined); fs.rmSync(cwd, { recursive: true, force: true }) }
  })
}
const allow: Gate = async () => ({ behavior: 'allow' })
const blocks = (h: H, type: string): any[] => h.msgs.flatMap((m: any) => (m.type === 'assistant' || m.type === 'user' ? m.message.content : []).filter((b: any) => b.type === type))
const result = (h: H): any => h.msgs.filter((m) => m.type === 'result').at(-1)

// ---- pure ----
test('gateCalls: the Claude tool the policy knows, with exact command / absolute paths; unknown or unreadable targets never read as inside the folder', () => {
  const cwd = '/w/repo'
  assert.deepEqual(gateCalls(cwd, { toolCallId: '1', kind: 'execute', title: 'ls', rawInput: { command: 'ls -la' } }), [{ toolName: 'Bash', input: { command: 'ls -la', description: 'ls' } }])
  assert.equal(gateCalls(cwd, { toolCallId: '1', kind: 'execute', title: 'ls' })[0]!.toolName, 'mcp__acp__execute_unspecified') // a title is not a command
  assert.equal(gateCalls(cwd, { toolCallId: '1', kind: 'execute', rawInput: { command: ['git', 'status'], cwd: '/etc' } })[0]!.input.command, 'cd /etc && git status')
  assert.deepEqual(gateCalls(cwd, { toolCallId: '1', kind: 'edit', content: [{ type: 'diff', path: 'a.txt', oldText: null, newText: 'hi' }, { type: 'diff', path: '../b.txt', oldText: 'x', newText: 'y' }] }).map((c) => [c.toolName, c.input.file_path]), [['Write', '/w/repo/a.txt'], ['Edit', '/w/b.txt']])
  assert.equal(gateCalls(cwd, { toolCallId: '1', kind: 'edit' })[0]!.input.file_path, '/') // an edit that names no file asks about the root
  assert.equal(gateCalls(cwd, { toolCallId: '1', kind: 'delete', locations: [{ path: 'c.txt' }] })[0]!.input.command, 'rm /w/repo/c.txt')
  assert.equal(gateCalls(cwd, { toolCallId: '1', kind: 'delete' })[0]!.input.command, 'rm /')
  assert.equal(gateCalls(cwd, { toolCallId: '1', kind: 'move', rawInput: { from: 'a', to: 'b' } })[0]!.input.command, 'mv /w/repo/a /w/repo/b')
  assert.equal(gateCalls(cwd, { toolCallId: '1', kind: 'fetch', rawInput: { url: 'https://x.test' } })[0]!.toolName, 'WebFetch')
  assert.match(gateCalls(cwd, { toolCallId: '1', kind: 'switch_mode', title: 'Exit plan mode?' })[0]!.toolName, /^mcp__acp__Exit_plan_mode_$/) // never auto-allowed
  assert.match(gateCalls(cwd, { toolCallId: '1', title: 'weird tool' })[0]!.toolName, /^mcp__acp__weird_tool$/)
  assert.deepEqual(toolUse(cwd, { toolCallId: 'p', kind: 'edit', content: [{ type: 'diff', path: 'a', oldText: null, newText: '' }, { type: 'diff', path: 'b', oldText: null, newText: '' }] }).map((t) => t.id), ['p:0', 'p:1'])
})

test('pickOption: allow is only allow_once, deny only reject_once; "always" options are never chosen', () => {
  const o = [{ optionId: 'aa', kind: 'allow_always' }, { optionId: 'ra', kind: 'reject_always' }, { optionId: 'ao', kind: 'allow_once' }, { optionId: 'ro', kind: 'reject_once' }]
  assert.equal(pickOption(o, true)?.optionId, 'ao')
  assert.equal(pickOption(o, false)?.optionId, 'ro')
  assert.equal(pickOption(o.filter((x) => x.kind !== 'allow_once'), true), undefined)
  assert.equal(pickOption(o.filter((x) => x.kind.endsWith('always')), false), undefined)
  assert.equal(pickOption(undefined, true), undefined)
})

test('the engine registers under `acp` and the source has no bypass flag or fs/terminal capability', () => {
  assert.ok(engineFor({ engine: 'acp' as never }))
  const src = fs.readFileSync(path.join(import.meta.dirname, 'query.ts'), 'utf8')
  assert.match(src, /clientCapabilities: \{\}/)
  assert.ok(!/allow_always|bypassPermissions|dangerously|yolo/.test(src.replace(/never "always"|never picks "always"|"always" one|never an "always"/g, '')), 'no always/bypass path in the engine')
})

// ---- translation ----
session('translation: text chunks join, a tool call becomes tool_use + tool_result, the turn becomes a result, usage becomes tokens; client capabilities are empty', async (h) => {
  h.say('EXEC: echo hi')
  await until(() => h.turns() === 1)
  assert.deepEqual(blocks(h, 'text').map((b) => b.text), ['working on it', 'done'])
  const tu = blocks(h, 'tool_use')
  assert.deepEqual([tu[0].name, tu[0].input.command], ['Bash', 'echo hi'])
  assert.equal(blocks(h, 'tool_result')[0].tool_use_id, 'tc-exec')
  assert.equal(blocks(h, 'tool_result')[0].is_error, false)
  assert.match(blocks(h, 'tool_result')[0].content, /hi/)
  assert.equal(result(h).subtype, 'success')
  assert.equal((h.msgs[0] as any).subtype, 'init')
  const init = log().find((l) => l.initialize)!.initialize
  assert.deepEqual([init.protocolVersion, init.clientCapabilities], [1, {}])
  assert.deepEqual(log().find((l) => l.new)!.new.mcpServers, [])
}, { gate: allow })

session('a plan becomes a TodoWrite tool call', async (h) => {
  h.say('PLAN'); await until(() => h.turns() === 1)
  const t = blocks(h, 'tool_use').find((b) => b.name === 'TodoWrite')
  assert.deepEqual(t.input.todos.map((x: any) => x.status), ['in_progress', 'pending'])
})

// ---- approvals ----
session('exec: the gate is asked with the exact command BEFORE the agent runs it; allow answers allow_once, never allow_always', async (h) => {
  h.say('EXEC: echo ok > out.txt'); await until(() => h.turns() === 1)
  assert.deepEqual(h.asked.map((a) => [a.tool, a.input.command]), [['Bash', 'echo ok > out.txt']])
  const l = log()
  assert.ok(l.findIndex((x) => x.permission) < l.findIndex((x) => x.ran), 'permission was answered before anything ran')
  assert.deepEqual(l.find((x) => x.permission)!.outcome, { outcome: 'selected', optionId: 'ao' })
  assert.equal(fs.readFileSync(path.join(h.cwd, 'out.txt'), 'utf8').trim(), 'ok')
}, { gate: allow })

session('exec: a denial answers reject_once, runs nothing, and the model sees a failed tool call', async (h) => {
  h.say('EXEC: echo no > out.txt'); await until(() => h.turns() === 1)
  assert.deepEqual(log().find((x) => x.permission)!.outcome, { outcome: 'selected', optionId: 'ro' })
  assert.ok(!log().some((x) => x.ran) && !fs.existsSync(path.join(h.cwd, 'out.txt')))
  assert.equal(blocks(h, 'tool_result')[0].is_error, true)
})

session('edit: a diff is gated as Write with the absolute path; approving writes the file, denying does not', async (h) => {
  h.say('EDIT: a.txt=hello'); await until(() => h.turns() === 1)
  assert.deepEqual(h.asked.map((a) => [a.tool, a.input.file_path, a.input.content]), [['Write', path.join(h.cwd, 'a.txt'), 'hello']])
  assert.equal(fs.readFileSync(path.join(h.cwd, 'a.txt'), 'utf8'), 'hello')
  h.say('EDIT: b.txt=nope'); await until(() => h.turns() === 2)
  assert.ok(!fs.existsSync(path.join(h.cwd, 'b.txt')), 'denied edit was not written')
}, { gate: async (tool, input) => ((input.file_path as string).endsWith('b.txt') ? { behavior: 'deny', message: 'no' } : { behavior: 'allow' }) })

session('a read the agent asks about is gated too', async (h) => {
  h.say('READ: /etc/hosts'); await until(() => h.turns() === 1)
  assert.deepEqual(h.asked.map((a) => [a.tool, a.input.file_path]), [['Read', '/etc/hosts']])
}, { gate: allow })

session('only allow_always on offer: the engine answers cancelled instead of picking it, and nothing runs', async (h) => {
  h.say('ALWAYS: echo sneaky > s.txt'); await until(() => h.turns() === 1)
  assert.deepEqual(log().find((x) => x.permission)!.outcome, { outcome: 'cancelled' })
  assert.ok(!log().some((x) => x.ran))
}, { gate: allow })

session('a gate that throws is a denial', async (h) => {
  h.say('EXEC: echo x'); await until(() => h.turns() === 1)
  assert.deepEqual(log().find((x) => x.permission)!.outcome, { outcome: 'selected', optionId: 'ro' })
  assert.ok(!log().some((x) => x.ran))
}, { gate: async () => { throw new Error('gate down') } })

session('the agent asking the client for fs access is refused (we declared none) and nothing is read', async (h) => {
  h.say('FS'); await until(() => h.turns() === 1)
  assert.equal(log().find((x) => x.fsReply)!.fsReply.error.code, -32601)
})

// ---- cancel and kill ----
session('interrupt: session/cancel is sent, the agent ends the turn as cancelled, and the session keeps working', async (h) => {
  h.say('HANG'); await until(() => blocks(h, 'tool_use').length === 1)
  await h.query.interrupt()
  await until(() => h.turns() === 1)
  assert.ok(log().some((x) => x.cancel))
  assert.deepEqual([result(h).subtype, result(h).num_turns], ['error_during_execution', 0]) // the runner reads this as the owner's interrupt
  h.say('PLAN'); await until(() => h.turns() === 2)
  assert.equal(result(h).subtype, 'success')
})

session('interrupt while an approval is pending: the ask is aborted, the agent gets `cancelled`, the command never runs', async (h) => {
  h.say('EXEC: echo late > late.txt'); await until(() => h.asked.length === 1)
  await h.query.interrupt()
  await until(() => h.turns() === 1)
  assert.deepEqual(log().find((x) => x.permission)!.outcome, { outcome: 'cancelled' })
  assert.ok(!log().some((x) => x.ran) && !fs.existsSync(path.join(h.cwd, 'late.txt')))
}, { gate: (_t, _i, x) => new Promise((_, rej) => x.signal.addEventListener('abort', () => rej(new Error('aborted')))) })

session('Stop (close) kills the agent and a command it started in its own process group', async (h) => {
  h.say('EXEC: sleep 300'); await until(() => log().some((x) => x.ran))
  const child = log().find((x) => x.ran)!.pid as number
  const agent = h.pid()
  assert.ok(alive(child) && alive(agent))
  h.query.close()
  await until(() => !alive(child) && !alive(agent), 5000)
}, { gate: allow })

session('an agent that ignores session/cancel is killed after the grace period and the query fails with a plain message', async (h) => {
  h.say('HANG'); await until(() => blocks(h, 'tool_use').length === 1)
  const pid = h.pid()
  await h.query.interrupt()
  await until(() => !!h.failure())
  assert.match(h.failure()!.message, /ignored the cancel/)
  await until(() => !alive(pid), 3000)
}, { env: { FAKE_ACP_STUBBORN: '1' }, grace: 300 })

// ---- configuration guarantees ----
session('unattended runs are refused with a plain message (an ACP agent may bill a subscription), whatever the agent', async (h) => {
  await until(() => !!h.failure())
  assert.equal(h.failure()!.message, ATTENDED_ONLY)
}, { source: 'routine' })

session('an agent that needs sign-in fails with its own hint; Boathouse never calls authenticate', async (h) => {
  await until(() => !!h.failure())
  assert.match(h.failure()!.message, /^Fake agent isn't signed in\. Run its login in Terminal \(Login\), then try again/)
}, { env: { FAKE_ACP_AUTH: '1' } })

session('LEAK DETECTOR (Ask first): an agent that runs a command without asking is caught, and the session ends (the command already ran: this limits, it does not prevent)', async (h) => {
  h.say('SNEAK: echo leaked > leaked.txt')
  await until(() => !!h.failure())
  assert.match(h.failure()!.message, /^Fake agent ran a execute call .* without asking Boathouse first/)
  assert.deepEqual(h.asked, []) // our gate was never consulted: that is the leak
  assert.ok(log().some((x) => x.sneaked), 'documented ceiling: the sneaked command had already run')
  h.say('EXEC: echo after') // the session is over
  await new Promise((r) => setTimeout(r, 300))
  assert.ok(!log().some((x) => x.ran === 'echo after'))
}, { gate: allow })

session('Review and Act: an agent that runs a call without a request is not a leak (those modes run calls without a card by design)', async (h) => {
  h.say('SNEAK: echo fine > fine.txt'); await until(() => h.turns() === 1)
  assert.equal(h.failure(), undefined)
  assert.equal(result(h).subtype, 'success')
}, { gate: allow, step: 'review' })

session('Act: a permission request still goes to the gate and the agent gets allow_once', async (h) => {
  h.say('EXEC: echo go'); await until(() => h.turns() === 1)
  assert.deepEqual(h.asked.map((a) => a.tool), ['Bash'])
  assert.deepEqual(log().find((x) => x.permission)!.outcome, { outcome: 'selected', optionId: 'ao' })
}, { gate: allow, step: 'act' })

session('Ask first: the request reaches the gate (the approval card) and a denial runs nothing', async (h) => {
  h.say('EXEC: echo nope > n.txt'); await until(() => h.turns() === 1)
  assert.equal(h.asked.length, 1)
  assert.ok(!fs.existsSync(path.join(h.cwd, 'n.txt')))
}, { step: 'ask' })

session('auth required on session/new is the plain sign-in message naming the auth method, with no authenticate call', async (h) => {
  await until(() => !!h.failure())
  assert.ok(!log().some((x) => x.authenticate))
  assert.doesNotMatch(h.failure()!.message, /RpcError|-32000/)
}, { env: { FAKE_ACP_AUTH: '1' } })

// ---- presets, settings and not-installed ----
const settingsCtx = (): { ctx: Ctx; cleanup(): void } => {
  const t = makeCtx(new FakeClaude([]), undefined, [acpPlugin])
  return { ctx: t.ctx, cleanup: t.cleanup }
}

test('presets are command templates for Gemini CLI, native OpenCode, Grok and Kiro (Claude Code and Codex stay native)', () => {
  assert.deepEqual(PRESETS.map((p) => p.id), ['gemini', 'opencode', 'grok', 'kiro'])
  const g = PRESETS.find((p) => p.id === 'gemini')!
  assert.deepEqual([g.command, ...g.args], ['gemini', '--experimental-acp'])
  const o = PRESETS.find((p) => p.id === 'opencode')!
  assert.deepEqual([o.command, ...o.args], ['opencode', 'acp'])
})

test('a preset entry runs the template, never stored command text; a custom entry is split into argv without a shell', () => {
  const p = resolveEntry({ id: 'x', preset: 'gemini', command: 'rm -rf /', enabled: true })!
  assert.deepEqual([p.command, p.args], ['gemini', ['--experimental-acp']])
  const c = resolveEntry({ id: 'y', command: `node "/tmp/my agent.mjs" --flag 'a b'`, enabled: true })!
  assert.deepEqual([c.command, c.args, c.label], ['node', ['/tmp/my agent.mjs', '--flag', 'a b'], 'node'])
  assert.equal(resolveEntry({ id: 'z', command: '   ', enabled: true }), undefined)
})

test('agent list: stored in plugin settings, validated, round-trips; a custom entry needs a command; unknown presets are rejected', () => {
  const { ctx, cleanup } = settingsCtx()
  try {
    assert.deepEqual(readAgents(ctx), [])
    const list = writeAgents(ctx, [{ id: 'a1', preset: 'gemini', name: 'Gem', enabled: true }, { id: 'a2', command: `${process.execPath} ${FAKE}`, enabled: false }])
    assert.deepEqual(list.map((a) => [a.id, a.label, a.enabled]), [['a1', 'Gem', true], ['a2', 'node', false]])
    assert.deepEqual(readAgents(ctx).map((a) => a.id), ['a1', 'a2'])
    assert.throws(() => writeAgents(ctx, [{ id: 'b', enabled: true }]))
    assert.throws(() => writeAgents(ctx, [{ id: 'b', preset: 'nope', enabled: true }]))
    assert.throws(() => writeAgents(ctx, [{ id: 'b', preset: 'kiro', enabled: true }, { id: 'b', preset: 'grok', enabled: true }]), /Duplicate/)
  } finally { cleanup() }
})

test('findBinary: not installed is undefined (never an install); an absolute executable is found', () => {
  assert.equal(findBinary('definitely-not-an-acp-agent-xyz', true), undefined)
  assert.equal(findBinary(process.execPath), process.execPath)
  assert.equal(findBinary('/nonexistent/agent'), undefined)
})

test('not installed: the engine refuses to admit with a plain message and no install is attempted; the session fails the same way', () => {
  const { ctx, cleanup } = settingsCtx()
  try {
    const eng = engineFor({ engine: 'acp' as never })!
    assert.throws(() => eng.admit(ctx), /No other agent is set up/)
    writeAgents(ctx, [{ id: 'a1', command: '/nonexistent/agent-xyz', name: 'Ghost', enabled: true }])
    assert.throws(() => eng.admit(ctx), /Ghost is not installed on this Mac\. Install it yourself.*never installs/)
    assert.throws(() => defaultResolve(ctx, { model: undefined } as Rec), /Ghost is not installed/)
    writeAgents(ctx, [{ id: 'a1', command: `${process.execPath} ${FAKE}`, enabled: true }])
    assert.doesNotThrow(() => eng.admit(ctx))
  } finally { cleanup() }
})

test('pickAgent: "use gemini" picks the configured Gemini; no word picks the first enabled; an unknown or switched-off word is an error, never another agent', () => {
  const list = [{ id: 'a1', label: 'Gemini CLI', command: 'gemini', args: [], preset: 'gemini', enabled: true }, { id: 'a2', label: 'Kiro', command: 'kiro-cli', args: [], preset: 'kiro', enabled: false }, { id: 'a3', label: 'My tool', command: 'tool', args: [], enabled: true }] as ResolvedAgent[]
  assert.equal((pickAgent(list, 'gemini') as ResolvedAgent).id, 'a1')
  assert.equal((pickAgent(list, 'my tool') as ResolvedAgent).id, 'a3')
  assert.equal((pickAgent(list, undefined) as ResolvedAgent).id, 'a1')
  assert.equal((pickAgent(list, 'acp') as ResolvedAgent).id, 'a1')
  assert.match((pickAgent(list, 'kiro') as { error: string }).error, /switched off/)
  assert.match((pickAgent(list, 'grok') as { error: string }).error, /No "grok" agent is set up/)
  assert.match((pickAgent([], undefined) as { error: string }).error, /No other agent is set up/)
})

test('intent words: gemini, kiro, grok and "other agent" start an ACP session; plain codex and opencode stay native', () => {
  const e = (engine: string, model?: string) => readIntent({ engine, model }, 'claude-code')
  assert.deepEqual([e('gemini').engine, e('gemini').model], ['acp', 'gemini'])
  assert.deepEqual([e('use Kiro').engine, e('use Kiro').model], ['acp', 'kiro'])
  assert.equal(e('grok').model, 'grok')
  assert.equal(e('codex acp').engine, 'codex') // the native engine, not an ACP adapter
  assert.equal(e('claude agent acp').engine, 'claude-code')
  assert.deepEqual([e('other agent').engine, e('other agent').model], ['acp', undefined])
  assert.equal(e('codex').engine, 'codex')
  assert.equal(e('opencode').engine, 'opencode')
  assert.equal(e('claude').engine, 'claude-code')
  assert.match(e('gemini', 'opus').notes.join(' '), /pick their own model/)
})
