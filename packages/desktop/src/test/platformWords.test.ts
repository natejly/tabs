import assert from 'node:assert/strict'
import { test } from 'node:test'
import { otherWords } from '../shared/platformWords'

test('words and keys that only fit a Mac are reworded elsewhere; a Mac that is really meant stays', () => {
  assert.equal(otherWords('Keep this Mac awake. Files stay on your Mac.'), 'Keep this computer awake. Files stay on your computer.')
  assert.equal(otherWords('One press of ⌘Q'), 'One press of Ctrl+Q')
  assert.equal(otherWords('⌘/Ctrl-click'), 'Ctrl-click')
  assert.equal(otherWords('Press ⌘⇧J or ⌘↵'), 'Press Ctrl+Shift+J or Ctrl+Enter')
  assert.equal(otherWords('Needs another Mac, a Mac mini, or the Mac app.'), 'Needs another Mac, a Mac mini, or the Mac app.')
})

test('the Finder is named only on a Mac', () => {
  const pairs = [['Reveal in Finder', 'Show in folder', 'Show in Explorer'], ['Show in Finder', 'Show in folder', 'Show in Explorer'], ['Show the folder in Finder', 'Show the folder', 'Show the folder in Explorer'], ['Show {name} in Finder', 'Show {name} in its folder', 'Show {name} in Explorer']] as const
  for (const [mac, linux, windows] of pairs) { assert.equal(otherWords(mac, false), linux); assert.equal(otherWords(mac, true), windows) }
})
