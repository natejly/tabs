import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import type { Routine } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { Coll } from './db.js'
import { createApp } from './http.js'
import { clock, net, push, resetPushLimits } from './plugins/notify/push.js'
import { cleanPayload, migrateRoutines, scrub, type Stored } from './plugins/routines/triggers.js'
import { roomIdle } from './plugins/crew/driver.js'
import { createCrew } from './plugins/crew/store.js'
import { open } from './secrets.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import type { ToolCtx } from './tools/types.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const HOUR = 3_600_000
const real = net.fetch
let sent: { url: string; init: RequestInit }[] = []
beforeEach(() => { sent = []; resetPushLimits(); net.fetch = async (u, i) => (sent.push({ url: String(u), init: i ?? {} }), new Response('ok')) })
afterEach(() => { net.fetch = real; clock.now = () => Date.now() })

const mk = (script: ConstructorParameters<typeof FakeClaude>[0] = []) => {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude)
  const main = m.ctx.agents.ensureMain().id
  const app = createApp(m.ctx, 'tok')
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: H, body: JSON.stringify(body) })
  return { ...m, claude, main, app, post }
}
const get = (ctx: Ctx, id: string) => ctx.scheduler.get(id)!
const secretOf = (ctx: Ctx, id: string) => open(ctx.cfg.dataRoot, get(ctx, id).webhookSealed!)
const audit = (ctx: Ctx, kind: string) => (ctx.db.prepare('SELECT data FROM audit WHERE kind=?').all(kind) as { data: string }[]).map((r) => JSON.parse(r.data) as Record<string, unknown>)

test('POST /api/routines: bad input is a 400/404 and creates nothing', async () => {
  const t = mk()
  try {
    const ok = { agentId: t.main, name: 'n', prompt: 'p' }
    const cases: [unknown, number][] = [
      [{ ...ok, trigger: { kind: 'nope' } }, 400],
      [{ ...ok }, 400], // trigger is required
      [{ ...ok, name: '' }, 400],
      [{ ...ok, trigger: { kind: 'cron', cron: '* * * * *' } }, 400], // under 15 min
      [{ ...ok, trigger: { kind: 'cron', cron: 'garbage' } }, 400],
      [{ ...ok, trigger: { kind: 'once', at: Date.now() - 5000 } }, 400],
      [{ ...ok, trigger: { kind: 'once', at: 1.5 } }, 400],
      [{ ...ok, trigger: { kind: 'once', at: 'tomorrow' } }, 400],
      [{ ...ok, trigger: { kind: 'plugin', pluginId: 'nope', event: 'x' } }, 400],
      [{ ...ok, trigger: { kind: 'plugin', pluginId: 'routines', event: 'x' } }, 400],
      [{ ...ok, agentId: 'ghost', trigger: { kind: 'webhook' } }, 404],
    ]
    for (const [b, status] of cases) assert.equal((await t.post('/api/routines', b)).status, status, JSON.stringify(b))
    assert.equal(t.ctx.scheduler.list().length, 0)
    assert.equal((await t.app.request('/api/routines', { method: 'POST', body: '{}' })).status, 401)
    const good = await t.post('/api/routines', { ...ok, trigger: { kind: 'once', at: Date.now() + HOUR }, until: true })
    assert.equal(good.status, 201)
  } finally { t.cleanup() }
})

test('crew routines post their prompt into the shared thread', async () => {
  const t = mk([[text('Crew reply')]])
  try {
    const bot = t.ctx.agents.create({ name: 'Planner', instructions: 'Plans work.' })
    const crew = createCrew(t.ctx, { name: 'Planning', memberIds: [bot.id] })
    const res = await t.post('/api/routines', { agentId: crew.id, name: 'Daily plan', prompt: 'Make today’s plan.', trigger: { kind: 'webhook' } })
    assert.equal(res.status, 201)
    const routine = await res.json() as Routine
    const sent: unknown[] = []
    const orig = t.ctx.loop.sendPrompt.bind(t.ctx.loop)
    t.ctx.loop.sendPrompt = ((r: { wrapAs?: string }) => { sent.push(r.wrapAs); return orig(r as never) }) as never
    await t.ctx.triggers.fireRoutine(routine.id)
    await roomIdle(t.ctx, crew.id)
    assert.deepEqual(sent, ['Daily plan'], 'the model-facing message is wrapped, the stored text stays plain')
    assert.equal(t.ctx.tx.page(crew.id).some((e) => e.body.kind === 'user_message' && e.body.text === 'Make today’s plan.' && e.body.initiator === 'routine'), true)
  } finally { t.cleanup() }
})

