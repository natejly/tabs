import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CrewFloor, FloorTestResponse } from '@boathouse/protocol'
import { chipsModel, crewEventView, clampRounds, costLine, memberMood, memberOverlay, nextLine, planLabel, planNote, rowBadge, styleLabel, styleNote } from '../renderer/src/lib/floor'

const crew = { leadId: 'kite', participation: { moss: 'muted' as const } }
const fl = (p: Partial<CrewFloor> = {}): CrewFloor => ({ crewId: 'c', running: true, thinking: [], ...p })
const pick = (id: string, focus = '', reason = 'r', confidence = 0.8) => ({ id, focus, reason, confidence })
const name = (id: string) => ({ kite: 'Kite', hex: 'Hex', pebble: 'Pebble', moss: 'Moss' })[id] ?? id

test('overlay: idle lead gets star and lead tag; others are blank', () => {
  assert.deepEqual(memberOverlay(crew, 'kite'), { tag: 'lead', star: true, ring: false, dim: false, dashed: false })
  assert.equal(memberOverlay(crew, 'hex').tag, '')
})
test('overlay: muted is dashed and beats everything', () => {
  const o = memberOverlay(crew, 'moss', fl({ next: [pick('moss')], thinking: ['moss'] }))
  assert.equal(o.tag, 'muted'); assert.ok(o.dashed); assert.ok(!o.ring)
})
test('overlay: next rings and carries focus; thinking tag wins while the ring stays', () => {
  const f = fl({ next: [pick('hex', 'calendar')] })
  assert.deepEqual(memberOverlay(crew, 'hex', f), { tag: 'next', star: false, ring: true, dim: false, dashed: false, focus: 'calendar' })
  const t = memberOverlay(crew, 'hex', fl({ ...f, thinking: ['hex'] }))
  assert.equal(t.tag, 'thinking'); assert.ok(t.ring)
})
test('overlay: passed dims; the lead keeps its star while passed or next', () => {
  const p = memberOverlay(crew, 'kite', fl({ passed: ['kite'] }))
  assert.equal(p.tag, 'passed'); assert.ok(p.dim && p.star)
  assert.ok(memberOverlay(crew, 'kite', fl({ next: [pick('kite')] })).star)
})
test('overlay: later speakers read as "then" only in sequential styles', () => {
  const next = [pick('hex'), pick('pebble')]
  assert.equal(memberOverlay(crew, 'pebble', fl({ next, how: 'round-robin' })).tag, 'then')
  assert.ok(!memberOverlay(crew, 'pebble', fl({ next, how: 'round-robin' })).ring)
  assert.equal(memberOverlay(crew, 'pebble', fl({ next, how: 'manager' })).tag, 'next')
})
test('memberMood: holding the floor beats status', () => {
  assert.equal(memberMood('idle', true), 'thinking')
  assert.equal(memberMood('waiting', false), 'approval')
  assert.equal(memberMood('idle', false), 'idle')
})

test('nextLine copy per how', () => {
  assert.deepEqual(nextLine(fl({ how: 'manager', next: [pick('hex', 'adding the trip to your calendar', 'Owns the calendar', 0.9)] }), name),
    { head: 'Next up: Hex', tail: ' — adding the trip to your calendar', reason: 'Owns the calendar', confidence: 0.9 })
  assert.equal(nextLine(fl({ how: 'manager', next: [pick('hex'), pick('kite')] }), name)!.head, 'Next up: Hex and Kite')
  assert.equal(nextLine(fl({ how: 'manager', next: [pick('hex'), pick('kite')] }), name)!.tail, '')
  assert.equal(nextLine(fl({ how: 'everyone', next: [pick('hex'), pick('kite')] }), name)!.head, 'Next up: everyone')
  assert.equal(nextLine(fl({ how: 'solo', next: [pick('kite', 'x')] }), name)!.head, 'Just Kite')
  assert.equal(nextLine(fl({ how: 'discuss', round: { n: 1, of: 2 }, next: [pick('hex')] }), name)!.head, 'Round 1 of 2: Hex opens')
})
test('nextLine is null for tagged, reply, empty and missing', () => {
  assert.equal(nextLine(fl({ how: 'tagged', next: [pick('hex')] }), name), null)
  assert.equal(nextLine(fl({ how: 'reply', next: [pick('hex')] }), name), null)
  assert.equal(nextLine(fl({ how: 'manager', next: [] }), name), null)
  assert.equal(nextLine(undefined, name), null)
})

