// NM-S1 round 4: the coding-session header and the sidebar pressure pill must not clip or overlap at 760 px.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const css = (p: string) => readFileSync(new URL(`../renderer/src/${p}`, import.meta.url), 'utf8')

// LG-RAIL: the rail notice is one 44 px tile (the 76 px icon rail has no room for text) and the cards open in a popover beside it.
test('the host pressure notice is a fixed-size tile inside the rail and its cards open in a bounded popover', () => {
  const hp = css('components/hostpressure.css')
  assert.match(hp, /\.hp-rail\s*\{[^}]*width:\s*100%/)
  assert.match(hp, /\.hp-tile\s*\{\s*width:\s*44px;\s*height:\s*44px/)
  assert.match(hp, /\.hp-panel\s*\{[^}]*max-width:\s*calc\(100vw/)
})

test('the full-bleed settings sheet starts below the traffic lights', () => {
  const styles = css('styles.css')
  assert.match(styles, /html\[data-mac\]:not\(\[data-fs\]\) \.settings-scrim\s*\{\s*padding-top:\s*calc\(var\(--traffic-cy\) \* 2\)/)
})

test('the session header keeps controls whole, wraps when narrow, and gives the title a floor', () => {
  const tab = css('plugins/claude-code/tab/tab.css')
  assert.match(tab, /\.ct-head \.open-in-editor\s*\{[^}]*flex:\s*none[^}]*white-space:\s*nowrap/)
  assert.match(tab, /\.ct-head \.env-picker\s*\{[^}]*flex:\s*none/)
  assert.match(tab, /\.ct-head \.ct-title\s*\{[^}]*min-width:\s*min\(12ch/)
  assert.match(tab, /@container \(max-width: 760px\)\s*\{[^}]*\.ct-row:first-child\s*\{\s*flex-wrap:\s*wrap/)
})