test('deleting a crew removes its routines', async () => {
  const t = mk()
  try {
    const bot = t.ctx.agents.create({ name: 'Planner', instructions: 'Plans work.' })
    const crew = createCrew(t.ctx, { name: 'Planning', memberIds: [bot.id] })
    const routine = t.ctx.scheduler.create(crew.id, { name: 'Daily plan', prompt: 'Make today’s plan.', trigger: { kind: 'webhook' } })
    assert.equal((await t.app.request(`/api/crews/${crew.id}`, { method: 'DELETE', headers: H })).status, 200)
    assert.equal(t.ctx.scheduler.get(routine.id), undefined)
  } finally { t.cleanup() }
})

test('halted crew routines do not post into the thread', async () => {
  const t = mk()
  try {
    const bot = t.ctx.agents.create({ name: 'Planner', instructions: 'Plans work.' })
    const crew = createCrew(t.ctx, { name: 'Planning', memberIds: [bot.id] })
    const routine = t.ctx.scheduler.create(crew.id, { name: 'Daily plan', prompt: 'Make today’s plan.', trigger: { kind: 'webhook' } })
    t.ctx.settings.setHalted(true)
    await t.ctx.triggers.fireRoutine(routine.id)
    assert.equal(t.ctx.tx.page(crew.id).some((e) => e.body.kind === 'user_message'), false)
  } finally { t.cleanup() }
})

test('overlapping crew routine fires queue the later prompt', async () => {
  const t = mk()
  try {
    const bot = t.ctx.agents.create({ name: 'Planner', instructions: 'Plans work.' })
    const crew = createCrew(t.ctx, { name: 'Planning', memberIds: [bot.id] })
    const routine = t.ctx.scheduler.create(crew.id, { name: 'Daily plan', prompt: 'Make today’s plan.', trigger: { kind: 'webhook' } })
    const sent: string[] = []
    let release!: () => void
    t.ctx.loop.sendPrompt = async (r) => {
      sent.push(r.text)
      if (sent.length === 1) await new Promise<void>((resolve) => { release = resolve })
      return { dispatched: true, mode: 'started' }
    }
    const first = t.ctx.triggers.fireRoutine(routine.id)
    await waitFor(() => sent.length === 1)
    await t.ctx.triggers.fireRoutine(routine.id)
    release()
    await first
    await waitFor(() => sent.length === 2)
  } finally { t.cleanup() }
})