const members = [{ id: 'kite', name: 'Kite' }, { id: 'hex', name: 'Hex' }]
test('chips: nothing pressed when unarmed; defaults flow through', () => {
  const c = chipsModel(members, null, { rounds: 2 })
  assert.deepEqual([c.everyone.pressed, c.just.pressed, c.discuss.pressed], [false, false, false])
  assert.equal(c.just.label, 'Just Kite'); assert.equal(c.discuss.label, 'Let them discuss (2 rounds)')
  assert.equal(chipsModel(members, null, { rounds: 1, justId: 'hex' }).just.label, 'Just Hex')
  assert.equal(chipsModel(members, null, { rounds: 1, justId: 'gone' }).just.botId, 'kite')
})
test('chips: pressed state follows the armed override', () => {
  assert.ok(chipsModel(members, { mode: 'everyone' }, { rounds: 2 }).everyone.pressed)
  const j = chipsModel(members, { mode: 'just', botId: 'hex' }, { rounds: 2 })
  assert.ok(j.just.pressed); assert.equal(j.just.label, 'Just Hex')
  const d = chipsModel(members, { mode: 'discuss', rounds: 3 }, { rounds: 2 })
  assert.ok(d.discuss.pressed); assert.equal(d.discuss.rounds, 3)
  assert.equal(chipsModel(members, { mode: 'discuss', rounds: 1 }, { rounds: 2 }).discuss.label, 'Let them discuss (1 round)')
})
test('clampRounds stays 1-4', () => {
  assert.deepEqual([0, 1, 4, 9, NaN].map(clampRounds), [1, 1, 4, 4, 1])
})

test('style labels and notes', () => {
  assert.equal(styleLabel('round-robin'), 'Round-robin')
  assert.match(styleNote('discuss', 3), /up to 3 rounds/)
  assert.match(styleNote('one-voice', 3), /No Bot-to-Bot rounds/)
})

const res = (p: Partial<FloorTestResponse>): FloorTestResponse => ({ plan: 'speak', lead: 'kite', line: 0.5, calls: 1, inputTokens: 1200, outputTokens: 200, usd: 0.0004,
  rows: [
    { id: 'hex', name: 'Hex', confidence: 0.9, reason: '', focus: 'a', picked: true, takesPart: true },
    { id: 'kite', name: 'Kite', confidence: 0.7, reason: '', focus: 'b', picked: true, takesPart: true },
    { id: 'pebble', name: 'Pebble', confidence: 0.2, reason: '', focus: '', picked: false, takesPart: true },
    { id: 'moss', name: 'Moss', confidence: 0.9, reason: '', focus: '', picked: false, takesPart: false },
  ], ...p })
test('plan labels and notes', () => {
  assert.equal(planLabel(res({})), 'Two voices, in parallel')
  assert.equal(planLabel(res({ rows: res({}).rows.slice(0, 1) })), 'One voice')
  assert.equal(planLabel(res({ plan: 'lead' })), 'Lead answers')
  assert.equal(planLabel(res({ plan: 'clarify' })), 'Clarify card')
  assert.equal(planLabel(res({ plan: 'none' })), 'No one is taking part')
  for (const plan of ['speak', 'lead', 'clarify', 'none'] as const) assert.ok(planNote(res({ plan })).length > 10)
})
test('row badges', () => {
  const r = res({})
  assert.deepEqual(r.rows.map((x) => rowBadge(r, x)), ['first pick', 'second pick', 'below the line', 'muted'])
  const l = res({ plan: 'lead', rows: r.rows.map((x) => ({ ...x, picked: false })) })
  assert.equal(rowBadge(l, l.rows[1]!), 'lead')
})
test('cost line', () => {
  assert.deepEqual(costLine(res({})), { title: '1 quick call, about 1.4k tokens', sub: 'About $0.0004 on the Background model' })
  assert.equal(costLine(res({ calls: 2, inputTokens: 300, outputTokens: 50 })).title, '2 quick calls, about 350 tokens')
  assert.equal(costLine(res({ calls: 0 })).title, 'No model call')
  assert.equal(costLine(res({ usd: 0.00001 })).sub, 'Under $0.0001 on the Background model')
})
test('crew events: passed and handoff are rows; agreed is a pill with the held-back tooltip', () => {
  assert.deepEqual(crewEventView('passed', 'Moss'), { kind: 'row', text: 'Moss passed' })
  assert.deepEqual(crewEventView('handoff', 'Hex', 'check the flights'), { kind: 'row', text: 'Floor → Hex: check the flights' })
  const a = crewEventView('agreed', 'Pebble')
  assert.equal(a.kind, 'pill'); assert.equal(a.text, 'Pebble agreed'); assert.match(a.title!, /only agreed, so it was held back/)
})
