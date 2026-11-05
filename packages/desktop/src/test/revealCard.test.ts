import assert from 'node:assert/strict'
import { test } from 'node:test'
import { revealCard } from '../renderer/src/lib/talk/scroll'

type Sc = { block?: string; behavior?: string }
/** A card in a scroller `client` px tall with 168px of bottom and 48px of top scroll padding. */
function fake(client: number, cardH: number, withActions = true) {
  const hits: string[] = []
  const el = (name: string, h = 0) => ({ offsetHeight: h, scrollIntoView: (o: Sc) => hits.push(`${name}:${o.block}:${o.behavior}`) })
  const actions = el('actions')
  const card = { ...el('card', cardH), closest: () => ({ clientHeight: client }), querySelector: () => (withActions ? actions : null) }
  ;(globalThis as { getComputedStyle?: unknown }).getComputedStyle = () => ({ scrollPaddingTop: '48px', scrollPaddingBottom: '168px' })
  return { card: card as unknown as HTMLElement, hits }
}

test('revealCard: a card that fits scrolls whole; a taller one scrolls its buttons; no actions falls back to the card', () => {
  const a = fake(700, 300); revealCard(a.card, 'smooth'); assert.deepEqual(a.hits, ['card:nearest:smooth'])
  const b = fake(700, 600); revealCard(b.card); assert.deepEqual(b.hits, ['actions:nearest:auto']) // 700 - 216 = 484 < 600
  const c = fake(700, 600, false); revealCard(c.card); assert.deepEqual(c.hits, ['card:nearest:auto'])
})
