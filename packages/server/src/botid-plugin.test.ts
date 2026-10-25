import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from './http.js'
import { identityIdle, migrateIdentity, tune } from './plugins/agents/botid.js'
import { buildSnapshot, buildSystem } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'

tune.minGapMs = 0
const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
function mk(reviewer: ConstructorParameters<typeof FakeClaude>[1] = () => { throw new Error('no provider') }) {
  const claude = new FakeClaude([], reviewer)
  const m = makeCtx(claude)
  m.ctx.plugins.start()
  const app = createApp(m.ctx, 'tok')
  const post = async (path: string, body: unknown) => app.request(path, { method: 'POST', headers: H, body: JSON.stringify(body) })
  return { ...m, claude, app, post }
}
const roleOf = (m: ReturnType<typeof mk>, id: string) => m.ctx.agents.get(id)!.role
const roleReviews = (m: ReturnType<typeof mk>) => m.claude.reviews.filter((r) => /"role"/.test(r.system) && !/avatar/.test(r.system)).length

test('new Bot gets a look and a fallback role; a second Bot gets a different look', () => {
  const m = mk()
  const a = m.ctx.agents.create({ name: 'Mailer', instructions: 'You triage my inbox every morning.' })
  const b = m.ctx.agents.create({ name: 'Other', instructions: 'Track expenses.' })
  const ga = m.ctx.agents.get(a.id)!, gb = m.ctx.agents.get(b.id)!
  assert.ok(ga.blade && ga.role && ga.roleBy === 'auto' && ga.roleFrom)
  assert.match(ga.role!, /inbox/i)
  assert.notEqual(`${ga.color}|${ga.blade}`, `${gb.color}|${gb.blade}`)
  m.cleanup()
})

test('ensureIdentity is idempotent: no second publish', () => {
  const m = mk()
  const a = m.ctx.agents.create({ name: 'Mailer', instructions: 'Triage inbox.' })
  let n = 0
  m.ctx.hub.subscribe((ch) => { if (ch === 'agent') n++ })
  m.ctx.agents.setHeartbeat(a.id, 1) // one event of its own
  assert.equal(n, 1)
  m.cleanup()
})

test('migration fills old Bots once', () => {
  const m = mk()
  const stop = m.ctx.plugins.stop.bind(m.ctx.plugins)
  stop() // no live hook: simulate pre-existing Bots
  const a = m.ctx.agents.create({ name: 'Old', instructions: 'Water the plants.' })
  assert.equal(m.ctx.agents.get(a.id)!.blade, undefined)
  migrateIdentity(m.ctx)
  const once = JSON.stringify(m.ctx.agents.list())
  assert.ok(m.ctx.agents.get(a.id)!.blade && m.ctx.agents.get(a.id)!.role)
  migrateIdentity(m.ctx)
  assert.equal(JSON.stringify(m.ctx.agents.list()), once)
  m.cleanup()
})

test('cheap model refines the role; clamped; trivial edit does not regenerate, material edit does', async () => {
  const m = mk(() => ({ role: 'Morning inbox triage specialist for the owner' }))
  const a = m.ctx.agents.create({ name: 'Mailer', instructions: 'Triage my inbox every morning and flag urgent mail from clients.' })
  await identityIdle(m.ctx)
  assert.ok(roleOf(m, a.id)!.length <= 32 && /triage/i.test(roleOf(m, a.id)!))
  assert.equal(roleReviews(m), 1)
  m.ctx.agents.update(a.id, { instructions: 'Triage my inbox every morning and flag urgent mail from clients!' })
  await identityIdle(m.ctx)
  assert.equal(roleReviews(m), 1)
  m.ctx.agents.update(a.id, { instructions: 'Plan weekly dinner menus, grocery lists and budgets for the household.' })
  await identityIdle(m.ctx)
  assert.equal(roleReviews(m), 2)
  assert.match(m.claude.reviews.filter((r) => !/avatar/.test(r.system))[1]!.user, /dinner/)
  m.cleanup()
})

