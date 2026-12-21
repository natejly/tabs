// NM-S1 round 4: the coding-session sidebar and the sidebar pressure pill must not clip or overlap at 760 px.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const css = (p: string) => readFileSync(new URL(`../renderer/src/${p}`, import.meta.url), 'utf8')

test('the status tile stays centered inside the icon rail', () => {
  const hp = css('components/hostpressure.css')
  assert.match(hp, /\.hp-rail\s*\{[^}]*width:\s*100%[^}]*justify-content:\s*center/)
  assert.match(hp, /\.rail-tile\.hp-tile\s*\{\s*width:\s*44px;\s*height:\s*44px/)
})

test('host pressure details open in a viewport-constrained panel', () => {
  assert.match(css('components/hostpressure.css'), /\.hp-panel\s*\{[^}]*max-width:\s*calc\(100vw - var\(--s-6\)\)/)
})

test('the full-bleed settings sheet starts below the traffic lights', () => {
  const styles = css('styles.css')
  assert.match(styles, /html\[data-mac\]:not\(\[data-fs\]\) \.settings-scrim\s*\{\s*padding-top:\s*calc\(var\(--traffic-cy\) \* 2\)/)
})

test('the session sidebar keeps controls whole, wraps when narrow, and gives the title a floor', () => {
  const tab = css('plugins/claude-code/tab/tab.css')
  // GP-5 round 6: the machine label shrinks (ellipsis on its name); its icon and platform hint stay whole
  assert.match(tab, /\.dp-session \.env-picker\s*\{[^}]*flex:\s*0 1 auto;[^}]*min-width:\s*0/)
  assert.match(tab, /\.dp-session \.env-picker \.env-name\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis/)
  assert.match(tab, /\.dp-session \.env-picker > svg, \.dp-session \.env-picker > \.hint\s*\{\s*flex:\s*none/)
  assert.match(tab, /\.dp-session \.ct-title\s*\{[^}]*min-width:\s*min\(12ch/)
  assert.match(tab, /\.ct-row\s*\{[^}]*flex-wrap:\s*wrap/)
  assert.match(tab, /\.dp-session\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/)
})
