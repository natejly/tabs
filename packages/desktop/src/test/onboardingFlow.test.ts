import assert from 'node:assert/strict'
import test from 'node:test'
import type { AppRow } from '@boathouse/protocol'
import { CARD_COPY, connectedIds, imessageComingSoon, onboardingCards } from '../renderer/src/components/onboarding/cards'
import { chipsFor } from '../renderer/src/components/onboarding/examplePrompts'
import { nextStep, prevStep } from '../renderer/src/components/onboarding/steps'

const row = (id: string, state: AppRow['state']): AppRow => ({ id, name: id, icon: id, description: '', kind: 'account', version: '1.0.0', enabledGlobally: true, state, usedBy: [], tools: [] })

test('steps walk 1..5 and back', () => {
  assert.deepEqual([1, 2, 3, 4].map((s) => nextStep(s as 1, true)), [2, 3, 4, 5])
  assert.deepEqual([5, 4, 3, 2].map((s) => prevStep(s as 5, true)), [4, 3, 2, 1])
  assert.equal(nextStep(5, true), 5)
  assert.equal(prevStep(1, true), 1)
})

test('step 4 is skipped without cards, both directions', () => {
  assert.equal(nextStep(3, false), 5)
  assert.equal(prevStep(5, false), 3)
})

test('cards: allowlisted, not ready; ready counts as connected; unknown ignored', () => {
  const rows = [row('google', 'needs_connection'), row('imessage', 'ready'), row('push', 'error'), row('slack', 'needs_connection'), row('mcp:x', 'needs_connection')]
  assert.deepEqual(onboardingCards(rows).map((r) => r.id), ['google', 'push'])
  assert.deepEqual([...connectedIds(rows)], ['imessage'])
  assert.deepEqual(onboardingCards([row('google', 'needs_review')]).map((r) => r.id), ['google'])
})

test('chipsFor: exactly three for every combination, never a send/post/delete verb', () => {
  for (const c of [[], ['google'], ['imessage'], ['google', 'imessage']]) {
    const chips = chipsFor(new Set(c))
    assert.equal(chips.length, 3)
    for (const t of chips) assert.doesNotMatch(t, /\b(send|post|delete|email|reply|pay|buy)\b/i)
  }
  assert.match(chipsFor(new Set(['google']))[1]!, /calendar/)
  assert.match(chipsFor(new Set())[1]!, /trip/)
})

test('iMessage Coming soon card: only without a catalog row, never counted as a real card', () => {
  assert.equal(imessageComingSoon([row('google', 'needs_connection')]), true)
  assert.equal(imessageComingSoon([row('imessage', 'needs_connection')]), false)
  assert.deepEqual(onboardingCards([]), [])
  assert.equal(nextStep(3, onboardingCards([]).length > 0), 5)
})

test('real iMessage row (needs_connection or error): real card, no Coming soon, real copy', () => {
  for (const st of ['needs_connection', 'error'] as const) {
    const rows = [row('google', 'ready'), row('imessage', st)]
    assert.deepEqual(onboardingCards(rows).map((r) => r.id), ['imessage'])
    assert.equal(imessageComingSoon(rows), false)
  }
  assert.equal(onboardingCards([row('imessage', 'ready')]).length, 0)
  assert.equal(imessageComingSoon([row('imessage', 'ready')]), false)
  assert.match(CARD_COPY.imessage!, /texts/)
  assert.doesNotMatch(CARD_COPY.imessage!, /coming soon/i)
})
