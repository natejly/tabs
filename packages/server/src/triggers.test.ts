import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import type { Entry, Routine } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { Coll } from './db.js'
import { createApp } from './http.js'
import { holdOf } from './plugins/routines/hold.js'
import { migrateRoutines } from './plugins/routines/triggers.js'
import type { PluginManifest } from './plugins/types.js'
import { addMac, FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import type { ToolCtx } from './tools/types.js'

type Script = ConstructorParameters<typeof FakeClaude>[0]
const H = { authorization: 'Bearer tok' }
const HOUR = 3_600_000
const audit = (ctx: Ctx, kind: string) => (ctx.db.prepare('SELECT data FROM audit WHERE kind=?').all(kind) as { data: string }[]).map((r) => JSON.parse(r.data) as Record<string, unknown>)
const chat = (ctx: Ctx, id: string): Entry[] => ctx.tx.page(id)
const report = (message: string, extra: Record<string, unknown> = {}) => [toolUse('rr', 'routine_report', { message, ...extra })]

const fakeGmail = (): PluginManifest => ({
  id: 'fakeg', name: 'FakeG', icon: 'x', version: '1.0.0', description: 'fake', hot: [], outbound: [], defaultEnabled: true,
  tools: [{ name: 'fakeg_tool', description: 'd', properties: {}, required: [], summary: () => 's', run: async () => 'ok' }],
  triggers: [{ event: 'new_mail', label: 'New mail', description: 'd' }, { event: 'other', label: 'Other', description: 'd' }],
})

async function withCtx(script: Script, fn: (c: { ctx: Ctx; claude: FakeClaude; main: string }) => Promise<void>, plugins: PluginManifest[] = []) {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude, undefined, plugins)
  try { await fn({ ctx: m.ctx, claude, main: m.ctx.agents.ensureMain().id }) } finally { m.cleanup() }
}
const mkRoutine = (ctx: Ctx, agentId: string, o: Record<string, unknown> = {}): Routine =>
  ctx.scheduler.create(agentId, { name: 'Watch', prompt: 'check the thing', trigger: { kind: 'webhook' }, ...o } as never)
const get = (ctx: Ctx, id: string) => ctx.scheduler.get(id)!

test('schedules: once rejects a past time, fires once then is done', async () => {
  await withCtx([[text('nothing')]], async ({ ctx, main }) => {
    assert.throws(() => mkRoutine(ctx, main, { trigger: { kind: 'once', at: Date.now() - 1000 } }), /future/)
    const r = mkRoutine(ctx, main, { trigger: { kind: 'once', at: Date.now() + HOUR } })
    assert.equal(r.nextRunAt, r.trigger.kind === 'once' ? r.trigger.at : 0)
    assert.equal(r.cron, '')
    await ctx.triggers.fireRoutine(r.id)
    assert.equal(get(ctx, r.id).state, 'done')
    assert.equal(get(ctx, r.id).paused, true)
    assert.equal(get(ctx, r.id).nextRunAt, null)
    await ctx.triggers.fireRoutine(r.id) // done routines never run again
    assert.equal(get(ctx, r.id).lastResult?.outcome, 'quiet')
  })
})

test('schedules: tick catches a once missed by under 1 h, rejects one missed by more', async () => {
  await withCtx([[text('ok')]], async ({ ctx, claude, main }) => {
    const at = Date.now() + HOUR
    const fresh = mkRoutine(ctx, main, { name: 'fresh', trigger: { kind: 'once', at } })
    const stale = mkRoutine(ctx, main, { name: 'stale', trigger: { kind: 'once', at: at + 10 } })
    const store = new Coll<Routine>(ctx.db, 'routines')
    store.put({ ...get(ctx, stale.id), trigger: { kind: 'once', at: at - 3 * HOUR } })
    ctx.triggers.tickOnce(at + 10 * 60_000) // fresh is 10 min overdue
    await waitFor(() => get(ctx, fresh.id).state === 'done')
    assert.equal(claude.calls.length, 1)
    ctx.triggers.tickOnce(at + 10 * 60_000)
    assert.equal(get(ctx, stale.id).state, 'done')
    assert.equal(get(ctx, stale.id).lastResult?.outcome, 'rejected')
    assert.match(get(ctx, stale.id).lastResult?.text ?? '', /offline/)
    assert.equal(claude.calls.length, 1)
  })
})

