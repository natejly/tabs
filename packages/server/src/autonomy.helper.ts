import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DANGER_IDS, DEFAULT_APPROVAL_MODES, DEFAULT_MODEL, SURFACES, autonomyPatch } from '@boathouse/protocol'
import { FakeBox, FakeClaude, addMac, makeCtx, text, toolUse, waitFor } from './testutil.js' // first: loads the plugin graph in its normal order
import { kvGet, kvSet } from './db.js'
import { SettingsStore } from './settings.js'
import { irreversible } from './checkpoint.js'
import { dangerHit, skipFloor } from './feel.js'
import google from './plugins/google/index.js'
import routines from './plugins/routines/index.js'
import notify from './plugins/notify/index.js'
import { webFetchTool, webSearchTool } from './plugins/web/tools.js'
import { isReversibleConfirm } from './plugins/core/widgets.js'
import { gateDecision, isOutbound, runOwnerTool, surfaceOf, targetOf } from './toolpipeline.js'
import { clearAutoCache } from './automode.js'
import type { ToolDef } from './tools/types.js'

export async function runCall(name: string, input: Record<string, unknown>, o: { skip?: boolean; plan?: boolean | 'owner'; auto?: boolean; key?: boolean; autoVerdict?: string; mac?: boolean; pre?: [string, Record<string, unknown>][]; plugins?: never[]; settings?: Record<string, unknown>; allowMac?: boolean; initiator?: 'user' | 'routine' | 'agent' | 'task' | 'heartbeat' } = {}) {
  const script: ReturnType<typeof toolUse>[][] = []
  if (o.plan) script.push([toolUse('p', 'todo_write', { todos: [{ content: 'step one', status: 'in_progress' }] })])
  for (const [i, [pn, pi]] of (o.pre ?? []).entries()) script.push([toolUse('pre' + i, pn, pi)])
  script.push([toolUse('x', name, input)])
  const claude = new FakeClaude([...script, [text('done')], [text('done')]] as never)
  const { ctx, cleanup } = makeCtx(claude, new FakeBox(), o.plugins)
  // Auto's classifier is one review on the Background model: with `key` the fake answers (and counts), without it the key is gone so the check is unavailable.
  const prevFetch = globalThis.fetch, prevKey = process.env.OPENAI_API_KEY
  let classified = 0
  const sent: string[] = [] // what each Auto check was shown
  if (o.key) {
    process.env.OPENAI_API_KEY = 'sk-test-auto'
    const v = o.autoVerdict ?? 'allow'
    claude.reviewer = (r) => (r.source === 'auto-mode' ? (classified++, sent.push(r.user), { verdict: v, reason: 'read_only', confidence: 0.97 }) : {})
  } else delete process.env.OPENAI_API_KEY
  clearAutoCache()
  try {
    if (o.mac) addMac(ctx)
    const main = ctx.agents.ensureMain()
    if (o.plugins) ctx.agents.update(main.id, { plugins: [...ctx.plugins.idsFor(main), ...(o.plugins as { id: string }[]).map((p) => p.id)] } as never)
    ctx.settings.put({ autonomyOverride: false, autonomy: 'high', ...(o.settings ?? {}) } as never, 'owner')
    ctx.agents.update(main.id, { autoMode: o.auto ?? true, ...(o.key ? { model: DEFAULT_MODEL } : {}), ...(o.skip ? { skipPermissions: true } : {}) } as never)
    if (o.allowMac) ctx.approvals.allowMac(main.currentSessionId)
    // The owner pressing Build on the plan card: the only thing that opens a plan for gating.
    if (o.plan === 'owner') await runOwnerTool(ctx, { t: targetOf(ctx, { agentId: main.id, sessionId: main.currentSessionId }), plugin: 'core', tool: 'todo_write', input: { todos: [{ content: 'step one', status: 'in_progress' }] } })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm' + Math.random(), text: 'please do the task', ...(o.initiator ? { initiator: o.initiator } : {}), ...(o.plan === 'owner' ? { keepPlan: true } : {}) } as never)
    const cards = () => ctx.tx.page(main.id).filter((e) => e.body.kind === 'approval')
    const idle = ctx.loop.idle(main.id)
    await Promise.race([idle, waitFor(() => cards().some((c) => (c.body as { status: string }).status === 'pending') || ctx.tx.page(main.id).some((e) => e.body.kind === 'tool_call' && e.body.name === name && ['running', 'done', 'error'].includes(e.body.status)), 4000).catch(() => {})])
    await new Promise((r) => setTimeout(r, 100))
    const pending = cards().filter((c) => (c.body as { status: string }).status === 'pending')
    const ran = ctx.tx.page(main.id).some((e) => e.body.kind === 'tool_call' && e.body.name === name && e.body.status === 'done')
    for (const c of pending) { const b = c.body as unknown as { approvalId: string; actionHash: string }; try { ctx.approvals.resolve(b.approvalId, 'deny', undefined, undefined, b.actionHash) } catch { /* settled */ } }
    await Promise.race([idle, new Promise((r) => setTimeout(r, 1500))])
    const call = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'tool_call' && b.name === name)
    // `go`: the call ran or failed inside the tool (host_* waits on a Mac that never answers in tests), i.e. nothing stopped it.
    const go = !!call && call.kind === 'tool_call' && (call.status === 'done' || call.status === 'error' || call.status === 'running')
    const entries = ctx.tx.page(main.id).map((e) => e.body), audit = ctx.audit.list({ agentId: main.id, limit: 200 })
    ctx.loop.interrupt(main.id) // a host_* call waits on a Mac that never answers: stop the run before cleanup closes the db under it
    await Promise.race([idle, new Promise((r) => setTimeout(r, 1500))])
    return { ran, go, pending: pending.length, classified, sent, entries, audit, notices: cards().filter((c) => /Auto check couldn't run/.test((c.body as { note?: string }).note ?? '')).length, inbox: ctx.inbox.list().filter((i) => i.id.startsWith('classifier_unavailable:')).length }
  } finally { await new Promise((r) => setTimeout(r, 200)); globalThis.fetch = prevFetch; if (prevKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = prevKey; cleanup() }
}
export const plug = (tools: Record<string, unknown>[], untrusted: string[] = [], outbound: string[] = []) => ({ id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: tools.map((t) => t.name), outbound, untrusted, defaultEnabled: true, tools: tools.map((t) => ({ description: 'd', required: [], properties: {}, summary: () => 's', ...t })) }) as never