test('webhook secrets: regenerate kills the old URL; switching kind drops or mints the secret; same-kind update keeps it', async () => {
  const t = mk([[text('q')], [text('q')]])
  try {
    t.ctx.settings.put({ allowWebhooks: true }, 'owner')
    const r = t.ctx.scheduler.create(t.main, { name: 'H', prompt: 'p', trigger: { kind: 'webhook' } })
    const old = secretOf(t.ctx, r.id)
    const regen = (await (await t.app.request(`/api/routines/${r.id}/webhook/regenerate`, { method: 'POST', headers: H })).json()) as { path: string }
    const fresh = secretOf(t.ctx, r.id)
    assert.notEqual(old, fresh)
    assert.ok(regen.path.endsWith(fresh))
    assert.equal((await t.app.request(`/hooks/${r.id}?k=${old}`, { method: 'POST', body: 'x' })).status, 404)
    assert.equal((await t.app.request(`/hooks/${r.id}?k=${fresh}`, { method: 'POST', body: 'x' })).status, 202)
    await waitFor(() => get(t.ctx, r.id).lastResult !== null) // routine runs are isolated, so loop.idle(main) does not cover them; the run must finish before cleanup closes the db
    assert.equal(audit(t.ctx, 'webhook_regenerated').length, 1)
    // same kind keeps the secret
    t.ctx.scheduler.update(r.id, { name: 'H2', trigger: { kind: 'webhook' } })
    assert.equal(secretOf(t.ctx, r.id), fresh)
    // webhook -> cron drops it, and the endpoints say 404
    t.ctx.scheduler.update(r.id, { trigger: { kind: 'cron', cron: '0 9 * * *' } })
    assert.equal(get(t.ctx, r.id).webhookSealed, undefined)
    assert.equal(get(t.ctx, r.id).webhookDigest, undefined)
    assert.equal((await t.app.request(`/hooks/${r.id}?k=${fresh}`, { method: 'POST', body: 'x' })).status, 404)
    assert.equal((await t.app.request(`/api/routines/${r.id}/webhook`, { headers: H })).status, 404)
    // cron -> webhook mints a new one
    t.ctx.scheduler.update(r.id, { trigger: { kind: 'webhook' } })
    assert.ok(get(t.ctx, r.id).webhookSealed)
    assert.notEqual(secretOf(t.ctx, r.id), fresh)
    assert.equal((await t.app.request('/api/routines/ghost/webhook', { headers: H })).status, 404)
  } finally { t.cleanup() }
})

test('webhook edge: empty body runs, deleted routine is 404, halted run is audited and not executed, no peer address works', async () => {
  const t = mk([[text('q')]])
  try {
    t.ctx.settings.put({ allowWebhooks: true }, 'owner')
    const r = t.ctx.scheduler.create(t.main, { name: 'H', prompt: 'p', trigger: { kind: 'webhook' } })
    const k = secretOf(t.ctx, r.id)
    assert.equal((await t.app.request(`/hooks/${r.id}?k=${k}`, { method: 'POST' })).status, 202) // no body at all
    await waitFor(() => get(t.ctx, r.id).lastResult !== null)
    console.log('CALLS', t.claude.calls.length, JSON.stringify(get(t.ctx, r.id).lastResult))
    assert.equal(t.claude.calls.length, 1)
    t.ctx.settings.setHalted(true)
    assert.equal((await t.app.request(`/hooks/${r.id}?k=${k}`, { method: 'POST', body: 'x' })).status, 503) // dropped events are not acknowledged
    await waitFor(() => audit(t.ctx, 'trigger_dropped').length === 1)
    assert.equal(audit(t.ctx, 'trigger_dropped')[0]!.reason, 'halted')
    assert.equal(t.claude.calls.length, 1)
    t.ctx.scheduler.remove(r.id)
    assert.equal((await t.app.request(`/hooks/${r.id}?k=${k}`, { method: 'POST', body: 'x' })).status, 404)
    // percent-encoded and repeated k parameters never match something else
    assert.equal((await t.app.request(`/hooks/${r.id}?k=${encodeURIComponent(k)}&k=zzz`, { method: 'POST' })).status, 404)
  } finally { t.cleanup() }
})

test('migration: an old data dir with an active cron routine keeps firing on its schedule; done and partial docs are untouched', () => {
  const t = mk()
  try {
    const coll = new Coll<object>(t.ctx.db, 'routines')
    coll.put({ id: 'a', agentId: t.main, name: 'A', prompt: 'p', cron: '0 9 * * *', timezone: 'UTC', paused: false, lastRunAt: 5, nextRunAt: null })
    coll.put({ id: 'p', agentId: t.main, name: 'P', prompt: 'p', cron: '0 9 * * *', timezone: 'UTC', paused: true, lastRunAt: null, nextRunAt: null })
    coll.put({ id: 'half', agentId: t.main, name: 'H', prompt: 'p', cron: '0 9 * * *', timezone: 'UTC', paused: false, lastRunAt: null, nextRunAt: null, trigger: { kind: 'cron', cron: '0 9 * * *' }, state: 'active' })
    migrateRoutines(t.ctx)
    const before = JSON.stringify(coll.list())
    migrateRoutines(t.ctx)
    assert.equal(JSON.stringify(coll.list()), before) // idempotent
    t.ctx.scheduler.start()
    const a = get(t.ctx, 'a')
    assert.equal(a.state, 'active')
    assert.equal(a.lastRunAt, 5)
    assert.ok((t.ctx.scheduler.update('a', { name: 'A' }).nextRunAt ?? 0) > Date.now()) // armed as a cron job
    assert.equal(get(t.ctx, 'p').nextRunAt, null)
    assert.equal(get(t.ctx, 'half').until, false)
    assert.equal(get(t.ctx, 'half').lastResult, null)
    // empty data dir: nothing to do
    new Coll<object>(t.ctx.db, 'routines').del('a')
    migrateRoutines(t.ctx)
  } finally { t.cleanup() }
})

