import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildRows, classifyUrl, parseQuery, rowLabel, statusWord, textScore, type OBot, type Source } from '../renderer/src/lib/omnibox'

const NOW = 1_000_000_000_000, DAY = 86_400_000
const bots: OBot[] = [{ id: 'k', name: 'Kite', status: 'idle' }, { id: 'h', name: 'Hex', status: 'working' }, { id: 'n', name: 'Notes', status: 'idle' }]
const src: Source = {
  bots, focusBot: bots[0], now: NOW,
  threads: [
    { id: 't1', botId: 'k', title: 'Plan the Lisbon trip', lastActivityAt: NOW - 2 * 3_600_000 },
    { id: 't2', botId: 'h', title: 'Notes from the vendor call', lastActivityAt: NOW - 5 * DAY },
    { id: 't3', botId: 'k', title: 'Offsite venue shortlist', lastActivityAt: NOW - DAY },
  ],
  items: [
    { kind: 'file', item: { type: 'file', id: 'f1', title: 'notes.md' }, botId: 'k', updatedAt: NOW - 3_600_000 },
    { kind: 'file', item: { type: 'file', id: 'f2', title: 'plan.md' }, botId: 'k', updatedAt: NOW - 9 * DAY },
    { kind: 'canvas', item: { type: 'canvas', id: 'c1', title: 'Venue shortlist' }, botId: 'k', updatedAt: NOW - DAY },
  ],
}
const kinds = (q: string, f?: Parameters<typeof buildRows>[2]) => buildRows(q, src, f).map((r) => r.k)

test('prefixes force the meaning', () => {
  assert.deepEqual(parseQuery('@hex move my 3pm'), { mode: 'bot', name: 'hex', message: 'move my 3pm' })
  assert.deepEqual(parseQuery('?what is localhost:3000'), { mode: 'ask', text: 'what is localhost:3000' })
  assert.deepEqual(parseQuery('~/notes/a.md'), { mode: 'path', text: 'notes/a.md' })
  assert.deepEqual(parseQuery('/plan'), { mode: 'path', text: 'plan' })
  assert.deepEqual(parseQuery('#lisbon'), { mode: 'thread', text: 'lisbon' })
  assert.equal(parseQuery('   ').mode, 'empty')
  // ? is never read as a URL
  assert.deepEqual(kinds('?localhost:3000'), ['ask'])
})

test('URL classification: loopback is a preview, other sites only open in the owner browser', () => {
  assert.deepEqual(classifyUrl('localhost:3000'), { kind: 'local', url: 'http://localhost:3000/' })
  assert.deepEqual(classifyUrl('127.0.0.1:8080/app'), { kind: 'local', url: 'http://127.0.0.1:8080/app' })
  assert.deepEqual(classifyUrl(':5173'), { kind: 'local', url: 'http://localhost:5173/' })
  assert.deepEqual(classifyUrl('https://example.com/a?b=1'), { kind: 'external', url: 'https://example.com/a?b=1' })
  assert.deepEqual(classifyUrl('example.dev'), { kind: 'external', url: 'https://example.dev/' })
  assert.equal(classifyUrl('localhost.evil.com:3000')?.kind, 'external') // not a loopback host
  assert.equal(classifyUrl('http://localhost.evil.com/')?.kind, 'external')
  for (const t of ['notes.md', 'main.ts', 'report.md', 'javascript:alert(1)', 'file:///etc/passwd', 'two words.com', 'a.com\nb.com', '']) assert.equal(classifyUrl(t), null, t)
})

test('URL rows come first, then the Ask row last', () => {
  const l = buildRows('localhost:4000', src)
  assert.equal(l[0]!.k, 'preview')
  assert.equal(l.at(-1)!.k, 'ask')
  const e = buildRows('https://example.com', src)
  assert.deepEqual(e.map((r) => r.k), ['external', 'ask'])
  assert.equal(rowLabel(e[0]!, bots), 'Open in your browser')
  // once the Bot browser tab kind exists it is offered first; the owner's browser stays one row below
  assert.deepEqual(buildRows('https://example.com', { ...src, browser: true }).map((r) => r.k), ['browser', 'external', 'ask'])
})

