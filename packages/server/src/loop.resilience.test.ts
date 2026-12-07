// A model stream that dies mid-turn, and plugin hooks that throw, must not take the turn / the app down.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recover } from './ctx.js'
import { ensureToken } from './config.js'
import { createApp } from './http.js'
import { log } from './log.js'
import type { BetaMessage, StreamHandlers, TurnRequest } from './claude.js'
import { ProviderError } from './providers/wire.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

type Step = { say?: string; tool?: boolean; fail?: unknown } | undefined
/** Scripted stream: each call streams `say`, optionally starts a tool_use, then throws `fail`; a step without `fail` finishes with `say`. */
function scripted(steps: Step[]) {
  const claude = new FakeClaude([])
  claude.stream = async (req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> => {
    const s = steps[claude.calls.length] ?? { say: 'extra' }
    claude.calls.push(req)
    if (s.say) { h.start('text'); h.delta('text', s.say) }
    if (s.tool) h.tool?.('memory_note')
    if (s.fail) throw s.fail
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, content: [text(s.say ?? '')], stop_reason: 'end_turn' } as unknown as BetaMessage
  }
  return claude
}
const boom = () => new ProviderError('fake', 503, 'upstream down')
const run = async (claude: FakeClaude) => {
  const { ctx, cleanup } = makeCtx(claude)
  const main = ctx.agents.ensureMain()
  const quiet = log.error
  log.error = (() => {}) as typeof log.error
  try {
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    return { ctx, main, entries: ctx.tx.page(main.id).map((e) => e.body), msgs: ctx.msgs.load(`main:${main.id}`) as { role: string; content: unknown }[], cleanup }
  } finally { log.error = quiet }
}

test('loop: a transient failure after text continues the turn once and keeps one coherent history', async () => {
  const claude = scripted([{ say: 'First half. ', fail: boom() }, { say: 'Second half.' }])
  const r = await run(claude)
  try {
    assert.equal(claude.calls.length, 2)
    const roles = (claude.calls[1].messages as { role: string }[]).map((m) => m.role)
    assert.deepEqual(roles, ['user', 'assistant', 'user']) // alternation holds
    const texts = r.entries.flatMap((b) => (b.kind === 'assistant_text' ? [b.text] : []))
    assert.deepEqual(texts, ['First half.', 'Second half.'])
    assert.ok(!r.entries.some((b) => b.kind === 'error'))
  } finally { r.cleanup() }
})

test('loop: a second mid-stream failure in the same turn ends as before', async () => {
  const claude = scripted([{ say: 'a', fail: boom() }, { say: 'b', fail: boom() }, { say: 'never' }])
  const r = await run(claude)
  try {
    assert.equal(claude.calls.length, 2)
    assert.ok(r.entries.some((b) => b.kind === 'error'))
  } finally { r.cleanup() }
})

test('loop: a failure with a tool_use in flight is not continued', async () => {
  const claude = scripted([{ say: 'a', tool: true, fail: boom() }, { say: 'never' }])
  const r = await run(claude)
  try {
    assert.equal(claude.calls.length, 1)
    assert.ok(r.entries.some((b) => b.kind === 'error'))
  } finally { r.cleanup() }
})

test('loop: a non-transient 400 is not continued', async () => {
  const claude = scripted([{ say: 'a', fail: new ProviderError('fake', 400, 'bad request') }, { say: 'never' }])
  const r = await run(claude)
  try {
    assert.equal(claude.calls.length, 1)
    assert.ok(r.entries.some((b) => b.kind === 'error'))
  } finally { r.cleanup() }
})

test('loop: an abort during a failing stream is an abort, not a continuation', async () => {
  const claude = scripted([])
  const { ctx, cleanup } = makeCtx(claude)
  const main = ctx.agents.ensureMain()
  claude.stream = async (req, h) => {
    claude.calls.push(req)
    h.start('text'); h.delta('text', 'partial')
    ctx.loop.interrupt(main.id)
    throw boom()
  }
  try {
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 1)
  } finally { cleanup() }
})

test('loop: a reply the owner stopped mid-stream is closed with stopped, a finished one is not', async () => {
  const claude = scripted([])
  const { ctx, cleanup } = makeCtx(claude)
  const main = ctx.agents.ensureMain()
  claude.stream = async (req, h) => {
    claude.calls.push(req)
    h.start('text'); h.delta('text', 'partial words')
    ctx.loop.interrupt(main.id)
    throw boom()
  }
  try {
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    const a = ctx.tx.page(main.id, undefined, 50, ctx.agents.get(main.id)!.currentSessionId).filter((e) => e.body.kind === 'assistant_text')
    assert.equal(a.length, 1)
    assert.deepEqual([(a[0]!.body as { streaming: boolean }).streaming, (a[0]!.body as { stopped?: boolean }).stopped], [false, true])
  } finally { cleanup() }
})

const plugin = (id: string, extra: Partial<PluginManifest>): PluginManifest =>
  ({ id, name: id, icon: 'terminal', version: '1.0.0', description: id, tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, ...extra }) as PluginManifest

test('plugins: a routes() that throws leaves /health and other plugins routes working', async () => {
  const bad = plugin('badroutes', { routes: () => { throw new Error('nope') } })
  const good = plugin('goodroutes', { routes: (app) => { app.get('/api/goodroutes/ping', (c) => c.json({ ok: true })) } })
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [bad, good])
  const quiet = log.error
  log.error = (() => {}) as typeof log.error
  try {
    const app = createApp(ctx, ensureToken(root))
    assert.equal((await app.request('/health')).status, 200)
    const res = await app.request('/api/goodroutes/ping', { headers: { authorization: `Bearer ${ensureToken(root)}` } })
    assert.equal(res.status, 200)
  } finally { log.error = quiet; cleanup() }
})

test('plugins: a migrate that never resolves does not block boot', async () => {
  process.env.BOATHOUSE_MIGRATE_TIMEOUT_MS = '50'
  const hung = plugin('hungmigrate', { migrate: () => new Promise<void>(() => {}) })
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [hung])
  const quiet = log.error
  const errs: string[] = []
  log.error = ((_c: string, m: string) => { errs.push(m) }) as typeof log.error
  try {
    await recover(ctx)
    assert.ok(errs.some((m) => m.includes('hungmigrate')))
  } finally { delete process.env.BOATHOUSE_MIGRATE_TIMEOUT_MS; log.error = quiet; cleanup() }
})

test('plugins: a throwing turnRoute does not fail the send', async () => {
  const bad = plugin('badroute', { turnRoute: () => { throw new Error('nope') } })
  const claude = new FakeClaude([[text('hi')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [bad])
  const quiet = log.error
  log.error = (() => {}) as typeof log.error
  try {
    const main = ctx.agents.ensureMain()
    const r = await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    assert.equal(r.dispatched, true)
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 1)
  } finally { log.error = quiet; cleanup() }
})
