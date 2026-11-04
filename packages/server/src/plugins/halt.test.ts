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
