import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Crew } from '@boathouse/protocol'
import { makeCtx } from '../../testutil.js'
import { bareAgreement, clean, rank, settle, testFloor } from './manager.js'
import { createCrew } from './store.js'
import { Cast } from './testcast.js'

const pick = (id: string, confidence: number, focus = id) => ({ id, focus, reason: 'r', confidence })

test('settle: picks at or above the line, top two, a repeated focus is dropped', () => {
  assert.deepEqual(settle({ picks: [pick('a', 0.9), pick('b', 0.5), pick('c', 0.49)], clarify: false }, { ownerSpoke: true }), { plan: 'speak', picks: [pick('a', 0.9), pick('b', 0.5)] })
  assert.deepEqual(settle({ picks: [pick('a', 0.9, 'Flights'), pick('b', 0.8, 'flights')], clarify: false }, { ownerSpoke: true }), { plan: 'speak', picks: [pick('a', 0.9, 'Flights')] })
  assert.deepEqual(settle({ picks: [pick('a', 0.9), pick('b', 0.8), pick('c', 0.7)], clarify: false }, { ownerSpoke: true }).plan, 'speak')
})

test('settle: the owner is never ignored (lead or clarify); a Bot message with no pick means nobody', () => {
  const low = { picks: [pick('a', 0.4), pick('b', 0.3)], clarify: false }
  assert.deepEqual(settle(low, { ownerSpoke: true }), { plan: 'lead' })
  assert.deepEqual(settle({ ...low, clarify: true }, { ownerSpoke: true }), { plan: 'clarify', options: low.picks })
  assert.deepEqual(settle({ picks: [pick('a', 0.4)], clarify: true }, { ownerSpoke: true }), { plan: 'lead' }) // one option is not a question
  assert.deepEqual(settle(null, { ownerSpoke: true }), { plan: 'lead' })
  assert.deepEqual(settle(low, { ownerSpoke: false }), { plan: 'none' })
})

test('clean: one line of plain text, bounded', () => {
  assert.equal(clean('  a\n\nb\t c\u0000d ', 50), 'a b c d')
  assert.equal(clean('x'.repeat(300), 100).length, 100)
  assert.equal(clean(42, 10), '')
})

test('bareAgreement: short pure agreement only', () => {
  for (const t of ['Agreed.', 'Yes, sounds good', 'Exactly!', '@Ann agreed, thanks']) assert.equal(bareAgreement(t), true, t)
  for (const t of ['Agreed, but the deposit is not refundable after Nov 14, so book earlier.', 'No', 'The flight is $548']) assert.equal(bareAgreement(t), false, t)
})

test('rank: validates ids, confidence and length; junk or a thrown error is null', async () => {
  const cast = new Cast()
  const { ctx, cleanup } = makeCtx(cast)
  try {
    const bots = ['Ann', 'Ben'].map((name) => ctx.agents.create({ name, instructions: `${name} x` }))
    const crew = createCrew(ctx, { name: 'T', memberIds: bots.map((b) => b.id) })
    const cands = bots.map((b) => ({ id: b.id, name: b.name, role: 'x', takesPart: true }))
    const call = () => rank(ctx, crew as Crew, { candidates: cands, history: [{ who: 'Owner', text: 'hi' }] })
    cast.route = () => [{ id: bots[0]!.id, confidence: 7, focus: 'a\nb'.repeat(100), reason: 'why' }, { id: 'ghost', confidence: 1 }, { id: bots[1]!.id, confidence: Number.NaN }]
    const r = (await call())!
    assert.deepEqual(r.picks.map((p) => [p.id, p.confidence, p.focus.length]), [[bots[0]!.id, 1, 100]])
    assert.equal(cast.reviews[0]!.source, 'crew-floor')
    assert.equal(cast.reviews[0]!.model, ctx.settings.lowModel())
    cast.route = () => { throw new Error('down') }
    assert.equal(await call(), null)
  } finally { cleanup() }
})

test('testFloor: one call, nothing posted; a tag or a one-Bot crew skips the model; rows ranked with the line', async () => {
  const cast = new Cast()
  const { ctx, cleanup } = makeCtx(cast)
  try {
    const bots = ['Ann', 'Ben', 'Cy'].map((name) => ctx.agents.create({ name, instructions: `${name} x` }))
    const crew = createCrew(ctx, { name: 'T', memberIds: bots.map((b) => b.id) })
    cast.route = () => [{ id: bots[1]!.id, confidence: 0.9, focus: 'prices', reason: 'owns it' }, { id: bots[0]!.id, confidence: 0.2 }]
    const before = ctx.tx.page(crew.id).length
    const r = await testFloor(ctx, crew, 'how much?', [])
    assert.deepEqual([r.plan, r.calls, r.line, r.lead], ['speak', 1, 0.5, bots[0]!.id])
    assert.deepEqual(r.rows.map((x) => [x.name, x.picked]), [['Ben', true], ['Ann', false], ['Cy', false]])
    assert.ok(r.inputTokens > 0 && r.usd >= 0)
    assert.equal(ctx.tx.page(crew.id).length, before)
    const tagged = await testFloor(ctx, crew, '@Ben how much?', [])
    assert.equal(tagged.calls, 0)
    assert.equal(cast.reviews.length, 1)
  } finally { cleanup() }
})
