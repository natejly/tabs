import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../http.js'
import { ensureToken } from '../config.js'
import { FakeClaude, makeCtx, waitFor } from '../testutil.js'
import { log } from '../log.js'
import type { PluginManifest } from './types.js'

const plug = (id: string, p: Partial<PluginManifest>): PluginManifest => ({ id, name: id, icon: 'x', version: '1.0.0', description: id, tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, ...p })

test('Stop all survives throwing halt / threads.interruptAll hooks', async () => {
  let okHalt = 0
  const orig = log.error
  const errs: string[] = []
  log.error = ((_c: string, m: string) => { errs.push(m) }) as typeof log.error
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [
    plug('h-throw', { halt: () => { throw new Error('halt boom') } }),
    plug('t-throw', { halt: () => 0, threads: { owns: () => false, send: async () => ({ dispatched: true, mode: 'started' }) as never, interrupt: () => false, interruptAll: () => { throw new Error('thread boom') } } }),
    plug('h-async', { halt: async () => { throw new Error('async boom') } }),
    plug('h-ok', { halt: () => { okHalt++; return 2 } }),
  ])
  try {
    const token = ensureToken(root)
    const app = createApp(ctx, token)
    const main = ctx.agents.ensureMain()
    const toolEntry = ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'host_shell', input: {}, status: 'running', startedAt: 0 })
    const gated = ctx.approvals.gate({
      t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId },
      surface: 'host_shell', toolName: 'host_shell', toolUseId: 'tu', toolEntryId: toolEntry.entryId,
      input: { command: 'ls' }, summary: '$ ls', detail: 'command: ls', signal: new AbortController().signal,
    })
    await waitFor(() => ctx.tx.page(main.id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
    const res = await app.request('/api/stop-all', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
    assert.equal(res.status, 200)
    assert.equal(((await res.json()) as { halted: boolean }).halted, true)
    assert.equal(ctx.settings.get().halted, true)
    assert.equal((await gated).ok, false) // approvals denied
    assert.equal(okHalt, 1) // the plugin after the throwers still ran
    await waitFor(() => errs.some((e) => /async boom/.test(e)))
    assert.ok(errs.some((e) => /halt boom/.test(e)) && errs.some((e) => /thread boom/.test(e)))
  } finally { log.error = orig; cleanup() }
})

test('Stop all still denies approvals and halts when interruptAll itself throws', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const token = ensureToken(root)
    const app = createApp(ctx, token)
    ;(ctx.loop as unknown as { interruptAll(): never }).interruptAll = () => { throw new Error('loop boom') }
    const orig = log.error
    log.error = (() => {}) as typeof log.error
    try {
      const res = await app.request('/api/stop-all', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
      assert.equal(res.status, 200)
    } finally { log.error = orig }
    assert.equal(ctx.settings.get().halted, true)
  } finally { cleanup() }
})

const stopAll = (app: ReturnType<typeof createApp>, token: string) => app.request('/api/stop-all', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
function gateOn(ctx: ReturnType<typeof makeCtx>['ctx'], signal: AbortSignal) {
  const main = ctx.agents.ensureMain()
  const toolEntry = ctx.tx.add(main.id, main.currentSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'host_shell', input: {}, status: 'running', startedAt: 0 })
  return ctx.approvals.gate({
    t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId },
    surface: 'host_shell', toolName: 'host_shell', toolUseId: 'tu', toolEntryId: toolEntry.entryId,
    input: { command: 'ls' }, summary: '$ ls', detail: 'command: ls', signal,
  })
}
const pendingCard = (ctx: ReturnType<typeof makeCtx>['ctx']) => ctx.tx.page(ctx.agents.ensureMain().id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending')

test('Stop all counts a card its own abort would have settled, and records stop-all as the decider', async () => {
  const ac = new AbortController()
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [plug('h-abort', { halt: () => { ac.abort(); return 0 } })])
  try {
    const token = ensureToken(root)
    const app = createApp(ctx, token)
    const gated = gateOn(ctx, ac.signal)
    await waitFor(() => pendingCard(ctx))
    const res = await stopAll(app, token)
    assert.equal(res.status, 200)
    assert.equal(((await res.json()) as { deniedApprovals: number }).deniedApprovals, 1)
    assert.equal((await gated).ok, false)
    const card = ctx.tx.page(ctx.agents.ensureMain().id).map((e) => e.body).find((b) => b.kind === 'approval') as { status: string; decidedBy?: string; reason?: string }
    assert.deepEqual([card.status, card.decidedBy, card.reason], ['denied', 'stop-all', 'Stopped by the kill switch'])
    const decided = ctx.audit.list({ limit: 200 }).filter((e) => e.kind === 'approval_decided')
    assert.equal(decided.length, 1)
    assert.equal(decided[0]!.data.decidedBy, 'stop-all')
    assert.equal(decided[0]!.data.status, 'denied')
    assert.equal(ctx.audit.list({ limit: 200 }).find((e) => e.kind === 'kill_switch' && e.data.action === 'stop-all')!.data.deniedApprovals, 1)
  } finally { cleanup() }
})

test('Stop all reports and denies the card even when interruptAll throws', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const orig = log.error
  log.error = (() => {}) as typeof log.error
  try {
    const token = ensureToken(root)
    const app = createApp(ctx, token)
    ;(ctx.loop as unknown as { interruptAll(): never }).interruptAll = () => { throw new Error('loop boom') }
    const gated = gateOn(ctx, new AbortController().signal)
    await waitFor(() => pendingCard(ctx))
    const res = await stopAll(app, token)
    assert.equal(res.status, 200)
    assert.equal(((await res.json()) as { deniedApprovals: number }).deniedApprovals, 1)
    assert.equal((await gated).ok, false)
  } finally { log.error = orig; cleanup() }
})

test('Stop all still interrupts when the first denyAll sweep throws', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const orig = log.error
  log.error = (() => {}) as typeof log.error
  try {
    const token = ensureToken(root)
    const app = createApp(ctx, token)
    let interrupted = 0
    ;(ctx.loop as unknown as { interruptAll(): number }).interruptAll = () => ++interrupted
    const real = ctx.approvals.denyAll.bind(ctx.approvals)
    let calls = 0
    ctx.approvals.denyAll = (r, by) => { if (calls++ === 0) throw new Error('deny boom'); return real(r, by) }
    const res = await stopAll(app, token)
    assert.equal(res.status, 200)
    assert.equal(interrupted, 1)
    assert.equal(calls, 2)
  } finally { log.error = orig; cleanup() }
})