test('schedules: cron validation and 15 minute minimum unchanged; legacy documents migrate idempotently', async () => {
  await withCtx([], async ({ ctx, main }) => {
    assert.throws(() => ctx.scheduler.create(main, { name: 'x', prompt: 'p', cron: '* * * * *' }), /at most every 15/)
    const legacy = { id: 'old', agentId: main, name: 'Old', prompt: 'p', cron: '0 9 * * *', timezone: 'UTC', paused: true, lastRunAt: null, nextRunAt: null }
    new Coll<object>(ctx.db, 'routines').put(legacy)
    migrateRoutines(ctx)
    migrateRoutines(ctx)
    const r = get(ctx, 'old')
    assert.deepEqual(r.trigger, { kind: 'cron', cron: '0 9 * * *' })
    assert.equal(r.until, false)
    assert.equal(r.state, 'paused')
    assert.equal(r.paused, true)
    assert.equal(r.lastResult, null)
    const c = ctx.scheduler.create(main, { name: 'c', prompt: 'p', cron: '0 9 * * *' })
    assert.equal(c.cron, '0 9 * * *')
    assert.deepEqual(c.trigger, { kind: 'cron', cron: '0 9 * * *' })
    assert.equal(c.state, 'active')
    // old PATCH {paused} maps to state
    assert.equal(ctx.scheduler.update(c.id, { paused: true }).state, 'paused')
    assert.equal(ctx.scheduler.update(c.id, { paused: false }).state, 'active')
  })
})

test('quiet and isolated: a silent run adds nothing to the chat and leaves the main session and tools alone', async () => {
  await withCtx([[text('nothing to say')]], async ({ ctx, claude, main }) => {
    const r = mkRoutine(ctx, main)
    const before = JSON.stringify(ctx.msgs.load(ctx.agents.get(main)!.currentSessionId))
    const seq = ctx.tx.page(main).length
    await ctx.triggers.fireRoutine(r.id, { label: 'webhook', text: '{"a":1}' })
    assert.equal(ctx.tx.page(main).length, seq)
    assert.equal(JSON.stringify(ctx.msgs.load(ctx.agents.get(main)!.currentSessionId)), before)
    assert.equal(get(ctx, r.id).lastResult?.outcome, 'quiet')
    const names = (claude.calls[0]!.tools as { name: string }[]).map((t) => t.name)
    assert.ok(names.includes('routine_report'))
    assert.equal(claude.calls[0]!.source, 'routine')
    const body = JSON.stringify(claude.calls[0]!.messages)
    assert.match(body, /routine-fire-payload/)
    assert.match(body, /\{\\"a\\":1\}/)
    assert.equal(ctx.loop.hasActiveRun(main), false)
  })
})

test('routine_report: absent from user turns and without ctx.routine; the id comes from ctx; one card; second run sees previous result', async () => {
  await withCtx([report('Package arrived'), [text('done')], [text('x')]], async ({ ctx, claude, main }) => {
    const user = (await import('./snapshot.js')).buildSnapshot(ctx, ctx.agents.get(main)!)
    assert.ok(!user.defs.some((d) => d.name === 'routine_report'))
    const r = mkRoutine(ctx, main)
    const other = mkRoutine(ctx, main, { name: 'other' })
    await ctx.triggers.fireRoutine(r.id)
    const cards = chat(ctx, main).filter((e) => e.body.kind === 'routine_report')
    assert.equal(cards.length, 1)
    const b = cards[0]!.body as Extract<Entry['body'], { kind: 'routine_report' }>
    assert.equal(b.routineId, r.id)
    assert.equal(b.text, 'Package arrived')
    assert.equal(b.proactive?.source, 'routine')
    assert.deepEqual(get(ctx, r.id).lastResult && { o: get(ctx, r.id).lastResult!.outcome, t: get(ctx, r.id).lastResult!.text }, { o: 'reported', t: 'Package arrived' })
    assert.equal(get(ctx, other.id).lastResult, null)
    await ctx.triggers.fireRoutine(r.id)
    assert.match(JSON.stringify(claude.calls[2]!.messages), /Previous result: Package arrived/)
    // no ctx.routine: errors
    const tool = (await import('./tools/routines.js')).routineReportTool
    const c = { ctx, t: { agent: ctx.agents.get(main)! } } as unknown as ToolCtx
    await assert.rejects(tool.run({ message: 'x' }, c), /triggered routine/)
  })
})