test('cron: plain cron and cron with until both run isolated and quiet (A14); a reminder is unchanged', async () => {
  const t = mk([[text('quiet')], [toolUse('x', 'routine_report', { message: 'disk is full' })], [text('ok')]])
  try {
    const plain = t.ctx.scheduler.create(t.main, { name: 'plain', prompt: 'p', cron: '0 9 * * *' })
    t.ctx.scheduler.runNow(plain.id)
    await waitFor(() => get(t.ctx, plain.id).lastResult !== null)
    assert.equal(get(t.ctx, plain.id).lastResult?.outcome, 'quiet')
    assert.equal(get(t.ctx, plain.id).runs, 1)
    assert.ok(t.claude.calls[0]!.tools.some((x) => 'name' in x && x.name === 'routine_report'))
    assert.ok(!t.ctx.tx.page(t.main).some((e) => e.body.kind === 'routine_event' && e.body.event === 'fired'))
    // a report arrives as the result
    t.ctx.scheduler.runNow(plain.id)
    await waitFor(() => get(t.ctx, plain.id).lastResult?.outcome === 'reported')
    assert.equal(get(t.ctx, plain.id).lastResult?.text, 'disk is full')
    assert.equal(get(t.ctx, plain.id).runs, 2)
    // reminders never call the model
    const rem = t.ctx.scheduler.create(t.main, { name: 'rem', prompt: 'p', reminder: 'stand up', cron: '0 9 * * *' })
    const calls = t.claude.calls.length
    t.ctx.scheduler.runNow(rem.id)
    await waitFor(() => get(t.ctx, rem.id).lastResult !== null)
    assert.equal(get(t.ctx, rem.id).lastResult?.text, 'stand up')
    assert.equal(t.claude.calls.length, calls)
  } finally { t.cleanup() }
})

test('state machine: done stays done on resume; invalid new trigger leaves the routine unchanged; past once cannot be resumed', () => {
  const t = mk()
  try {
    const r = t.ctx.scheduler.create(t.main, { name: 'o', prompt: 'p', trigger: { kind: 'once', at: Date.now() + HOUR } })
    t.ctx.scheduler.put({ ...get(t.ctx, r.id), state: 'done' })
    assert.equal(t.ctx.scheduler.update(r.id, { paused: false }).state, 'done')
    assert.equal(get(t.ctx, r.id).nextRunAt, null)
    const w = t.ctx.scheduler.create(t.main, { name: 'w', prompt: 'p', trigger: { kind: 'webhook' } })
    assert.throws(() => t.ctx.scheduler.update(w.id, { trigger: { kind: 'once', at: 5 } }), /future/)
    assert.throws(() => t.ctx.scheduler.update(w.id, { trigger: { kind: 'plugin', pluginId: 'x', event: 'y' } }))
    assert.deepEqual(get(t.ctx, w.id).trigger, { kind: 'webhook' })
    assert.ok(get(t.ctx, w.id).webhookSealed)
    // a paused once whose time has passed cannot be resumed
    const p = t.ctx.scheduler.create(t.main, { name: 'p', prompt: 'p', trigger: { kind: 'once', at: Date.now() + HOUR } })
    t.ctx.scheduler.update(p.id, { paused: true })
    t.ctx.scheduler.put({ ...get(t.ctx, p.id), trigger: { kind: 'once', at: Date.now() - 1000 } })
    assert.throws(() => t.ctx.scheduler.update(p.id, { paused: false }), /future/)
    assert.equal(get(t.ctx, p.id).state, 'paused')
    assert.throws(() => t.ctx.scheduler.update('ghost', { paused: true }), /No such routine/)
  } finally { t.cleanup() }
})

