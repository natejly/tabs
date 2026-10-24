import assert from 'node:assert/strict'
import test from 'node:test'
import type { AppRow } from '@boathouse/protocol'
import { findCli, parseIp, TAILSCALE_APP } from '../main/tailscale'
import { CARD_COPY, connectedIds, imessageComingSoon, onboardingCards, TAILSCALE_DOWNLOAD } from '../renderer/src/components/onboarding/cards'
import { chipsFor } from '../renderer/src/components/onboarding/examplePrompts'
import { nextStep, prevStep, skipPhoneStep } from '../renderer/src/components/onboarding/steps'

const row = (id: string, state: AppRow['state']): AppRow => ({ id, name: id, icon: id, description: '', kind: 'account', version: '1.0.0', enabledGlobally: true, state, usedBy: [], tools: [] })

test('steps walk 1..6 and back', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((s) => nextStep(s as 1, true)), [2, 3, 4, 5, 6])
  assert.deepEqual([6, 5, 4, 3, 2].map((s) => prevStep(s as 6, true)), [5, 4, 3, 2, 1])
  assert.equal(nextStep(6, true), 6)
  assert.equal(prevStep(1, true), 1)
})

test('phone step is skipped when the server is already on a tailnet address, or the step is done', () => {
  assert.equal(skipPhoneStep({ hosts: ['127.0.0.1'], done: false }), false)
  assert.equal(skipPhoneStep({ hosts: ['127.0.0.1', '100.128.0.0'], done: false }), false)
  assert.equal(skipPhoneStep({ hosts: ['127.0.0.1', '100.64.0.1'], done: false }), true)
  assert.equal(skipPhoneStep({ hosts: ['::ffff:100.127.255.255'], done: false }), true)
  assert.equal(skipPhoneStep({ hosts: ['127.0.0.1'], done: true }), true)
  assert.equal(nextStep(4, true, true), 6)
  assert.equal(nextStep(4, true, false), 5)
  assert.equal(nextStep(3, false, true), 6)
  assert.equal(prevStep(6, true, true), 4)
  assert.equal(prevStep(6, false, true), 3)
  assert.equal(prevStep(6, true, false), 5)
  assert.equal(TAILSCALE_DOWNLOAD, 'https://tailscale.com/download')
})

test('tailscale address: first CGNAT line, missing binary', () => {
  assert.equal(parseIp('100.64.1.2\n'), '100.64.1.2')
  assert.equal(parseIp('not an address\n100.63.255.255\n100.100.0.8\n100.89.1.1\n'), '100.100.0.8')
  assert.equal(parseIp('fd7a:115c:a1e0::1\n'), undefined)
  assert.equal(parseIp(''), undefined)
  assert.equal(parseIp('100.128.0.0\n'), undefined)
  assert.equal(findCli({ PATH: '' }, () => false), undefined)
  assert.equal(findCli({ PATH: '/usr/bin' }, (p) => p === '/usr/bin/tailscale'), '/usr/bin/tailscale')
  assert.equal(findCli({ PATH: '/bin:/usr/bin' }, (p) => p === '/usr/bin/tailscale' || p === TAILSCALE_APP), '/usr/bin/tailscale')
  assert.equal(findCli({ PATH: '/missing' }, (p) => p === TAILSCALE_APP), TAILSCALE_APP)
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
