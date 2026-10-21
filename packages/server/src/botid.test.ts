import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BADGES, BLADE_COLORS, BLADE_PATTERNS, ROLE_MAX, badgeFor, clampRole, deltaE, fallbackRole, lookDistance, migrateLooks,
  overlapCandidates, pickLook, roleFingerprint, roleStale, suggestNameFallback,
} from '@grokbot/protocol'
import type { Agent } from '@grokbot/protocol'

const HEX = Object.values(BLADE_COLORS) as string[]
const key = (l: { color: string; blade: string }) => `${l.color}|${l.blade}`
const bot = (id: string, o: Partial<Agent> = {}): Agent =>
  ({ id, name: id, emoji: '', color: '#888888', instructions: '', model: 'm', kind: 'bot', memberAgentIds: [], isMain: false, status: 'idle', currentSessionId: 's', createdAt: 0, ...o }) as Agent

test('deltaE sanity', () => {
  const { teal, coral, sage } = BLADE_COLORS
  assert.equal(deltaE(teal, teal), 0)
  assert.equal(deltaE(teal, coral), deltaE(coral, teal))
  assert.ok(deltaE(teal, coral) > deltaE(teal, sage))
  assert.ok(deltaE('#000000', '#ffffff') > 90)
})

test('lookDistance: pattern-only change is distinct but a far color beats it', () => {
  const t = BLADE_COLORS.teal
  const patternOnly = lookDistance({ color: t, blade: 'solid' }, { color: t, blade: 'stripes' })
  assert.ok(patternOnly > 5)
  assert.equal(lookDistance({ color: t, blade: 'solid' }, { color: t, blade: 'solid' }), 0)
  const near = lookDistance({ color: t, blade: 'solid' }, { color: BLADE_COLORS.sage, blade: 'solid' })
  const far = lookDistance({ color: t, blade: 'solid' }, { color: BLADE_COLORS.coral, blade: 'solid' })
  assert.ok(far > patternOnly)
  assert.ok(near > 0)
})

test('pickLook: empty -> first palette color, solid', () => {
  assert.deepEqual(pickLook([]), { color: HEX[0], blade: 'solid' })
})

test('pickLook: first 8 bots use every color before any repeats', () => {
  const looks: { color: string; blade: string }[] = []
  for (let i = 0; i < 8; i++) looks.push(pickLook(looks))
  assert.equal(new Set(looks.map((l) => l.color)).size, 8)
  assert.ok(looks.every((l) => HEX.includes(l.color)))
})

test('pickLook never repeats a combo until all are used; 10 bots pairwise distinct', () => {
  const looks: { color: string; blade: string }[] = []
  const total = HEX.length * BLADE_PATTERNS.length
  for (let i = 0; i < total; i++) looks.push(pickLook(looks))
  assert.equal(new Set(looks.map(key)).size, total)
  const ten = looks.slice(0, 10)
  for (let i = 0; i < 10; i++) for (let j = i + 1; j < 10; j++) assert.ok(lookDistance(ten[i], ten[j]) > 0)
  assert.equal(pickLook(looks).blade !== undefined, true) // past exhaustion still returns something
})

test('pickLook counts unknown/gray existing by their own hex and ignores no-color', () => {
  const p = pickLook([{ color: '#888888' }, {}, { blade: 'stripes' }])
  assert.ok(HEX.includes(p.color))
})

test('migrateLooks: idempotent, skips main/rooms/already-looked, createdAt order', () => {
  const bots = [
    bot('b3', { createdAt: 3 }), bot('b1', { createdAt: 1 }), bot('b2', { createdAt: 2 }),
    bot('main', { isMain: true, createdAt: 0 }), bot('room', { kind: 'room', createdAt: 0 }),
    bot('done', { createdAt: 5, color: BLADE_COLORS.teal, blade: 'solid' }),
  ]
  const patches = migrateLooks(bots)
  assert.deepEqual(patches.map((p) => p.id), ['b1', 'b2', 'b3'])
  const all = new Set([...patches.map(key), key({ color: BLADE_COLORS.teal, blade: 'solid' })])
  assert.equal(all.size, 4)
  const applied = bots.map((b) => { const p = patches.find((x) => x.id === b.id); return p ? { ...b, color: p.color, blade: p.blade } : b })
  assert.deepEqual(migrateLooks(applied), [])
})

