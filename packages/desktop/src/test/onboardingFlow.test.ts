import assert from 'node:assert/strict'
import test from 'node:test'
import type { AppRow } from '@boathouse/protocol'
import { findCli, parseIp, TAILSCALE_APP } from '../main/tailscale'
import { CARD_COPY, connectedIds, imessageComingSoon, onboardingCards, NO_KEY_NOTE, TAILSCALE_DOWNLOAD } from '../renderer/src/components/onboarding/cards'
import { chipsFor } from '../renderer/src/components/onboarding/examplePrompts'

const row = (id: string, state: AppRow['state']): AppRow => ({ id, name: id, icon: id, description: '', kind: 'account', version: '1.0.0', enabledGlobally: true, state, usedBy: [], tools: [] })

test('tailscale download link', () => {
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
  assert.equal(findCli({ PATH: '/bin:/usr/bin' }, (p) => p === '/usr/bin/tailscale' || p === TAILSCALE_APP), TAILSCALE_APP)
  assert.equal(findCli({ PATH: '/missing' }, (p) => p === TAILSCALE_APP), TAILSCALE_APP)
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

test('no-key banner is one short sentence that says where to act', () => {
  assert.ok(NO_KEY_NOTE.length <= 90, NO_KEY_NOTE)
  assert.equal((NO_KEY_NOTE.match(/[.!?](\s|$)/g) ?? []).length, 1)
  assert.match(NO_KEY_NOTE, /Settings › Bots & Models\.$/)
})