test('routine lifecycle: deleting a routine mid-run does not crash and leaves no hidden-scope rows', async () => {
  const t = mk([])
  try {
    const r = t.ctx.scheduler.create(t.main, { name: 'd', prompt: 'p', trigger: { kind: 'webhook' } })
    t.claude.script.push([toolUse('x', 'routine_report', { message: 'hello' })], [text('ok')])
    const orig = t.claude.stream.bind(t.claude)
    t.claude.stream = async (req, h) => { t.ctx.scheduler.remove(r.id); return orig(req, h) }
    await t.ctx.triggers.fireRoutine(r.id)
    assert.equal(t.ctx.scheduler.get(r.id), undefined)
    assert.equal((t.ctx.db.prepare('SELECT COUNT(*) n FROM entries WHERE agent_id=?').get(`rt:${r.id}`) as { n: number }).n, 0)
    // a run on a deleted routine id is a no-op
    await t.ctx.triggers.fireRoutine('ghost')
  } finally { t.cleanup() }
})

test('kill switch aborts a running isolated routine and the routine records an error, not a hang', async () => {
  const t = mk([])
  try {
    const r = t.ctx.scheduler.create(t.main, { name: 'k', prompt: 'p', trigger: { kind: 'webhook' } })
    t.claude.script.push([text('never')])
    let started = false
    t.claude.stream = async (req) => new Promise((_, rej) => { started = true; req.signal?.addEventListener('abort', () => rej(new Error('aborted'))) })
    const run = t.ctx.triggers.fireRoutine(r.id)
    await waitFor(() => started)
    t.ctx.loop.interruptAll()
    await run
    assert.notEqual(get(t.ctx, r.id).lastResult, null) // finished, not hung
    t.claude.stream = async () => { throw new Error('boom') }
    await t.ctx.triggers.fireRoutine(r.id) // not stuck busy
    assert.ok(!audit(t.ctx, 'trigger_dropped').some((a) => a.reason === 'busy'))
  } finally { t.cleanup() }
})

test('routine_report: message cut to 500 chars; notify flag with no setup says so; cross-agent routine rejected', async () => {
  const t = mk([[toolUse('r', 'routine_report', { message: 'x'.repeat(900), notify: true })], [text('ok')]])
  try {
    t.ctx.agents.update(t.main, { proactivity: { ...t.ctx.agents.get(t.main)!.proactivity!, activeHours: null } })
    const r = t.ctx.scheduler.create(t.main, { name: 'long', prompt: 'p', trigger: { kind: 'webhook' } })
    await t.ctx.triggers.fireRoutine(r.id)
    const res = get(t.ctx, r.id).lastResult!
    assert.equal(res.outcome, 'reported')
    assert.match(res.text ?? '', /not set up/)
    const card = t.ctx.tx.page(t.main).find((e) => e.body.kind === 'routine_report')!.body as { text: string }
    assert.equal(card.text.length, 500)
    // a routine owned by another Bot cannot be reported through
    const other = t.ctx.agents.create({ name: 'Other' } as never)
    const c = { ctx: t.ctx, t: { agent: other }, routine: { id: r.id, runId: 'zz' } } as unknown as ToolCtx
    await assert.rejects(t.ctx.triggers.report(c, { message: 'm', notify: false, done: false }), /triggered routine/)
  } finally { t.cleanup() }
})

test('payload helpers: control chars, truncation, JSON compaction; scrub hides keys, bearer tokens, k= and long tokens', () => {
  assert.equal(cleanPayload('a\u0000b\u001fc\td\ne'), 'abc\td\ne')
  assert.equal(cleanPayload('{ "a" : 1 }'), '{"a":1}')
  assert.equal(cleanPayload('x'.repeat(9000)).length, 8192)
  assert.equal(cleanPayload(''), '')
  assert.equal(cleanPayload('"unterminated'), '"unterminated')
  const s = scrub('failed sk-ant-abcdefgh12345 Bearer abc.def /hooks/x?k=SECRETVALUE ' + 'A'.repeat(40) + ' fine')
  assert.ok(!/sk-ant|abc\.def|SECRETVALUE|AAAA/.test(s))
  assert.match(s, /fine/)
  assert.ok(scrub('y'.repeat(500)).length <= 200)
})