test('owner role is never overwritten; roleBy auto with empty role regenerates', async () => {
  const m = mk(() => ({ role: 'Model role' }))
  const a = m.ctx.agents.create({ name: 'Mailer', instructions: 'Triage my inbox every morning.' })
  await identityIdle(m.ctx)
  m.ctx.agents.update(a.id, { role: 'My own words', roleBy: 'owner' })
  m.ctx.agents.update(a.id, { instructions: 'Totally different: manage the garden watering schedule and compost.' })
  await identityIdle(m.ctx)
  assert.equal(roleOf(m, a.id), 'My own words')
  m.ctx.agents.update(a.id, { role: '', roleBy: 'auto' })
  await identityIdle(m.ctx)
  assert.equal(roleOf(m, a.id), 'Model role')
  m.cleanup()
})

test('a late reply is dropped when the role changed meanwhile', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const m = mk(async () => { await gate; return { role: 'Late role' } })
  const a = m.ctx.agents.create({ name: 'Mailer', instructions: 'Triage my inbox every morning.' })
  m.ctx.agents.update(a.id, { role: 'Mine', roleBy: 'owner' })
  release()
  await identityIdle(m.ctx)
  assert.equal(roleOf(m, a.id), 'Mine')
  m.cleanup()
})

test('suggest: without a provider uses fallbacks and only a strict overlap', async () => {
  const m = mk()
  m.ctx.agents.create({ name: 'Mailer', instructions: 'Triage my inbox every morning and flag urgent mail.' })
  const r = await (await m.post('/api/botid/suggest', { description: 'Plan weekly dinner menus and grocery lists' })).json() as any
  assert.ok(r.name && r.role && r.color && r.blade)
  assert.equal(r.overlap, undefined)
  const r2 = await (await m.post('/api/botid/suggest', { description: 'Triage my inbox every morning and flag urgent mail' })).json() as any
  assert.equal(r2.overlap?.name, 'Mailer')
  assert.equal((await m.post('/api/botid/suggest', { description: '  ' })).status, 400)
  assert.equal((await m.app.request('/api/botid/suggest', { method: 'POST', body: '{}' })).status, 401)
  m.cleanup()
})

test('suggest: model result used; overlap only for candidate ids and only when the model says so', async () => {
  let reply: any
  const m = mk(() => reply)
  const mailer = m.ctx.agents.create({ name: 'Mailer', instructions: 'Triage my inbox every morning and flag urgent mail.' })
  const other = m.ctx.agents.create({ name: 'Gardener', instructions: 'Water plants.' })
  reply = { name: 'Menu', role: 'Dinner planner', overlapAgentId: mailer.id, reason: 'x' }
  let r = await (await m.post('/api/botid/suggest', { description: 'Plan dinner menus' })).json() as any
  assert.equal(r.name, 'Menu'); assert.equal(r.role, 'Dinner planner'); assert.equal(r.overlap, undefined, 'not a lexical candidate')
  reply = { name: 'Inboxer', role: 'Mail triage', overlapAgentId: mailer.id, reason: 'same' }
  r = await (await m.post('/api/botid/suggest', { description: 'Triage my inbox and flag urgent mail' })).json() as any
  assert.equal(r.overlap.agentId, mailer.id)
  reply = { name: 'Inboxer', role: 'Mail triage', overlapAgentId: null, reason: 'distinct' }
  r = await (await m.post('/api/botid/suggest', { description: 'Triage my inbox and flag urgent mail' })).json() as any
  assert.equal(r.overlap, undefined)
  reply = { name: 'Inboxer', role: 'Mail triage', overlapAgentId: other.id, reason: 'bogus' }
  r = await (await m.post('/api/botid/suggest', { description: 'Triage my inbox and flag urgent mail' })).json() as any
  assert.equal(r.overlap, undefined)
  assert.equal(m.ctx.agents.list().filter((a) => a.kind === 'bot').length, 3, 'suggest creates nothing') // main + 2
  m.cleanup()
})

test('append adds to instructions; rejects an unknown Bot and empty', async () => {
  const m = mk()
  const a = m.ctx.agents.create({ name: 'Mailer', instructions: 'Base.' })
  const r = await (await m.post('/api/botid/append', { agentId: a.id, text: '  Also do X.  ' })).json() as any
  assert.equal(r.instructions, 'Base.\n\nAlso do X.')
  assert.equal((await m.post('/api/botid/append', { agentId: a.id, text: ' ' })).status, 400)
  assert.equal((await m.post('/api/botid/append', { agentId: 'nope', text: 'x' })).status, 400)
  m.cleanup()
})