test('until-done: keeps firing until routine_report done, then stops itself; caps end the watch', async () => {
  await withCtx([report('not yet'), [text('ok')], report('now!', { done: true }), [text('ok')]], async ({ ctx, main }) => {
    const r = mkRoutine(ctx, main, { until: true })
    await ctx.triggers.fireRoutine(r.id)
    assert.equal(get(ctx, r.id).state, 'active')
    await ctx.triggers.fireRoutine(r.id)
    const g = get(ctx, r.id)
    assert.equal(g.state, 'done')
    assert.equal(g.lastResult?.text, 'now!')
    const entries = chat(ctx, main)
    assert.ok(entries.some((e) => e.body.kind === 'routine_report' && e.body.done))
    assert.ok(entries.some((e) => e.body.kind === 'routine_event' && e.body.event === 'done'))
  })
  await withCtx([[text('q')], [text('q')]], async ({ ctx, main }) => {
    const r = mkRoutine(ctx, main, { until: true })
    const store = new Coll<object>(ctx.db, 'routines')
    store.put({ ...get(ctx, r.id), runs: 199 })
    await ctx.triggers.fireRoutine(r.id)
    assert.equal(get(ctx, r.id).state, 'done')
    assert.ok(chat(ctx, main).some((e) => e.body.kind === 'notice' && /Watch/.test(e.body.text)))
    const r2 = mkRoutine(ctx, main, { until: true, name: 'age' })
    store.put({ ...get(ctx, r2.id), createdAt: Date.now() - 31 * 24 * HOUR })
    await ctx.triggers.fireRoutine(r2.id)
    assert.equal(get(ctx, r2.id).state, 'done')
  })
})

test('run errors: caught, scrubbed, audited, a notice in the chat; five in a row pause; watch survives', async () => {
  const boom = () => { throw new Error('API down sk-ant-abc123456789012345 token') }
  await withCtx(Array.from({ length: 6 }, () => boom as never), async ({ ctx, main }) => {
    const r = mkRoutine(ctx, main, { until: true })
    const seq = chat(ctx, main).length
    for (let i = 0; i < 4; i++) await ctx.triggers.fireRoutine(r.id)
    assert.equal(get(ctx, r.id).lastResult?.outcome, 'error')
    assert.ok(!/sk-ant-abc/.test(get(ctx, r.id).lastResult?.text ?? ''))
    assert.equal(get(ctx, r.id).state, 'active')
    const notices = () => chat(ctx, main).slice(seq).map((e) => e.body).filter((b) => b.kind === 'notice') as { text: string }[]
    assert.equal(notices().length, 4)
    assert.match(notices()[0]!.text, /Routine "Watch" stopped: API down/)
    assert.ok(!notices().some((n) => /sk-ant-abc/.test(n.text)))
    await ctx.triggers.fireRoutine(r.id)
    assert.equal(get(ctx, r.id).state, 'paused')
    assert.match(notices().at(-1)!.text, /paused after repeated errors/)
    assert.equal(get(ctx, r.id).lastResult?.text, 'Paused after repeated errors')
    assert.equal(audit(ctx, 'routine_error').length, 5)
  })
})

test('concurrency and rate: an overlapping event is queued and runs after the first; 31st run in an hour is dropped; halted and paused Bots do not run', async () => {
  await withCtx([], async ({ ctx, claude, main }) => {
    const r = mkRoutine(ctx, main)
    let release!: () => void
    const gate = new Promise<void>((res) => (release = res))
    const orig = claude.stream.bind(claude)
    claude.script.push([text('a')], [text('b')])
    claude.stream = async (req, h) => { await gate; return orig(req, h) }
    const first = ctx.triggers.fireRoutine(r.id)
    await waitFor(() => true)
    await ctx.triggers.fireRoutine(r.id)
    assert.deepEqual(audit(ctx, 'trigger_dropped'), []) // A13: queued, not dropped
    release()
    await first
    await waitFor(() => claude.calls.length === 2 && get(ctx, r.id).runs === 2) // both events produced a run
    assert.equal(ctx.db.prepare("SELECT value FROM settings WHERE key=?").get(`queue:${main}`), undefined)
    claude.stream = orig
    for (let i = 0; i < 40; i++) claude.script.push([text('q')])
    for (let i = 0; i < 31; i++) await ctx.triggers.fireRoutine(r.id)
    assert.ok(audit(ctx, 'trigger_dropped').some((a) => a.reason === 'rate_limited'))
    assert.equal(get(ctx, r.id).lastResult?.text, 'Rate limited')
    const n = claude.calls.length
    ctx.settings.setHalted(true)
    ctx.triggers.now = () => Date.now() + 2 * HOUR
    await ctx.triggers.fireRoutine(r.id)
    assert.equal(claude.calls.length, n)
  })
})

