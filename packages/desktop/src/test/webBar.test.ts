import assert from 'node:assert/strict'
import { test } from 'node:test'
import { webMoreItems, type WebBar } from '../renderer/src/lib/webBar'

test('beside a coding session the toolbar points for the session, so the menu offers the Bot', () => {
  const pickBot = () => {}
  const bar = { url: 'http://x.test/', act: { pickBot }, saved: [], shared: [], zoom: 100 } as unknown as WebBar
  const bot = (b: WebBar) => webMoreItems(b).flatMap((e) => (typeof e === 'object' && 'sub' in e && Array.isArray(e.sub) ? e.sub : [e])).find((e) => typeof e === 'object' && 'label' in e && e.label === 'Point at an element for the Bot') as { onSelect?: unknown } | undefined
  assert.equal(bot({ ...bar, code: 'Survey map' })?.onSelect, pickBot)
  assert.equal(bot(bar), undefined)
})
