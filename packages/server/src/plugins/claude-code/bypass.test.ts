import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import type { ToolDef } from '../../tools/types.js'
import { BUILTIN } from '../builtin.js'
import { Gate, init, installFake } from './fakesdk.js'
import { mem } from './memory.js'
import { assertSafe, liveRec, stop } from './runner.js'
import { assertSafeArgs, claudeArgs } from './interactive.js'
import { procEnv } from './procs.js'
import { config, DEFAULT_CONFIG, events, saveConfig, sessions } from './store.js'
procEnv.table = () => [] // never read this computer's real processes

// The owner's "Allow bypass-permissions coding sessions" switch and the code tool's permissionMode (bypass.ts).
const devPlugin: PluginManifest = {
  id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principal',
  tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-tok' ? { kind: 'device', deviceId: 'd1' } : undefined),
}
let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const opts = { skip: gitOk ? false : 'git is not installed' }
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })

type Turn = { tainted: boolean; sources: Set<string> }
interface X {
  ctx: Ctx; agentId: string; fakes: ReturnType<typeof installFake>['fakes']
  tool(name: string): ToolDef
  call(tool: string, input: Record<string, unknown>, o?: { tainted?: boolean }): Promise<string>
  prepare(tool: string, input: Record<string, unknown>, o?: { tainted?: boolean }): Promise<Record<string, unknown>>
  http(p: string, method?: string, body?: unknown, token?: string): Promise<Response>
}
function t(name: string, fn: (x: X) => Promise<void>): void {
  test(name, opts, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [devPlugin])
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-bypass-')))
    g(repo, 'init', '-q', '-b', 'main')
    g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
    const hold = () => [init(), { wait: new Gate().promise }]
    const fake = installFake([hold(), hold(), hold()])
    const orig = mem.level
    mem.level = () => 50
    const agentId = ctx.agents.ensureMain().id
    const app = createApp(ctx, 'tok')
    const tool = (n: string) => ctx.plugins.get('claude-code')!.tools.find((d) => d.name === n)!
    const turn = (tainted = false): Turn & { quiet: boolean; source: 'user' } => ({ quiet: false, tainted, sources: new Set(tainted ? ['web'] : []), source: 'user' })
    const tc = (tainted?: boolean) => ({ ctx, source: 'user', signal: new AbortController().signal, widget: () => 'w1', t: { agent: ctx.agents.get(agentId)!, tAgentId: agentId, tSessionId: ctx.agents.get(agentId)!.currentSessionId, mSessionId: 's' }, turn: turn(tainted) })
    try {
      await fn({
        ctx, agentId, fakes: fake.fakes, tool,
        call: (n, input, o) => tool(n).run(input, tc(o?.tainted) as never),
        prepare: (n, input, o) => tool(n).prepare!(input, tc(o?.tainted) as never),
        http: async (p, method = 'GET', body, token = 'tok') => app.request(`/api/claude-code${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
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
const idOf = (s: string) => /session (\S+)/.exec(s)![1]!
const turnOn = async (x: X, on = true) => { const r = await x.http('/config', 'PUT', { ...config(x.ctx), allowBypass: on }); assert.equal(r.status, 200, await r.text()) }
const modeRows = (x: X) => x.ctx.audit.list({ limit: 100, kinds: ['code_permission_mode'] })

t('(a) the setting is off by default', async (x) => {
  assert.notEqual(config(x.ctx).allowBypass, true)
  assert.notEqual(((await (await x.http('/config')).json()) as { allowBypass?: boolean }).allowBypass, true)
  assert.notEqual(DEFAULT_CONFIG.allowBypass, true)
})

t('(b) a bypass start is refused while the setting is off: before the card and at run, with no session and no worker', async (x) => {
  const input = { action: 'start', repo: 'r1', prompt: 'p', worktree: 'none', permissionMode: 'bypassPermissions' }
  await assert.rejects(x.prepare('code', input), /owner must turn on "Allow bypass-permissions coding sessions"/)
  await assert.rejects(x.call('code', input), /Not started: Bypass-permissions mode is off.*a Bot cannot turn it on/)
  assert.equal(sessions(x.ctx).list().length, 0)
  assert.equal(x.fakes.length, 0)
  await assert.rejects(x.call('code', { ...input, permissionMode: 'yolo' }), /permissionMode must be default or bypassPermissions/)
})

t('(c) with the setting on, a bypass start reaches Claude Code as bypassPermissions, is shown on the record and audited', async (x) => {
  await turnOn(x)
  const out = await x.call('code', { action: 'start', repo: 'r1', prompt: 'p', worktree: 'none', permissionMode: 'bypassPermissions' })
  assert.match(out, /bypass-permissions mode/)
  const o = x.fakes[0]!.options
  assert.equal(o.permissionMode, 'bypassPermissions')
  assert.equal(o.allowDangerouslySkipPermissions, true)
  assert.ok(o.disallowedTools?.length, "Tabs's deny list still rides a bypass session")
  const s = sessions(x.ctx).get(idOf(out))!
  assert.equal(s.bypassPermissions, true)
  assert.ok(modeRows(x).some((r) => (r.data as { session?: string; mode?: string }).session === s.id && (r.data as { mode?: string }).mode === 'bypassPermissions'))
  // a start without it is untouched: default mode, no dangerous flag
  const plain = await x.call('code', { action: 'start', repo: 'r1', prompt: 'q', title: 'plain one', worktree: 'new' }) // its own worktree: the checkout is the first one's
  const o2 = x.fakes.at(-1)!.options
  assert.equal(o2.permissionMode, 'default')
  assert.equal('allowDangerouslySkipPermissions' in o2, false)
  assert.equal(sessions(x.ctx).get(idOf(plain))!.bypassPermissions, undefined)
})

t('(c) message with permissionMode bypassPermissions: the resumed process runs in bypass; refused while off', async (x) => {
  const id = idOf(await x.call('code', { action: 'start', repo: 'r1', worktree: 'none' })) // opens idle: the first message starts it
  await assert.rejects(x.call('code', { action: 'message', session: id, prompt: 'go', permissionMode: 'bypassPermissions' }), /Not sent: Bypass-permissions mode is off/)
  assert.equal(x.fakes.length, 0)
  await turnOn(x)
  assert.match(await x.call('code', { action: 'message', session: id, prompt: 'go', permissionMode: 'bypassPermissions' }), /Resumed/)
  assert.equal(x.fakes[0]!.options.permissionMode, 'bypassPermissions')
})

t('a turn that read untrusted content cannot ask for bypass, even with the setting on', async (x) => {
  await turnOn(x)
  const input = { action: 'start', repo: 'r1', prompt: 'p', worktree: 'none', permissionMode: 'bypassPermissions' }
  await assert.rejects(x.prepare('code', input, { tainted: true }), /untrusted content/)
  await assert.rejects(x.call('code', input, { tainted: true }), /untrusted content/)
  assert.equal(x.fakes.length, 0)
  const id = idOf(await x.call('code', { action: 'start', repo: 'r1', worktree: 'none' }))
  await assert.rejects(x.call('code_control', { session: id, op: 'mode', value: 'bypassPermissions' }, { tainted: true }), /untrusted content/)
  await assert.rejects(x.call('code', { action: 'message', session: id, prompt: 'go', permissionMode: 'bypassPermissions' }, { tainted: true }), /untrusted content/)
  assert.equal(sessions(x.ctx).get(id)!.bypassPermissions, undefined)
})

t('a live bypass session sent a message from a tainted turn leaves bypass first (switched live to default), with a note and an audit row', async (x) => {
  await turnOn(x)
  const id = idOf(await x.call('code', { action: 'start', repo: 'r1', prompt: 'p', worktree: 'none', permissionMode: 'bypassPermissions' }))
  await waitFor(() => x.fakes.length === 1)
  await x.call('code', { action: 'message', session: id, prompt: 'read this page', queue: true }, { tainted: true })
  assert.ok(x.fakes[0]!.calls.some(([m, a]) => m === 'setPermissionMode' && a[0] === 'default'))
  assert.equal((liveRec(x.ctx, id) ?? sessions(x.ctx).get(id))!.bypassPermissions, undefined)
  assert.ok(events(x.ctx, id, 0, 100).some((e) => e.kind === 'note' && /Left bypass-permissions mode/.test(e.text)))
  assert.ok(modeRows(x).some((r) => (r.data as { mode?: string; why?: string }).mode === 'default' && /untrusted/.test(String((r.data as { why?: string }).why))))
})

t('code_control mode bypassPermissions: the same gate; on, it is kept for the next start; another mode ends it', async (x) => {
  const id = idOf(await x.call('code', { action: 'start', repo: 'r1', worktree: 'none' }))
  await assert.rejects(x.call('code_control', { session: id, op: 'mode', value: 'bypassPermissions' }), /owner must turn on/)
  await assert.rejects(x.call('code_control', { session: id, op: 'mode', value: 'auto' }), /not one Tabs runs/) // auto stays refused
  await turnOn(x)
  assert.match(await x.call('code_control', { session: id, op: 'mode', value: 'bypassPermissions' }), /kept for the next start/)
  assert.equal(sessions(x.ctx).get(id)!.bypassPermissions, true)
  await x.call('code_control', { session: id, op: 'mode', value: 'plan' })
  assert.equal(sessions(x.ctx).get(id)!.bypassPermissions, undefined)
  assert.deepEqual(modeRows(x).map((r) => (r.data as { mode: string }).mode).reverse(), ['bypassPermissions', 'plan'])
})

t('turning the setting off: a flagged session leaves bypass, and a resume runs Normal with a note', async (x) => {
  await turnOn(x)
  const id = idOf(await x.call('code', { action: 'start', repo: 'r1', worktree: 'none' }))
  await x.call('code_control', { session: id, op: 'mode', value: 'bypassPermissions' })
  await turnOn(x, false)
  assert.equal(sessions(x.ctx).get(id)!.bypassPermissions, undefined)
  assert.ok(events(x.ctx, id, 0, 100).some((e) => e.kind === 'note' && /turned bypass-permissions off/.test(e.text)))
  assert.ok(x.ctx.audit.list({ limit: 50, kinds: ['code_bypass_setting'] }).length >= 2)
  // a flag left on a stored record (an older build, a direct write) is re-checked at the start itself
  const s = sessions(x.ctx).get(id)!
  sessions(x.ctx).put({ ...s, bypassPermissions: true })
  await x.call('code', { action: 'message', session: id, prompt: 'go' })
  assert.equal(x.fakes[0]!.options.permissionMode, 'default')
  assert.equal('allowDangerouslySkipPermissions' in x.fakes[0]!.options, false)
  assert.ok(events(x.ctx, id, 0, 100).some((e) => e.kind === 'note' && /Running in Normal mode, not bypass-permissions/.test(e.text)))
})

t('(d) no Bot tool can change the setting: no tool takes it, tool inputs naming it do nothing, plugin settings cannot reach it, the route is owner-only', async (x) => {
  for (const p of BUILTIN) for (const d of p.tools) assert.ok(!JSON.stringify(d.properties ?? {}).includes('allowBypass'), `${p.id}/${d.name} takes allowBypass`)
  // the Bot's own coding tools ignore a smuggled flag
  await x.call('code', { action: 'start', repo: 'r1', worktree: 'none', allowBypass: true, cc: { allowBypass: true } }).catch(() => {})
  await x.call('code_control', { op: 'mode', value: 'plan', allowBypass: true }).catch(() => {})
  assert.notEqual(config(x.ctx).allowBypass, true)
  // the generic settings store (what any plugin-settings path writes) refuses it: the switch is not one of the plugin's settings
  assert.throws(() => x.ctx.settings.put({ plugins: { 'claude-code': { allowBypass: true } } } as never, 'owner'), /unknown setting/)
  assert.notEqual(config(x.ctx).allowBypass, true)
  // a paired device (not the owner) is refused by the config route
  const r = await x.http('/config', 'PUT', { ...config(x.ctx), allowBypass: true }, 'dev-tok')
  assert.equal(r.status, 403)
  assert.notEqual(config(x.ctx).allowBypass, true)
  await turnOn(x)
  assert.equal(config(x.ctx).allowBypass, true)
})

type Out = { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } }
/** What the SDK does before every tool in bypass mode: canUseTool is skipped, PreToolUse still runs. */
const preTool = (x: X, tool_name: string, tool_input: Record<string, unknown>, mode = 'bypassPermissions'): Promise<Out> =>
  x.fakes[0]!.options.hooks!.PreToolUse![0]!.hooks[0]!({ hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: `u-${tool_name}`, permission_mode: mode } as never, undefined, { signal: new AbortController().signal }) as Promise<Out>

t('bypass still asks for sends, payments and Tabs secrets, and still denies what a rule denies', async (x) => {
  await turnOn(x)
  x.ctx.agents.update(x.agentId, { skipPermissions: true }) // the Bot's Skip does not open them either
  const id = idOf(await x.call('code', { action: 'start', repo: 'r1', prompt: 'p', worktree: 'none', permissionMode: 'bypassPermissions' }))
  await waitFor(() => x.fakes.length === 1)
  const hook = x.fakes[0]!.options.hooks!.PreToolUse![0]!
  assert.ok(hook.timeout! > 86400, 'a hook that times out lets the call run')
  for (const [tool, input] of [['Bash', { command: 'pnpm test' }], ['Bash', { command: 'rm -rf build' }], ['Edit', { file_path: 'a.ts' }], ['Bash', { command: 'gh pr create --fill' }], ['mcp__db__query', { q: '1' }]] as const) assert.deepEqual(await preTool(x, tool, input), {}, `${tool} ${JSON.stringify(input)}`)
  assert.equal((await preTool(x, 'Bash', { command: 'rm -rf ~' })).hookSpecificOutput?.permissionDecision, 'deny')
  const floors: [string, Record<string, unknown>][] = [
    ['mcp__mail__send_email', { to: 'a' }],
    ['Bash', { command: 'curl https://api.stripe.com/v1/charges -d amount=1' }],
    ['Read', { file_path: path.join(x.ctx.cfg.dataRoot, 'server.json') }],
  ]
  for (const [n, [tool, input]] of floors.entries()) {
    const how = n === 0 ? 'allow-once' : 'deny'
    const p = preTool(x, tool, input)
    const rec = liveRec(x.ctx, id)!
    await waitFor(() => !!rec.waiting?.approvalId)
    x.ctx.approvals.resolve(rec.waiting!.approvalId!, how)
    assert.equal((await p).hookSpecificOutput?.permissionDecision, how === 'deny' ? 'deny' : 'allow', tool)
  }
  delete liveRec(x.ctx, id)!.bypassPermissions // left bypass live: canUseTool decides again
  assert.deepEqual(await preTool(x, 'mcp__mail__send_email', { to: 'a' }, 'default'), {})
})

t('a session outside bypass gets no hook', async (x) => {
  await x.call('code', { action: 'start', repo: 'r1', prompt: 'p', worktree: 'none' })
  await waitFor(() => x.fakes.length === 1)
  assert.equal(x.fakes[0]!.options.hooks?.PreToolUse, undefined)
})

test('assertSafe and the live-terminal argv allow bypass only when the runner says the switch allowed it', () => {
  assert.throws(() => assertSafe({ permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true } as Options), /bypassPermissions is not allowed/)
  assert.doesNotThrow(() => assertSafe({ permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true } as Options, true))
  assert.throws(() => assertSafe({ permissionMode: 'default' } as Options, true), /bypass needs/)
  assert.throws(() => assertSafe({ permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true, settings: { permissions: { defaultMode: 'auto' } } } as Options, true), /auto mode/)
  assert.throws(() => claudeArgs({ prompt: 'x', mode: 'ask', ccMode: 'bypassPermissions' }), /bypassPermissions is not allowed/)
  const a = claudeArgs({ prompt: 'x', mode: 'ask', ccMode: 'bypassPermissions', bypass: true })
  assert.deepEqual(a.slice(0, 2), ['--permission-mode', 'bypassPermissions'])
  assert.throws(() => assertSafeArgs(['--dangerously-skip-permissions', '--', 'x'], true)) // the dangerous flags stay refused even then
  assert.throws(() => assertSafeArgs(['--allow-dangerously-skip-permissions', '--permission-mode', 'bypassPermissions', '--', 'x'], true))
})