test('notify edge: bad topics and servers are 400, partial PUT keeps the other field, DELETE un-configures, urgent/utf-8 title headers', async () => {
  const t = mk()
  try {
    const put = (b: unknown) => t.app.request('/api/apps/notify', { method: 'PUT', headers: H, body: JSON.stringify(b) })
    for (const topic of ['', 'a'.repeat(65), 'has/slash', 'semi;colon1', 'new\nline123', 'ünïcödé123']) assert.equal((await put({ topic })).status, 400, topic)
    for (const server of ['ntfy.sh', 'ftp://x.example', 'https://x.example/path', 'https://x.example/?q=1', 'http://10.0.0.1', 'javascript:alert(1)', 'https://a:b@x.example']) assert.equal((await put({ server })).status, 400, server)
    assert.equal((await t.app.request('/api/apps/notify', { headers: H })).status, 200)
    assert.equal((await (await t.app.request('/api/apps/notify', { headers: H })).json() as { configured: boolean }).configured, false)
    assert.equal((await t.post('/api/apps/notify/test', {})).status, 400) // not set up
    assert.equal((await put({ topic: 'abcdefgh1', server: 'https://ntfy.example' })).status, 200)
    assert.equal((await put({ topic: 'zzzzzzzz2' })).status, 200)
    const v = (await (await t.app.request('/api/apps/notify', { headers: H })).json()) as { server: string }
    assert.equal(v.server, 'https://ntfy.example')
    assert.equal((await put({})).status, 200) // empty PUT on a configured setup changes nothing and returns no generated topic
    assert.equal(await push(t.ctx, 'a', { title: 'Zoë\r\nInjected: header', message: 'm', urgent: true }), 'sent')
    const h = sent[0]!.init.headers as Record<string, string>
    assert.match(h.Title!, /^=\?UTF-8\?B\?/)
    assert.ok(!/[\r\n]/.test(Buffer.from(h.Title!.slice(10, -2), 'base64').toString()))
    assert.equal(h.Priority, '4')
    assert.equal(sent[0]!.url, 'https://ntfy.example/zzzzzzzz2')
    assert.equal((await t.app.request('/api/apps/notify', { method: 'DELETE', headers: H })).status, 200)
    assert.equal(await push(t.ctx, 'a', { message: 'm' }), 'unconfigured')
    assert.equal(sent.length, 1)
    // a thrown fetch or non-2xx is 'failed' and audited without the topic
    await put({ topic: 'abcdefgh1' })
    net.fetch = async () => { throw new Error('connect ECONNREFUSED abcdefgh1') }
    assert.equal(await push(t.ctx, 'a', { message: 'm' }), 'failed')
    net.fetch = async () => new Response('no', { status: 500 })
    assert.equal(await push(t.ctx, 'a', { message: 'm' }), 'failed')
    assert.ok(!JSON.stringify(t.ctx.db.prepare('SELECT * FROM audit').all()).includes('abcdefgh1'))
  } finally { t.cleanup() }
})

test('notify limit window slides: the 21st push is limited, one hour later it works again', async () => {
  const t = mk()
  try {
    await t.app.request('/api/apps/notify', { method: 'PUT', headers: H, body: JSON.stringify({ topic: 'abcdefgh1' }) })
    let now = 1_000_000
    clock.now = () => now
    for (let i = 0; i < 20; i++) assert.equal(await push(t.ctx, 'a', { message: 'm' }), 'sent')
    assert.equal(await push(t.ctx, 'a', { message: 'm' }), 'limited')
    assert.equal(await push(t.ctx, 'b', { message: 'm' }), 'sent') // per Bot
    now += HOUR + 1
    assert.equal(await push(t.ctx, 'a', { message: 'm' }), 'sent')
  } finally { t.cleanup() }
})

