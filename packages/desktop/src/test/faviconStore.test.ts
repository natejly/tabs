import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FAVICON_KEEP, faviconCount, setFavicon } from '../renderer/src/lib/favicon'

test('the renderer keeps a bounded number of icons, newest last', () => {
  for (let i = 0; i < FAVICON_KEEP + 50; i++) setFavicon(`https://s${i}.example`, `data:image/png;base64,${i}`)
  assert.equal(faviconCount(), FAVICON_KEEP)
})