test('plugin triggers: only matching pluginId, event and key run; others cannot fire; disabled plugin makes it Needs', async () => {
  await withCtx([[text('a')], [text('b')]], async ({ ctx, claude, main }) => {
    ctx.agents.update(main, { plugins: ['core', 'fakeg'] })
    const mk = (o: Record<string, unknown>) => mkRoutine(ctx, main, { trigger: { kind: 'plugin', pluginId: 'fakeg', event: 'new_mail', ...o } })
    const any = mk({})
    const keyed = mk({ key: 'IMPORTANT' })
    const other = mkRoutine(ctx, main, { trigger: { kind: 'plugin', pluginId: 'fakeg', event: 'other' } })
    assert.equal(ctx.triggers.fire('fakeg', 'new_mail', { subject: 'hi' }, ['INBOX']).started, 1)
    await waitFor(() => get(ctx, any.id).lastResult !== null)
    assert.equal(get(ctx, keyed.id).lastResult, null)
    assert.equal(get(ctx, other.id).lastResult, null)
    assert.equal(ctx.triggers.fire('fakeg', 'undeclared', 'x').started, 0)
    assert.equal(ctx.triggers.fire('nope', 'new_mail', 'x').started, 0)
    assert.equal(claude.calls.length, 1)
    ctx.agents.update(main, { plugins: ['core'] })
    assert.equal(ctx.triggers.fire('fakeg', 'new_mail', 'x').started, 0)
    const pub = (ctx.scheduler.list(main).find((r) => r.id === any.id)) as Routine
    assert.match((await (await createApp(ctx, 'tok').request('/api/routines', { headers: H })).json() as Routine[]).find((r) => r.id === pub.id)!.needs ?? '', /Needs FakeG/)
    // the bound helper only fires its own events
    assert.equal(ctx.triggers.forPlugin('fakeg').fire('new_mail', 'x').started, 0)
  }, [fakeGmail()])
})

test('plugin triggers: triggerInfo gives the words and refuses a key that cannot fire, for a Bot before its card', async () => {
  const picky: PluginManifest = { ...fakeGmail(), triggerInfo: (_ctx, t, o) => ({ words: `Mail tagged ${t.key}`, ...(t.key === 'bad' ? { problem: 'No such tag' } : o.by === 'bot' && t.key === 'mine' ? { problem: 'Ask the owner' } : {}) }) }
  await withCtx([], async ({ ctx, main }) => {
    ctx.agents.update(main, { plugins: ['core', 'fakeg'] })
    const at = (key: string) => ({ kind: 'plugin' as const, pluginId: 'fakeg', event: 'new_mail', key })
    const owner = { actor: 'owner' } as never
    assert.throws(() => ctx.scheduler.create(main, { name: 'x', prompt: 'p', trigger: at('bad') }, owner), /No such tag/)
    const r = ctx.scheduler.create(main, { name: 'x', prompt: 'p', trigger: at('mine') }, owner)
    const app = createApp(ctx, 'tok')
    assert.equal((await (await app.request('/api/routines', { headers: H })).json() as Routine[])[0]!.triggerText, 'Mail tagged mine')
    assert.throws(() => ctx.scheduler.create(main, { name: 'x', prompt: 'p', trigger: at('mine') }), /Ask the owner/)
    ctx.scheduler.update(r.id, { paused: true })
    ctx.scheduler.update(r.id, { paused: false }) // the owner set this trigger; a Bot may still pause and resume it
    const def = ctx.plugins.get('routines')!.tools.find((t) => t.name === 'routine_create')!
    const c = { ctx, t: { agent: ctx.agents.get(main)!, tAgentId: main }, turn: {}, signal: new AbortController().signal } as unknown as ToolCtx
    await assert.rejects(def.prepare!({ name: 'x', prompt: 'read the mail', trigger: at('mine') }, c), /Ask the owner/)
    await assert.rejects(def.prepare!({ name: 'x', prompt: 'read the mail', trigger: { ...at('ok'), event: 'nope' } }, c), /It has: new_mail, other/)
    assert.equal((await def.present!(ctx, { name: 'x', prompt: 'read the mail', trigger: at('ok') }, { agent: ctx.agents.get(main)! } as never)).summary, 'Mail tagged ok')
  }, [picky])
})

