// NM-S1 round 4: the coding-session header and the sidebar pressure pill must not clip or overlap at 760 px.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const css = (p: string) => readFileSync(new URL(`../renderer/src/${p}`, import.meta.url), 'utf8')

test('the host pressure notice stretches inside the centring rail instead of overflowing it', () => {
  const rule = css('components/hostpressure.css').split('\n').find((l) => l.startsWith('.hp {')) ?? ''
  assert.match(rule, /align-self:\s*stretch/)
  assert.match(rule, /min-width:\s*0/)
})

test('on the 76 px icon rail the notice shrinks to a pill so none of its text leaves the sidebar', () => {
  const hp = css('components/hostpressure.css')
  assert.match(hp, /\.hp\s*\{\s*container-type:\s*inline-size/)
  const pill = hp.match(/@container \(max-width: (\d+)px\)\s*\{([^@]*?)\n\}/)
  assert.ok(pill, 'a container rule for the narrow rail')
  assert.ok(Number(pill![1]) >= 76 && Number(pill![1]) < 200, 'it applies to the 76 px rail and not to the 264 px one')
  assert.match(pill![2], /\.hp-card > :not\(\.hp-head\)\s*\{\s*display:\s*none/)
  assert.match(pill![2], /\.hp-title\s*\{\s*display:\s*none/)
})

test('the full-bleed settings sheet starts below the traffic lights', () => {
  const styles = css('styles.css')
  assert.match(styles, /html\[data-mac\]:not\(\[data-fs\]\) \.settings-scrim\s*\{\s*padding-top:\s*calc\(var\(--traffic-cy\) \* 2\)/)
})

test('the session header keeps controls whole, wraps when narrow, and gives the title a floor', () => {
  const tab = css('plugins/claude-code/tab/tab.css')
  assert.match(tab, /\.ct-head \.open-in-editor\s*\{[^}]*flex:\s*none[^}]*white-space:\s*nowrap/)
  // GP-5 round 6: the machine label shrinks (ellipsis on its name); its icon and platform hint stay whole
  assert.match(tab, /\.ct-head \.env-picker\s*\{[^}]*flex:\s*0 1 auto;[^}]*min-width:\s*0/)
  assert.match(tab, /\.ct-head \.env-picker \.env-name\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis/)
  assert.match(tab, /\.ct-head \.env-picker > svg, \.ct-head \.env-picker > \.hint\s*\{\s*flex:\s*none/)
  assert.match(tab, /\.ct-head \.ct-title\s*\{[^}]*min-width:\s*min\(12ch/)
  assert.match(tab, /@container \(max-width: 760px\)\s*\{[^}]*\.ct-row:first-child\s*\{\s*flex-wrap:\s*wrap/)
})