test('fallbackRole', () => {
  assert.equal(fallbackRole('Ana', 'You are an assistant that triages my inbox and drafts replies.'), 'Triages my Inbox and Drafts')
  for (const ins of ['', 'x', 'Your job is to monitor every single supplier invoice for discrepancies across all regions worldwide', '# Title\n\nYou are the best']) {
    const r = fallbackRole('Name', ins)
    assert.ok(r.length > 0 && r.length <= ROLE_MAX, r)
    assert.ok(!/\s$/.test(r))
  }
  const long = fallbackRole('N', 'Your job is to reconcile supplierinvoices against purchaseorders for accountspayable team members')
  assert.ok(long.length <= ROLE_MAX)
  assert.equal(fallbackRole('Gmail Guy', '', ['google']), 'Mail & calendar')
  assert.equal(fallbackRole('Webby', '', ['core', 'web']), 'Web research')
  assert.equal(fallbackRole('Plain', '', ['core']), 'Plain')
  assert.equal(fallbackRole('', '', []).length > 0, true)
  assert.equal(clampRole('  a   b  '), 'a b')
  assert.ok(clampRole('word '.repeat(20)).length <= ROLE_MAX)
})

test('roleStale', () => {
  const ins = 'You triage my inbox, archive newsletters, and draft replies to clients every morning.'
  const fp = roleFingerprint('Ana', ins, ['core', 'google'])
  assert.equal(roleStale(undefined, 'Ana', ins, ['google']), true)
  assert.equal(roleStale(fp, 'Ana', ins, ['google']), false)
  assert.equal(roleStale(fp, 'Ana', ins.replace('every morning', 'each morning'), ['google']), false)
  assert.equal(roleStale(fp, 'Ana', 'Track crypto prices and alert me when bitcoin moves more than five percent.', ['google']), true)
  assert.equal(roleStale(fp, 'Ana', ins, ['google', 'code']), true)
  assert.equal(roleStale(fp, 'Ana', ins, ['google', 'notify', 'memory']), false)
})

test('badgeFor', () => {
  const b = (o: Partial<Agent>) => badgeFor({ plugins: [], name: 'X', instructions: '', kind: 'bot', isMain: false, ...o })
  assert.deepEqual(BADGES.map((x) => x.id).sort(), ['calendar', 'code', 'computer', 'files', 'imessage', 'mail', 'meetings', 'money', 'research'])
  assert.equal(b({ plugins: ['core', 'google'] }), 'mail')
  assert.equal(b({ plugins: ['google'], name: 'Calendar helper' }), 'calendar')
  assert.equal(b({ plugins: ['web'] }), 'research')
  assert.equal(b({ plugins: ['code'] }), 'code')
  assert.equal(b({ plugins: ['files'] }), 'files')
  assert.equal(b({ plugins: ['computer'] }), 'computer')
  assert.equal(b({ plugins: ['voice'] }), 'meetings')
  assert.equal(b({ instructions: 'Pay invoices and watch the budget' }), 'money')
  assert.equal(b({ role: 'Bank reconciliation', plugins: ['google'] }), 'money')
  assert.equal(b({ plugins: ['google'], badge: 'none' }), null)
  assert.equal(b({ plugins: ['google'], badge: 'code' }), 'code')
  assert.equal(b({ plugins: ['google'], kind: 'room' }), null)
  assert.equal(b({ plugins: ['google'], isMain: true }), null)
  assert.equal(b({ plugins: ['core'] }), null)
})

test('overlapCandidates', () => {
  const bots = [
    { id: 'a', name: 'Mailer', role: 'Inbox & replies', instructions: 'Triage the inbox', kind: 'bot' as const },
    { id: 'b', name: 'Coder', role: 'Writes code', instructions: 'Fix bugs in TypeScript', kind: 'bot' as const },
    { id: 'r', name: 'Inbox room', role: 'Inbox & replies', instructions: '', kind: 'room' as const },
  ]
  const hits = overlapCandidates('answer my email replies', bots)
  assert.deepEqual(hits.map((h) => h.id), ['a'])
  assert.ok(hits[0].score > 0 && hits[0].score <= 1)
  assert.deepEqual(overlapCandidates('plan a birthday party for my dog', bots), [])
  assert.deepEqual(overlapCandidates('', bots), [])
  assert.deepEqual(overlapCandidates('the and of', bots), [])
  assert.ok(overlapCandidates('inbox replies email code bugs', bots, 1).length <= 1)
})

test('suggestNameFallback', () => {
  const n = suggestNameFallback('Track my invoices and remind clients', [])
  assert.ok(n.length > 0 && n.length <= 20 && n[0] === n[0].toUpperCase(), n)
  const n2 = suggestNameFallback('Track my invoices and remind clients', [n])
  assert.notEqual(n2.toLowerCase(), n.toLowerCase())
  assert.ok(n2.length <= 20)
  const n3 = suggestNameFallback('Track my invoices and remind clients', [n, n2.toUpperCase()])
  assert.ok(![n, n2].map((x) => x.toLowerCase()).includes(n3.toLowerCase()))
  assert.ok(suggestNameFallback('', []).length > 0)
  assert.ok(suggestNameFallback('internationalization infrastructure documentation', []).length <= 20)
})