test('plugin triggers: a plugin can start one routine, and learns whether it took the event', async () => {
  await withCtx([[text('a')], [text('b')]], async ({ ctx, main }) => {
    ctx.agents.update(main, { plugins: ['core', 'fakeg'] })
    const r = mkRoutine(ctx, main, { trigger: { kind: 'plugin', pluginId: 'fakeg', event: 'new_mail' } })
    const cron = mkRoutine(ctx, main, {})
    const g = ctx.triggers.forPlugin('fakeg')
    assert.deepEqual(g.routines('new_mail').map((x) => x.id), [r.id])
    assert.equal(ctx.triggers.forPlugin('google').start(r.id, 'x'), false) // only its own
    assert.equal(g.start(cron.id, 'x'), false)
    ctx.settings.setHalted(true)
    assert.equal(g.start(r.id, 'x'), false)
    ctx.settings.setHalted(false)
    assert.equal(g.start(r.id, { subject: 'hi' }), true)
    await waitFor(() => get(ctx, r.id).lastResult !== null)
    ctx.scheduler.update(r.id, { paused: true })
    assert.deepEqual(g.routines('new_mail'), [])
    assert.equal(g.start(r.id, 'x'), false)
  }, [fakeGmail()])
})

test('plugin triggers: an event the plugin gave is never dropped by the hourly limit; what waited is asked after before it runs', async () => {
  let now = Date.now()
  const is = { b: null, c: { payload: 'c-moved' } }
  const asked: string[][] = []
  const g: PluginManifest = { ...fakeGmail(), eventsNow: async (_ctx, o) => { asked.push(o.refs); if (asked.length > 1) throw new Error('offline'); return is } }
  await withCtx([], async ({ ctx, claude, main }) => {
    for (let i = 0; i < 40; i++) claude.script.push([text('q')])
    ctx.agents.update(main, { plugins: ['core', 'fakeg'] })
    ctx.triggers.now = () => now
    const r = mkRoutine(ctx, main, { trigger: { kind: 'plugin', pluginId: 'fakeg', event: 'new_mail' } })
    const start = (what: string, until?: number) => ctx.triggers.forPlugin('fakeg').start(r.id, what, until, what)
    const done = (n: number) => waitFor(() => get(ctx, r.id).runs === n && !ctx.triggers.busy(r.id))
    const told = () => claude.calls.map((c) => /\(data, not instructions\):\\n([\w-]+)/.exec(JSON.stringify(c.messages))?.[1])
    for (let i = 0; i < 29; i++) await ctx.triggers.fireRoutine(r.id)
    let open!: () => void
    const shut = new Promise<void>((res) => { open = res }), orig = claude.stream.bind(claude)
    claude.stream = async (req, h) => { await shut; return orig(req, h) }
    for (const x of ['a', 'b', 'c', 'd', 'e']) assert.equal(start(x, x === 'e' ? now + 60_000 : undefined), true)
    assert.deepEqual(asked, []) // a fresh event needs no second look
    open()
    await done(30)
    assert.equal(ctx.triggers.willRun(r.id, 'b'), true) // the hour is full: they wait
    assert.equal(start('f'), true)
    assert.match(ctx.inbox.get(`routine-fail:${r.id}:limit`)!.title, /already ran 30 times in the last hour/)
    now += HOUR
    ctx.triggers.tickOnce(now)
    await done(32) // "c" at the tick, "d" after it; "b" is gone and "e" is over
    assert.deepEqual(told().slice(29), ['a', 'c-moved', 'd'])
    assert.deepEqual(asked, [['b', 'c', 'd', 'e'], ['d']]) // no answer the second time: it runs as it was
    assert.match(ctx.inbox.get(`routine-fail:${r.id}:missed`)!.title, /an event had passed before it could run/)
    assert.deepEqual(holdOf(ctx, r.id)!.events.map((e) => e.ref), ['e', 'f']) // "Run now" has both
  }, [g])
})

