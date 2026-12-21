import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppRow, IntegrationItem } from '@boathouse/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { IntegrationCard } from '../renderer/src/components/apps/IntegrationCard'
import { cardState, groupItems, rowOf, type CardState } from '../renderer/src/lib/integrations'

const item = (o: Partial<IntegrationItem> = {}): IntegrationItem => ({ id: 'notion', name: 'Notion', description: 'Pages and databases', category: 'work', icon: 'plug', homepage: 'https://notion.so', status: 'unverified', state: 'available', ...o })
const row = (o: Partial<AppRow> = {}): AppRow => ({ id: 'mcp:notion', name: 'Notion', icon: 'plug', integration: 'notion', description: '', kind: 'mcp', state: 'ready', usedBy: [], tools: [], version: '1', enabledGlobally: true, ...o })
const SECRET = 'sk-test-SENTINEL-secret-123'

const cases: [CardState, IntegrationItem, AppRow | undefined, boolean][] = [
  ['available', item(), row({ state: 'needs_connection' }), false],
  ['connecting', item(), row({ state: 'needs_connection' }), true],
  ['connected', item({ state: 'connected' }), row({ account: { label: 'sam@example.com' } }), false],
  ['needs-signin', item({ state: 'connected' }), row({ state: 'needs_connection' }), false],
  ['review', item({ state: 'connected' }), row({ state: 'needs_review' }), false],
  ['unreachable', item({ state: 'connected' }), row({ reachable: false, reachClass: 'timeout' }), false],
  ['vendor-app', item({ id: 'slack', name: 'Slack', state: 'needs', needs: 'vendor-app', byo: true }), undefined, false],
  ['unavailable', item({ id: 'x', name: 'Xcorp', state: 'needs', needs: 'vendor-listing', blocker: 'Waiting for the vendor to list Tabs' }), undefined, false],
]

test('cardState gives each of the eight states', () => {
  for (const [want, i, r, connecting] of cases) assert.equal(cardState(i, r, connecting), want)
  assert.equal(cardState(item({ status: 'verified' })), 'available') // Unverified is a badge, not a state
  assert.equal(cardState(item({ state: 'connected' })), 'connected') // rows not loaded yet: connected, nothing wrong known
})

const html = (state: CardState, i: IntegrationItem, r?: AppRow) => renderToStaticMarkup(createElement(IntegrationCard, { item: i, row: r, state, onOpen: () => {}, onAction: () => {} }))

test('each state shows its pill, its one action, and never nests the button in the card button', () => {
  const want: Record<CardState, { pill: string; button: string | null }> = {
    available: { pill: 'Not connected', button: 'Connect' }, connecting: { pill: 'Connecting', button: null }, connected: { pill: 'Connected', button: null },
    'needs-signin': { pill: 'Sign in again', button: 'Sign in again' }, review: { pill: 'Review changes', button: 'Review changes' },
    unreachable: { pill: 'Cannot reach Notion', button: 'Retry' }, 'vendor-app': { pill: 'Not connected', button: 'Set up with your own app' }, unavailable: { pill: 'Not available yet', button: null },
  }
  for (const [state, i, r] of cases) {
    const h = html(state, i, r)
    assert.ok(h.includes(want[state].pill), `${state}: pill`)
    const buttons = [...h.matchAll(/<button\b[^>]*data-testid="integration-[^"]*"[^>]*>(.*?)<\/button>/g)]
    if (want[state].button === null) assert.equal(buttons.length, 0, `${state}: no action`)
    else { assert.equal(buttons.length, 1, `${state}: one action`); assert.ok(buttons[0]![1]!.includes(want[state].button!), `${state}: label`) }
    // no <button> inside another <button>: every card button closes before the next one opens
    let depth = 0
    for (const m of h.matchAll(/<(\/?)button\b/g)) { depth += m[1] ? -1 : 1; assert.ok(depth <= 1 && depth >= 0, `${state}: nested button`) }
  }
})

test('Unverified is a badge on an unverified entry only; the connected card shows the account label', () => {
  assert.ok(html('available', item()).includes('Unverified'))
  assert.ok(!html('available', item({ status: 'verified' })).includes('Unverified'))
  assert.ok(html('connected', item({ state: 'connected' }), row({ account: { label: 'sam@example.com' } })).includes('sam@example.com'))
})

test('an unreachable card says why in words; an unavailable one shows the blocker', () => {
  const un = html('unreachable', cases[5]![1], cases[5]![2])
  assert.ok(un.includes('it took too long to answer'))
  assert.ok(html('unavailable', cases[7]![1]).includes('Waiting for the vendor to list Tabs'))
})

test('no card markup carries a secret, a token, or the server address', () => {
  const i = item({ state: 'connected', server: { host: 'mcp.notion.com', path: '/mcp' }, grantedScopes: [SECRET] })
  const h = html('connected', i, row({ account: { label: 'sam@example.com' } }))
  assert.ok(!h.includes(SECRET) && !h.includes('mcp.notion.com') && !/token|secret/i.test(h))
})

test('groups follow Work, Developer, Data, then other categories; search narrows names and descriptions', () => {
  const list = [item({ id: 'a', category: 'data', name: 'Airtable' }), item({ id: 'b', category: 'dev', name: 'Sentry', description: 'Errors' }), item({ id: 'c', category: 'work', name: 'Notion' }), item({ id: 'd', category: 'comms', name: 'Slack' })]
  assert.deepEqual(groupItems(list, '').map((g) => g.title), ['Work', 'Developer', 'Data', 'Messaging'])
  assert.deepEqual(groupItems(list, 'error').flatMap((g) => g.items.map((i) => i.id)), ['b'])
  assert.deepEqual(groupItems(list, 'zzz'), [])
  assert.equal(rowOf(list[0]!, [row({ integration: 'a', id: 'mcp:a' })])?.id, 'mcp:a')
})