test('crew list shows the role, falling back to the first instruction line', async () => {
  const m = mk()
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: m.ctx.plugins.defaultIds() })
  const a = m.ctx.agents.create({ name: 'Mailer', instructions: 'Triage my inbox.' })
  m.ctx.agents.update(a.id, { role: 'Inbox keeper', roleBy: 'owner' })
  const b = m.ctx.agents.create({ name: 'NoRole', instructions: 'Line one\nLine two' })
  m.ctx.agents.update(b.id, { role: '' }) // no-op for roleBy; role stays auto
  const sys = (await buildSystem(m.ctx, m.ctx.agents.get(main.id)!, buildSnapshot(m.ctx, m.ctx.agents.get(main.id)!))).map((t) => t.text).join('\n')
  assert.match(sys, /- Mailer \[[^\]]+\]: Inbox keeper/)
  assert.doesNotMatch(sys, /Line two/)
  m.cleanup()
})

test('badge: "auto" clears the stored override', () => {
  const m = mk()
  const a = m.ctx.agents.create({ name: 'Badger', instructions: 'x' })
  assert.equal(m.ctx.agents.update(a.id, { badge: 'code' }).badge, 'code')
  assert.equal('badge' in m.ctx.agents.update(a.id, { badge: 'auto' }), false)
  m.cleanup()
})