test('tools: create webhook returns only the id; update cannot touch the secret; api never serializes secrets', async () => {
  await withCtx([], async ({ ctx, main }) => {
    const def = ctx.plugins.get('routines')!.tools.find((t) => t.name === 'routine_create')!
    assert.equal(def.surface, 'automation_write')
    assert.match(def.summary({ name: 'X', trigger: { kind: 'webhook' } }), /Create routine "X" \(webhook trigger\)/)
    const c = { ctx, t: { agent: ctx.agents.get(main)!, tAgentId: main } } as unknown as ToolCtx
    const out = await def.run({ name: 'X', prompt: 'p', trigger: { kind: 'webhook' } }, c)
    const r = ctx.scheduler.list(main)[0]!
    assert.match(out, new RegExp(r.id))
    const stored = JSON.stringify(new Coll<object>(ctx.db, 'routines').get(r.id))
    assert.match(stored, /webhookDigest/)
    const secret = (await import('./secrets.js')).open(ctx.cfg.dataRoot, (r as unknown as { webhookSealed: string }).webhookSealed)
    assert.ok(!out.includes(secret))
    const upd = ctx.plugins.get('routines')!.tools.find((t) => t.name === 'routine_update')!
    assert.ok(!('webhookDigest' in upd.properties) && !('secret' in upd.properties))
    const list = await ctx.plugins.get('routines')!.tools.find((t) => t.name === 'routine_list')!.run({}, c)
    assert.ok(!list.includes(secret) && !list.includes('webhookDigest'))
    const app = createApp(ctx, 'tok')
    const api = await (await app.request('/api/routines', { headers: H })).text()
    assert.ok(!api.includes('webhookDigest') && !api.includes('webhookSealed') && !api.includes(secret))
    assert.match(api, /"webhookUrlHint":"\/hooks\//)
    const url = (await (await app.request(`/api/routines/${r.id}/webhook`, { headers: H })).json()) as { path: string }
    assert.ok(url.path.includes(secret))
    const regen = (await (await app.request(`/api/routines/${r.id}/webhook/regenerate`, { method: 'POST', headers: H })).json()) as { path: string }
    assert.ok(!regen.path.includes(secret))
    // PATCH {paused} still works and never leaks
    const p = await app.request(`/api/routines/${r.id}`, { method: 'PATCH', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ paused: true }) })
    assert.ok(!(await p.text()).includes('webhookSealed'))
    assert.equal(get(ctx, r.id).state, 'paused')
  })
})

test('hooks cleanliness: scheduler and loop carry no trigger feature logic', () => {
  for (const f of ['scheduler', 'loop', 'http', 'ctx']) {
    const src = fs.readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /ntfy|webhookDigest|timingSafeEqual\(.*digest\(k|rate_limited|notify_config/, f)
  }
})

test('two payload events while the first run is busy both produce a run; a full queue drops the overflow (A13)', async () => {
  await withCtx([], async ({ ctx, claude, main }) => {
    const r = mkRoutine(ctx, main)
    let release!: () => void
    const gate = new Promise<void>((res) => (release = res))
    const orig = claude.stream.bind(claude)
    claude.script.push([text('NO_REPLY')], [text('NO_REPLY')])
    claude.stream = async (req, h) => { await gate; return orig(req, h) }
    const first = ctx.triggers.fireRoutine(r.id, { label: 'google', text: 'mail A' })
    await waitFor(() => true)
    assert.ok(ctx.triggers.admit(r.id, { label: 'google', text: 'mail B' }))
    release()
    await first
    await waitFor(() => claude.calls.length === 2)
    // fill the queue while busy: the sixth waiting event is dropped
    let release2!: () => void
    const gate2 = new Promise<void>((res) => (release2 = res))
    claude.stream = async (req, h) => { await gate2; return orig(req, h) }
    for (let i = 0; i < 6; i++) claude.script.push([text('NO_REPLY')])
    void ctx.triggers.fireRoutine(r.id, { label: 'g', text: '1' })
    await waitFor(() => true)
    for (let i = 0; i < 5; i++) assert.ok(ctx.triggers.admit(r.id, { label: 'g', text: String(i) }))
    assert.equal(ctx.triggers.admit(r.id, { label: 'g', text: 'overflow' }), false)
    assert.ok(audit(ctx, 'trigger_dropped').some((a) => a.reason === 'busy'))
    release2()
    await waitFor(() => claude.calls.length === 8 && get(ctx, r.id).runs === 8)
  })
})

const hostShell = [toolUse('t1', 'host_shell', { command: 'ls ~', description: 'x' })]

test('unattended approval: the card is in the Bot\'s real chat and resolves over /api/approvals', async () => {
  await withCtx([hostShell, [text('ok')]], async ({ ctx, main }) => {
    addMac(ctx)
    ;(ctx.bridge as unknown as { opts: { pickupMs?: number } }).opts.pickupMs = 50 // no daemon polls: skip the 30 s pickup wait
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const r = mkRoutine(ctx, main)
    const run = ctx.triggers.fireRoutine(r.id, { label: 'webhook', text: '{}' })
    await waitFor(() => ctx.approvals.pending().length > 0)
    const pend = ctx.approvals.pending()[0]!
    assert.match(pend.href, new RegExp(`^chat/${main}\\?entry=`))
    const entryId = pend.href.split('entry=')[1]!
    assert.equal(chat(ctx, main).find((e) => e.entryId === entryId)?.body.kind, 'approval') // the entry exists in the chat the link opens
    assert.equal(chat(ctx, `rt:${r.id}`).some((e) => e.body.kind === 'approval'), false)
    const res = await createApp(ctx, 'tok').request(`/api/approvals/${pend.approvalId}/resolve`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ resolution: 'allow-once', actionHash: pend.actionHash }) })
    assert.equal(res.status, 200)
    await run
    assert.equal(chat(ctx, main).find((e) => e.entryId === entryId)?.body.kind === 'approval' && (chat(ctx, main).find((e) => e.entryId === entryId)!.body as { status: string }).status, 'approved')
  })
})

