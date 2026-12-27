import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openAtTop, replyLanded, revealCard, type Newest } from '../renderer/src/lib/transcriptScroll'

type Sc = { block?: string; behavior?: string }
/** A card in a scroller `client` px tall with 168px of bottom and 48px of top scroll padding. */
function fake(client: number, cardH: number, withActions = true, answered = false) {
  const hits: string[] = []
  const el = (name: string, h = 0) => ({ offsetHeight: h, scrollIntoView: (o: Sc) => hits.push(`${name}:${o.block}:${o.behavior}`) })
  const actions = el('actions')
  const card = { ...el('card', cardH), closest: () => ({ clientHeight: client }), querySelector: () => (withActions ? actions : null), matches: (sel: string) => answered && sel === '.pending[aria-busy]' }
  ;(globalThis as { getComputedStyle?: unknown }).getComputedStyle = () => ({ scrollPaddingTop: '48px', scrollPaddingBottom: '168px' })
  return { card: card as unknown as HTMLElement, hits }
}

test('revealCard: a card that fits scrolls whole; a taller one scrolls its buttons; no actions falls back to the card', () => {
  const a = fake(700, 300); revealCard(a.card, 'smooth'); assert.deepEqual(a.hits, ['card:nearest:smooth'])
  const b = fake(700, 600); revealCard(b.card); assert.deepEqual(b.hits, ['actions:nearest:auto']) // 700 - 216 = 484 < 600
  const c = fake(700, 600, false); revealCard(c.card); assert.deepEqual(c.hits, ['card:nearest:auto'])
  const d = fake(700, 300, true, true); revealCard(d.card); assert.deepEqual(d.hits, [], 'just answered: it asks for nothing, so the chat stays where the reader is')
})

const N = (id: string, reply = true, streaming = false): Newest => ({ id, reply, streaming })
test('replyLanded: only a finished reply that is new, or just stopped streaming, after a baseline', () => {
  assert.equal(replyLanded(null, N('a')), false) // load / reload
  assert.equal(replyLanded(N('a'), N('b')), true)
  assert.equal(replyLanded(N('a', true, true), N('a')), true) // streaming -> finished
  assert.equal(replyLanded(N('a'), N('b', true, true)), false) // still streaming
  assert.equal(replyLanded(N('a'), N('a')), false) // re-render
  assert.equal(replyLanded(N('a'), N('b', false)), false) // user message, tool row
  assert.equal(replyLanded(N('a'), null), false)
  assert.equal(replyLanded(null, { ...N('a'), at: 200 }, 100), true) // first feed arrives with a reply made after mount (slow history fetch)
  assert.equal(replyLanded(null, { ...N('a'), at: 50 }, 100), false) // made before mount: a baseline
  assert.equal(replyLanded(null, { ...N('a'), at: 200 }), false) // already seen (dev-mode flip): no since
})

test('openAtTop: a row taller than the room aligns its top; one that fits is left alone', () => {
  const hits: string[] = []
  const row = (h: number) => ({ offsetHeight: h, scrollIntoView: (o: Sc) => hits.push(String(o.block)), closest: () => ({ clientHeight: 700 }) }) as unknown as HTMLElement
  ;(globalThis as { getComputedStyle?: unknown }).getComputedStyle = () => ({ scrollPaddingTop: '48px', scrollPaddingBottom: '168px' })
  assert.equal(openAtTop(row(484)), false) // exactly the room
  assert.equal(openAtTop(row(485)), true)
  assert.deepEqual(hits, ['start'])
})