test('role refinement: booked as source botid, plain one-line capped output, rate limited, adopts a suggested role', async () => {
  const m = mk(() => ({ role: '**Weekly** budget\nkeeper `with` way too many extra words' }))
  const a = m.ctx.agents.create({ name: 'Ledger', instructions: 'Keep my weekly budget.' })
  await identityIdle(m.ctx)
  assert.equal(m.claude.reviews[0]!.source, 'botid')
  const r = roleOf(m, a.id)!
  assert.ok(r.length <= 32 && !/[\n*`]/.test(r), r)
  tune.minGapMs = 300_000
  m.ctx.agents.update(a.id, { instructions: 'Plan weekly dinner menus, grocery lists and budgets for the household.' })
  await identityIdle(m.ctx)
  assert.equal(roleReviews(m), 1, 'second refinement inside the gap is skipped')
  tune.minGapMs = 0
  const b = m.ctx.agents.create({ name: 'Trips', instructions: 'Plan trips.', role: 'Trip planner', roleBy: 'auto', blade: 'checks' })
  await identityIdle(m.ctx)
  assert.equal(roleOf(m, b.id), 'Trip planner')
  assert.equal(m.ctx.agents.get(b.id)!.blade, 'checks', 'create keeps the chosen look')
  assert.equal(roleReviews(m), 1, 'a suggested role is kept without another model call')
  m.cleanup()
})

test('suggest never sends other Bots instructions to the model', async () => {
  const m = mk(() => ({ name: 'X', role: 'Y', overlapAgentId: null, reason: '' }))
  m.ctx.agents.create({ name: 'Mailer', instructions: 'Triage inbox. SECRET-PLUM-CODE' })
  await m.post('/api/botid/suggest', { description: 'Triage my inbox every morning' })
  const sent = m.claude.reviews.filter((r) => /set up a new Bot/.test(r.system)).map((r) => r.user).join('\n')
  assert.match(sent, /Mailer/)
  assert.doesNotMatch(sent, /SECRET-PLUM-CODE/)
  m.cleanup()
})

test('a chosen color is kept; only the pattern is auto-picked', () => {
  const m = mk()
  m.ctx.agents.create({ name: 'A', instructions: 'x', color: '#2BB3A3' })
  const b = m.ctx.agents.create({ name: 'B', instructions: 'y', color: '#2BB3A3' })
  const gb = m.ctx.agents.get(b.id)!
  assert.equal(gb.color, '#2BB3A3')
  assert.ok(gb.blade && gb.blade !== m.ctx.agents.list().find((x) => x.name === 'A')!.blade)
  m.cleanup()
})

const GOOD = { glyph: 'chart', hat: 'none', eyewear: 'round', accessory: 'none', colors: { accent: 'blue' } }
const avOf = (m: ReturnType<typeof mk>, id: string) => m.ctx.agents.get(id)!
const mkOwner = (m: ReturnType<typeof mk>) => m.ctx.agents.create({ name: 'Mailer', instructions: 'Triage my inbox every morning.' })

test('avatar: new Bot gets a fallback avatar; main Bot gets none', () => {
  const m = mk()
  const a = m.ctx.agents.create({ name: 'Recruiting', instructions: 'Screen candidates.' })
  const g = avOf(m, a.id)
  assert.equal(g.avatar?.glyph, 'briefcase')
  assert.equal(g.avatarBy, 'auto')
  assert.ok(g.avatarFrom)
  assert.equal(m.ctx.agents.ensureMain().avatar, undefined)
  assert.ok(m.ctx.agents.list().find((x) => x.id === a.id)!.avatar, 'GET /api/agents data carries it')
  m.cleanup()
})

test('avatar: model reply applied after idle; invalid reply keeps the fallback', async () => {
  let reply: unknown = GOOD
  const m = mk((r) => (/avatar/.test(r.system) ? reply : { role: 'Role' }))
  const a = mkOwner(m)
  await identityIdle(m.ctx)
  assert.deepEqual(avOf(m, a.id).avatar, GOOD)
  assert.match(m.claude.reviews.find((r) => /avatar/.test(r.system))!.user, /inbox/)
  reply = { glyph: 'nonsense' }
  const b = m.ctx.agents.create({ name: 'Other', instructions: 'Water the plants.' })
  const before = avOf(m, b.id).avatar
  await identityIdle(m.ctx)
  assert.deepEqual(avOf(m, b.id).avatar, before)
  m.cleanup()
})

test('avatar: owner avatar is never overwritten', async () => {
  const m = mk((r) => (/avatar/.test(r.system) ? GOOD : { role: 'Role' }))
  const a = mkOwner(m)
  await identityIdle(m.ctx)
  const mine = { glyph: 'star', hat: 'crown', eyewear: 'none', accessory: 'none', colors: { accent: 'gold' } }
  m.ctx.agents.update(a.id, { avatar: mine as never, avatarBy: 'owner' })
  m.ctx.agents.update(a.id, { instructions: 'Totally different: manage the garden watering schedule and compost.' })
  await identityIdle(m.ctx)
  assert.deepEqual(avOf(m, a.id).avatar, mine)
  m.cleanup()
})

test('avatar: regenerate route uses the model, falls back on error, rejects the main Bot', async () => {
  let fail = false
  const m = mk((r) => { if (/avatar/.test(r.system)) { if (fail) throw new Error('down'); return GOOD } return { role: 'Role' } })
  const a = mkOwner(m)
  m.ctx.agents.update(a.id, { avatar: { ...GOOD, glyph: 'star' } as never, avatarBy: 'owner' })
  let r = await (await m.post(`/api/botid/avatar/${a.id}`, {})).json() as any
  assert.deepEqual(r.avatar, GOOD); assert.equal(r.avatarBy, 'auto')
  fail = true
  r = await (await m.post(`/api/botid/avatar/${a.id}`, {})).json() as any
  assert.equal(r.avatar.glyph, 'envelope')
  assert.equal((await m.post(`/api/botid/avatar/${m.ctx.agents.ensureMain().id}`, {})).status, 400)
  assert.equal((await m.post('/api/botid/avatar/nope', {})).status, 400)
  m.cleanup()
})

test('avatar: boot backfill refines more than 4 Bots; PATCH rejects an invalid part', async () => {
  const m = mk((r) => (/avatar/.test(r.system) ? GOOD : { role: 'Role' }))
  m.ctx.plugins.stop()
  const ids = Array.from({ length: 7 }, (_, i) => m.ctx.agents.create({ name: `Bot ${i}`, instructions: `Job number ${i}.` }).id)
  migrateIdentity(m.ctx)
  await identityIdle(m.ctx)
  for (const id of ids) assert.deepEqual(avOf(m, id).avatar, GOOD)
  const bad = await m.app.request(`/api/agents/${ids[0]}`, { method: 'PATCH', headers: H, body: JSON.stringify({ avatar: { ...GOOD, hat: 'sombrero' }, avatarBy: 'owner' }) })
  assert.equal(bad.status, 400)
  const ok = await m.app.request(`/api/agents/${ids[0]}`, { method: 'PATCH', headers: H, body: JSON.stringify({ avatar: { ...GOOD, hat: 'crown' }, avatarBy: 'owner' }) })
  assert.equal(ok.status, 200)
  assert.equal(avOf(m, ids[0]).avatarBy, 'owner')
  m.cleanup()
})