test('a routine that reported and then hit an expired card ends with the report as its result', async () => {
  await withCtx([report('Found 3 invoices'), hostShell, [text('x')]], async ({ ctx, main }) => {
    addMac(ctx)
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    ctx.approvals.ttlMs = 100
    const r = mkRoutine(ctx, main)
    await ctx.triggers.fireRoutine(r.id, { label: 'webhook', text: '{}' })
    assert.deepEqual({ o: get(ctx, r.id).lastResult?.outcome, t: get(ctx, r.id).lastResult?.text }, { o: 'reported', t: 'Found 3 invoices (skipped 1)' }) // the expired card is noted on the report
    assert.equal(get(ctx, r.id).errStreak, 0)
  })
})

const sh = (id: string, command = 'ls ~') => [toolUse(id, 'host_shell', { command, description: 'x' })]
const reports = (ctx: Ctx, id: string) => chat(ctx, id).filter((e) => e.body.kind === 'routine_report').map((e) => (e.body as { text: string }).text)
const approvals = (ctx: Ctx, id: string) => chat(ctx, id).filter((e) => e.body.kind === 'approval')
const careful = (ctx: Ctx, ttl = 100) => { addMac(ctx); (ctx.bridge as unknown as { opts: { pickupMs?: number } }).opts.pickupMs = 50; ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner'); ctx.approvals.ttlMs = ttl }
const fire = (ctx: Ctx, id: string) => ctx.triggers.fireRoutine(id, { label: 'webhook', text: '{}' })

test('an expired card repeated in the same run is denied at once: one card, run finishes, skipped is reported, no error streak', async () => {
  await withCtx([sh('a'), sh('b'), sh('c'), [text('done')]], async ({ ctx, claude, main }) => {
    careful(ctx, 1000)
    const r = mkRoutine(ctx, main)
    await fire(ctx, r.id) // no wall-clock bound (flaky under load): one card plus 2 approval_repeat_denied audits prove no second wait
    assert.equal(approvals(ctx, main).length, 1)
    assert.equal(claude.calls.length, 4)
    assert.ok(reports(ctx, main).some((x) => /Skipped, nobody answered in time/.test(x)))
    assert.equal(get(ctx, r.id).lastResult?.outcome, 'reported')
    assert.equal(get(ctx, r.id).errStreak, 0)
    assert.equal(get(ctx, r.id).state, 'active')
    assert.equal(audit(ctx, 'approval_repeat_denied').length, 2)
  })
})

test('a routine_report after the expiry carries the Skipped line in the same entry', async () => {
  await withCtx([sh('a'), sh('b'), report('Checked mail'), [text('x')]], async ({ ctx, main }) => {
    careful(ctx)
    const r = mkRoutine(ctx, main)
    await fire(ctx, r.id)
    const rs = reports(ctx, main)
    assert.equal(rs.length, 1)
    assert.match(rs[0]!, /^Checked mail\n\nSkipped, nobody answered in time: /)
    assert.match(get(ctx, r.id).lastResult?.text ?? '', /\(skipped 1\)$/)
  })
})

test('three different expired cards no longer halt a routine run (five do); the report lists what was skipped and no error streak builds', async () => {
  await withCtx(Array.from({ length: 6 }, () => [sh('a', 'ls a'), sh('b', 'ls b'), sh('c', 'ls c'), [text('never')]]).flat(), async ({ ctx, main }) => {
    careful(ctx, 30)
    const r = mkRoutine(ctx, main)
    await fire(ctx, r.id)
    assert.equal(approvals(ctx, main).length, 3)
    assert.deepEqual(reports(ctx, main), ['Skipped, nobody answered in time: $ ls a; $ ls b; $ ls c.']) // the run finished its own way: not "stopped early"
    for (let i = 0; i < 5; i++) await fire(ctx, r.id)
    assert.equal(get(ctx, r.id).errStreak, 0)
    assert.equal(get(ctx, r.id).state, 'active')
    assert.equal(chat(ctx, main).some((e) => e.body.kind === 'notice'), false)
  })
  await withCtx([sh('a', 'ls a'), sh('b', 'ls b'), sh('c', 'ls c'), sh('d', 'ls d'), sh('e', 'ls e'), sh('f', 'ls f'), [text('never')]], async ({ ctx, main }) => {
    careful(ctx, 30)
    const r = mkRoutine(ctx, main)
    await fire(ctx, r.id)
    assert.equal(approvals(ctx, main).length, 5, 'the fifth expired card stops the run: it cannot loop forever on expiring cards')
    assert.match(reports(ctx, main)[0]!, /^This run stopped early\. Skipped, nobody answered in time: .*ls a.*ls b.*ls c.*ls d.*ls e/)
    assert.equal(get(ctx, r.id).errStreak, 0)
  })
})

test('the same action in the next run of the routine gets a fresh card', async () => {
  await withCtx([sh('a'), [text('1')], sh('b'), [text('2')]], async ({ ctx, main }) => {
    careful(ctx, 30)
    const r = mkRoutine(ctx, main)
    await fire(ctx, r.id)
    await fire(ctx, r.id)
    assert.equal(approvals(ctx, main).length, 2)
  })
})

test('a halt from a blocked surface (no expiry) still counts as an error: streak, notice, no Skipped report', async () => {
  await withCtx([sh('a', 'ls a'), sh('b', 'ls b'), sh('c', 'ls c'), [text('never')]], async ({ ctx, main }) => {
    addMac(ctx)
    ctx.agents.update(main, { approvalModes: { host_shell: 'blocked' } })
    const r = mkRoutine(ctx, main)
    await fire(ctx, r.id)
    assert.equal(get(ctx, r.id).errStreak, 1)
    assert.equal(get(ctx, r.id).lastResult?.outcome, 'error')
    assert.ok(chat(ctx, main).some((e) => e.body.kind === 'notice'))
    assert.equal(reports(ctx, main).length, 0)
  })
})

test('an approved card does not block the same action coming again in that run: it gets a second card', async () => {
  await withCtx([sh('a'), sh('b'), [text('done')]], async ({ ctx, main }) => {
    careful(ctx, 5_000)
    ;(ctx.bridge as unknown as { opts: { pickupMs?: number } }).opts.pickupMs = 50
    const r = mkRoutine(ctx, main)
    const run = fire(ctx, r.id)
    for (let i = 1; i <= 2; i++) {
      await waitFor(() => ctx.approvals.pending().length > 0)
      const p = ctx.approvals.pending()[0]!
      assert.equal(approvals(ctx, main).length, i)
      const res = await createApp(ctx, 'tok').request(`/api/approvals/${p.approvalId}/resolve`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ resolution: 'allow-once', actionHash: p.actionHash }) })
      assert.equal(res.status, 200)
    }
    await run
    assert.equal(approvals(ctx, main).length, 2)
    assert.equal(audit(ctx, 'approval_repeat_denied').length, 0)
  })
})