test('Bot name ranks first, even over a newer file with the same word; exact name wins plain text', () => {
  const r = buildRows('notes', src)
  assert.equal(r[0]!.k, 'bot')
  assert.equal((r[0] as { bot: { name: string } }).bot.name, 'Notes')
  assert.equal(r[1]!.k, 'item') // notes.md (newer) above the older vendor-call thread
  assert.equal(r[2]!.k, 'thread')
  assert.equal(r.at(-1)!.k, 'ask')
})

test('scores: exact 100, prefix 80, substring 40, recency adds at most 10', () => {
  assert.equal(textScore('plan', 'plan'), 100)
  assert.equal(textScore('pla', 'Plan the trip'), 80)
  assert.equal(textScore('trip', 'Plan the trip'), 40)
  assert.equal(textScore('zzz', 'Plan the trip'), 0)
  const fresh = buildRows('plan', src).find((r) => r.k === 'thread')!
  assert.ok(fresh)
  // a title prefix on a 2h-old thread beats a 9-day-old exact-ish file? exact (plan.md is prefix 80) vs thread prefix 80 + ~10 recency
  const order = buildRows('plan', src).map((r) => rowLabel(r, bots))
  assert.ok(order.indexOf('Plan the Lisbon trip') < order.indexOf('plan.md'))
})

test('a Bot name also surfaces its threads and canvases', () => {
  const r = buildRows('kite', src).map((x) => x.k)
  assert.equal(r[0], 'bot')
  assert.ok(r.includes('thread') && r.includes('item'))
})

test('empty query: New thread with the focused Bot, then up to 6 recent real items across kinds; no Ask row', () => {
  const r = buildRows('', { ...src, threads: [...src.threads, { id: 't9', botId: 'k', title: 'New thread', lastActivityAt: NOW }] })
  assert.equal(r[0]!.k, 'new')
  assert.equal(rowLabel(r[0]!, bots), 'New thread with Kite')
  assert.deepEqual(r.slice(1).map((x) => rowLabel(x, bots)), ['notes.md', 'Plan the Lisbon trip', 'Offsite venue shortlist', 'Venue shortlist', 'Notes from the vendor call', 'plan.md'])
  assert.ok(!r.some((x) => x.k === 'ask'))
  assert.equal(r.length, 7)
})

test('Ask is always last and carries the typed text; no match leaves only Ask', () => {
  const r = buildRows('zzzz qqq', src)
  assert.deepEqual(r.map((x) => x.k), ['ask'])
  assert.equal(rowLabel(r[0]!, bots), 'Ask Kite: zzzz qqq')
  assert.equal(buildRows('lisbon', src).at(-1)!.k, 'ask')
})

test('@name: Bot rows carry the message; ? and path and # modes limit the kinds', () => {
  const r = buildRows('@hex move my 3pm', src)
  assert.equal(r[0]!.k, 'bot')
  assert.equal((r[0] as { message: string }).message, 'move my 3pm')
  assert.deepEqual(kinds('/plan'), ['item', 'ask'])
  assert.deepEqual(kinds('#venue'), ['thread', 'ask'])
})

test('kind filter narrows the rows', () => {
  assert.deepEqual(kinds('shortlist', 'canvas'), ['item', 'ask'])
  assert.deepEqual(kinds('shortlist', 'thread'), ['thread', 'ask'])
  assert.deepEqual(kinds('notes', 'bot'), ['bot', 'ask'])
})

test('status words are plain', () => {
  assert.deepEqual((['idle', 'thinking', 'working', 'waiting'] as const).map(statusWord), ['Ready', 'Thinking', 'Working', 'Needs you'])
})
