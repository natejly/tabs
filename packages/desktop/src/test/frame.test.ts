import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { TOP_RAIL_CENTRE, TOP_RAIL_H, TRAFFIC_CLUSTER, TRAFFIC_INSET, TRAFFIC_Y, RAIL_MIN, RAIL_TILE, TRAFFIC_BUTTON, darwinFrame, railInset } from '../main/frame'

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const css = read('../renderer/src/styles.css')
const token = (name: string) => {
  const m = new RegExp(`${name.replace('-', '\\-')}:\\s*(\\d+)px`).exec(css)
  assert.ok(m, name)
  return Number(m[1])
}

test('traffic lights sit left at a 14px inset and centred on the top rail; the default rail is the mockup 76', () => {
  assert.equal(RAIL_MIN, 76)
  assert.equal(railInset(), (RAIL_MIN - RAIL_TILE) / 2)
  const frame = darwinFrame('darwin')
  assert.deepEqual(frame, { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: TRAFFIC_INSET, y: TRAFFIC_Y } })
  assert.equal(TRAFFIC_Y + TRAFFIC_BUTTON / 2, TOP_RAIL_CENTRE, 'the lights centre is the top rail centre')
  assert.equal(TOP_RAIL_CENTRE, 19, "Chrome's 54x16 button box at y=11 is centred 19px from the top")
  assert.equal(TOP_RAIL_H, 41, "Chrome's kTabStripHeight")
  assert.equal(TRAFFIC_Y, 12)
  assert.match(read('../renderer/src/structure.css'), new RegExp(`\\.window-row \\{[^}]*height:\\s*${TOP_RAIL_H}px`), 'the window row is the rail height')
  assert.match(read('../renderer/src/liquid-sidebar.css'), new RegExp(`margin-top:\\s*-${TOP_RAIL_H}px; padding-top:\\s*${TOP_RAIL_H}px`), 'the glass sidebar reaches the window top')
  assert.match(read('../renderer/src/structure.css'), new RegExp(`--top-rail-cy:\\s*${TOP_RAIL_CENTRE}px`), 'CSS token mirrors the constant (the Show sidebar button)')
  assert.match(read('../renderer/src/components/toprail.css'), new RegExp(`\\.top-rail \\{[^}]*height:\\s*${TOP_RAIL_H}px`))
  assert.deepEqual(darwinFrame('linux'), {})
  assert.deepEqual(darwinFrame('win32'), {})
  assert.equal(TRAFFIC_INSET, 20)
  assert.match(read('../renderer/src/structure.css'), new RegExp(`--traffic-inset:\\s*${TRAFFIC_INSET}px`), 'CSS token mirrors the inset (the Show sidebar button sits right of the lights)')
  assert.equal(TRAFFIC_CLUSTER, 54)
  // macOS 26 (Darwin 25+) gets Chrome's 62x18 box at x=12, y=10
  assert.deepEqual(darwinFrame('darwin', '25.0.0').trafficLightPosition, { x: 12, y: 10 })
  assert.deepEqual(darwinFrame('darwin', '24.6.0').trafficLightPosition, { x: TRAFFIC_INSET, y: TRAFFIC_Y })
  assert.ok(TRAFFIC_Y >= 0 && TRAFFIC_Y + TRAFFIC_BUTTON <= TOP_RAIL_H, 'the lights sit inside the window row, so the rail below has no header strip')
  assert.ok(TRAFFIC_INSET + TRAFFIC_CLUSTER <= RAIL_MIN)

  assert.equal(token('--rail-w'), RAIL_MIN)
  const tile = /\.rail-tile \{([^}]*)\}/.exec(css)
  assert.ok(tile)
  assert.match(tile[1], new RegExp(`width:\\s*${RAIL_TILE}px`))
  assert.doesNotMatch(css, /\.rail-drag/, 'no separate lights strip in the sidebar')

  assert.match(read('../main/window.ts'), /\.\.\.darwinFrame\(process\.platform, release\(\)\)/)

})

test('tab strip metrics follow Chrome: 232 wide, 32 / 56 minimums, 6px gap, separators hide from 20 tabs', () => {
  const rail = read('../renderer/src/components/toprail.css')
  assert.match(rail, /\.top-rail \.bs-tab \{[^}]*flex: 0 1 232px[^}]*min-width: 32px/)
  assert.match(rail, /\.top-rail \.bs-tab\.on \{ min-width: 56px/)
  assert.match(rail, /\.bs-scroll \{[^}]*gap: 6px/)
  assert.match(rail, /data-many\] \.bs-tab::after \{ opacity: 0/)
  assert.match(read('../renderer/src/components/BrowserStrip.tsx'), /SEPARATORS_HIDE_AT = 20/)
})