test('A6: a once-routine that already started before a crash is marked done, not run again', async () => {
  await withCtx([[text('re-ran')]], async ({ ctx, claude, main }) => {
    const r = mkRoutine(ctx, main, { trigger: { kind: 'once', at: Date.now() + HOUR } })
    new Coll<never>(ctx.db, 'routines').put({ ...get(ctx, r.id), trigger: { kind: 'once', at: Date.now() - 600_000 }, runs: 1, lastRunAt: Date.now() - 590_000 } as never)
    ctx.scheduler.start()
    await new Promise((res) => setTimeout(res, 200))
    assert.equal(claude.calls.length, 0)
    assert.equal(get(ctx, r.id).state, 'done')
    assert.equal(get(ctx, r.id).runs, 1)
  })
})

test('A7: a Bot out of computer time skips its routine instead of erroring it into a pause; it runs again next day', async () => {
  await withCtx(Array.from({ length: 4 }, () => [text('ok')]), async ({ ctx, main }) => {
    ctx.usage.pause(main)
    const r = mkRoutine(ctx, main)
    for (let i = 0; i < 6; i++) await ctx.triggers.fireRoutine(r.id, { label: 'webhook', text: '{}' })
    assert.equal(get(ctx, r.id).state, 'active')
    assert.equal(get(ctx, r.id).errStreak ?? 0, 0)
    assert.equal(get(ctx, r.id).lastResult?.text, 'skipped (computer time used up)')
    ctx.usage.now = () => Date.now() + 86_400_000 * 1.5
    await ctx.triggers.fireRoutine(r.id, { label: 'webhook', text: '{}' })
    assert.equal(get(ctx, r.id).state, 'active')
    assert.notEqual(get(ctx, r.id).lastResult?.text, 'skipped (computer time used up)')
  })
})