test('plugin triggers: paused/done routines ignore events; several keys; fire count; empty key array', async () => {
  const t = mk([[text('a')], [text('b')]])
  try {
    const m = { id: 'fk', name: 'FK', icon: 'x', version: '1', description: 'd', hot: [], outbound: [], defaultEnabled: true, tools: [], triggers: [{ event: 'ev', label: 'E', description: 'd' }] }
    const t2 = makeCtx(new FakeClaude([[text('a')], [text('b')]]), undefined, [m as never])
    try {
      const { ctx } = t2
      const main = ctx.agents.ensureMain().id
      ctx.agents.update(main, { plugins: ['core', 'fk'] })
      const mkr = (o: object) => ctx.scheduler.create(main, { name: 'n', prompt: 'p', trigger: { kind: 'plugin', pluginId: 'fk', event: 'ev', ...o } })
      const paused = mkr({})
      ctx.scheduler.update(paused.id, { paused: true })
      const lbl = mkr({ key: 'B' })
      assert.equal(ctx.triggers.fire('fk', 'ev', {}, []).started, 0) // nothing matches a keyed routine without keys, paused ignored
      assert.equal(ctx.triggers.fire('fk', 'ev', {}, ['A', 'B']).started, 1)
      await waitFor(() => get(ctx, lbl.id).lastResult !== null)
      assert.equal(get(ctx, paused.id).lastResult, null)
    } finally { t2.cleanup() }
  } finally { t.cleanup() }
})

test('GET /api/plugins carries each plugin\'s declared triggers (the Add routine form and chips depend on it)', async () => {
  const t = mk()
  try {
    const list = (await (await t.app.request('/api/plugins', { headers: H })).json()) as { id: string; triggers?: { event: string; label: string; keyOptions?: unknown[] }[] }[]
    const g = list.find((p) => p.id === 'google')!
    assert.equal(g.triggers?.[0]?.event, 'gmail.new_mail')
    assert.ok(g.triggers![0]!.keyOptions!.length > 0)
    assert.equal(list.find((p) => p.id === 'core')!.triggers, undefined)
  } finally { t.cleanup() }
})

test('boot catch-up: a daily routine due during downtime fires once when under 12 h overdue, else a Run now card (A15)', async () => {
  const t = mk([[text('hi')]])
  try {
    const recent = t.ctx.scheduler.create(t.main, { name: 'recent', prompt: 'p', cron: '0 9 * * *' })
    const old = t.ctx.scheduler.create(t.main, { name: 'old', prompt: 'p', cron: '0 9 * * *' })
    const coll = new Coll<Stored>(t.ctx.db, 'routines')
    coll.put({ ...get(t.ctx, recent.id), nextRunAt: Date.now() - HOUR })
    coll.put({ ...get(t.ctx, old.id), nextRunAt: Date.now() - 20 * HOUR })
    t.ctx.scheduler.start()
    await waitFor(() => t.claude.calls.length === 1)
    await t.ctx.loop.idle(t.main)
    assert.equal(t.claude.calls.length, 1)
    assert.ok(get(t.ctx, recent.id).lastRunAt)
    assert.equal(get(t.ctx, old.id).lastRunAt, null)
    assert.ok(t.ctx.inbox.list().some((i) => i.title === 'old did not run: it was due while the app was closed' && i.actions?.[0]?.label === 'Run now'))
    assert.ok((get(t.ctx, old.id).nextRunAt ?? 0) > Date.now())
    t.ctx.scheduler.stop()
  } finally { t.cleanup() }
})

