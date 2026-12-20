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
  assert.equal(TOP_RAIL_CENTRE, 20)
  assert.match(read('../renderer/src/structure.css'), new RegExp(`--top-rail-cy:\\s*${TOP_RAIL_CENTRE}px`), 'CSS token mirrors the constant (the Show sidebar button)')
  assert.match(read('../renderer/src/components/toprail.css'), new RegExp(`\\.top-rail \\{[^}]*height:\\s*${TOP_RAIL_H}px`))
  assert.deepEqual(darwinFrame('linux'), {})
  assert.deepEqual(darwinFrame('win32'), {})
  assert.equal(TRAFFIC_INSET, 14)
  assert.match(read('../renderer/src/structure.css'), new RegExp(`--traffic-inset:\\s*${TRAFFIC_INSET}px`), 'CSS token mirrors the inset (the Show sidebar button sits right of the lights)')
  assert.equal(TRAFFIC_CLUSTER, 54)
  assert.ok(TRAFFIC_Y >= 0 && TRAFFIC_Y + TRAFFIC_BUTTON <= TOP_RAIL_H, 'the lights sit inside the window row, so the rail below has no header strip')
  assert.ok(TRAFFIC_INSET + TRAFFIC_CLUSTER <= RAIL_MIN)

  assert.equal(token('--rail-w'), RAIL_MIN)
  const tile = /\.rail-tile \{([^}]*)\}/.exec(css)
  assert.ok(tile)
  assert.match(tile[1], new RegExp(`width:\\s*${RAIL_TILE}px`))
  assert.doesNotMatch(css, /\.rail-drag/, 'no separate lights strip in the sidebar')

  // The sidebar is resizable and collapsible now (P115): its width is a setting, not RAIL_MIN; RAIL_MIN stays the default and the traffic-light bound above.
  assert.match(read('../main/window.ts'), /\.\.\.darwinFrame\(process\.platform\)/)

})