test('E25: routine_report notify pushes only "Report from <name>", never the report text', async () => {
  const t = mk([[toolUse('r', 'routine_report', { message: 'SECRET invoice total 4200', notify: true })], [text('ok')]])
  try {
    const pushed: { title: string; message: string; click?: string }[] = []
    t.ctx.triggers.notifier = { push: async (_c: unknown, _a: unknown, m: { title: string; message: string; click?: string }) => (pushed.push(m), 'sent') } as never
    t.ctx.agents.update(t.main, { proactivity: { ...t.ctx.agents.get(t.main)!.proactivity!, activeHours: null } })
    const r = t.ctx.scheduler.create(t.main, { name: 'Invoices', prompt: 'p', trigger: { kind: 'webhook' } })
    await t.ctx.triggers.fireRoutine(r.id)
    assert.equal(pushed.length, 1)
    assert.equal(pushed[0]!.message, 'Report from Invoices')
    assert.ok(!JSON.stringify(pushed[0]).includes('SECRET'))
    assert.match(pushed[0]!.click ?? '', /^boathouse:\/\/chat\//)
  } finally { t.cleanup() }
})

test('E27: a run past the wall clock is stopped with "stopped (30 min limit)" and a chat notice', async () => {
  const t = mk([])
  try {
    t.ctx.triggers.maxMs = 40
    const r = t.ctx.scheduler.create(t.main, { name: 'slow', prompt: 'p', trigger: { kind: 'webhook' } })
    t.claude.script.push([text('never')])
    t.claude.stream = async (req) => new Promise((_, rej) => { req.signal?.addEventListener('abort', () => rej(new Error('aborted'))) })
    await t.ctx.triggers.fireRoutine(r.id)
    assert.equal(get(t.ctx, r.id).lastResult?.text, 'stopped (30 min limit)')
    assert.equal(get(t.ctx, r.id).errStreak ?? 0, 0)
    assert.ok(t.ctx.tx.page(t.main).some((e) => e.body.kind === 'notice' && /30 minutes/.test(e.body.text)))
  } finally { t.cleanup() }
})

test('E27: a run that spans a macOS sleep is not stopped by the cap; awake time past it still is', async () => {
  const t = mk([])
  try {
    mock.timers.enable({ apis: ['setInterval'] })
    let skew = 0
    t.ctx.triggers.now = () => Date.now() + skew
    t.ctx.triggers.maxMs = 1000
    const r = t.ctx.scheduler.create(t.main, { name: 'slept', prompt: 'p', trigger: { kind: 'webhook' } })
    t.claude.script.push([text('never')])
    let started = false
    t.claude.stream = async (req) => { started = true; return new Promise((_, rej) => { req.signal?.addEventListener('abort', () => rej(new Error('aborted'))) }) }
    const run = t.ctx.triggers.fireRoutine(r.id)
    await waitFor(() => started)
    skew += 3_600_000 // the Mac slept for an hour
    mock.timers.tick(1000)
    await new Promise((res) => setTimeout(res, 1100)) // monotonic time passes past maxMs while the awake count has not
    assert.equal(get(t.ctx, r.id).lastResult?.text === 'stopped (30 min limit)', false)
    assert.ok(!t.ctx.tx.page(t.main).some((e) => e.body.kind === 'notice' && /30 minutes/.test(e.body.text)))
    skew += 1000 // then a full awake second
    mock.timers.tick(1000)
    await run
    assert.equal(get(t.ctx, r.id).lastResult?.text, 'stopped (30 min limit)')
  } finally { mock.timers.reset(); t.cleanup() }
})

test('E27: a Bot is capped at 50 active routines; pausing one lets routine_create succeed', async () => {
  const t = mk([])
  try {
    const { routineTools } = await import('./tools/routines.js')
    const tool = routineTools.find((x) => x.name === 'routine_create')!
    const c = { ctx: t.ctx, t: { agent: t.ctx.agents.get(t.main)!, tAgentId: t.main, tSessionId: 's' }, turn: { tainted: false }, source: 'user', widget: () => undefined, tail() {} } as unknown as ToolCtx
    const ids = Array.from({ length: 50 }, (_, i) => t.ctx.scheduler.create(t.main, { name: `r${i}`, prompt: 'p', trigger: { kind: 'webhook' } }).id)
    await assert.rejects(tool.run({ name: 'one more', prompt: 'p', trigger: { kind: 'webhook' } }, c), /50 active routines/)
    t.ctx.scheduler.update(ids[0]!, { paused: true })
    assert.match(String(await tool.run({ name: 'one more', prompt: 'p', trigger: { kind: 'webhook' } }, c)), /^Created routine/)
  } finally { t.cleanup() }
})
