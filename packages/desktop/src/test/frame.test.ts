import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { TRAFFIC_CLUSTER, TRAFFIC_INSET, RAIL_HEADER, RAIL_MIN, RAIL_TILE, TRAFFIC_BUTTON, darwinFrame, railInset } from '../main/frame'
import { snapSize } from '../renderer/src/components/Splitter'

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const css = read('../renderer/src/styles.css')
const token = (name: string) => {
  const m = new RegExp(`${name.replace('-', '\\-')}:\\s*(\\d+)px`).exec(css)
  assert.ok(m, name)
  return Number(m[1])
}

test('traffic lights sit in the top-left corner at the frame gap; default rail is a bit wider', () => {
  assert.ok(RAIL_MIN >= 72 + 20 && RAIL_MIN <= 72 + 40, `rail min ${RAIL_MIN} should be 20–40px over 72`)
  assert.equal(railInset(), (RAIL_MIN - RAIL_TILE) / 2)
  const frame = darwinFrame('darwin')
  assert.deepEqual(frame, { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: TRAFFIC_INSET, y: TRAFFIC_INSET } })
  assert.deepEqual(darwinFrame('linux'), {})
  assert.deepEqual(darwinFrame('win32'), {})
  assert.equal(TRAFFIC_INSET, token('--s-2'), 'lights inset equals the .main frame gap')
  assert.equal(TRAFFIC_CLUSTER, 54)
  assert.equal(RAIL_HEADER, TRAFFIC_INSET * 2 + TRAFFIC_BUTTON)
  assert.ok(TRAFFIC_INSET + TRAFFIC_CLUSTER <= RAIL_MIN)

  assert.equal(token('--rail-w'), RAIL_MIN)
  const tile = /\.rail-tile \{([^}]*)\}/.exec(css)
  assert.ok(tile)
  assert.match(tile[1], new RegExp(`width:\\s*${RAIL_TILE}px`))
  const drag = /\.rail-drag \{([^}]*)\}/.exec(css)
  assert.ok(drag)
  assert.match(drag[1], new RegExp(`height:\\s*${RAIL_HEADER}px`))

  const side = read('../renderer/src/components/Sidebar.tsx')
  assert.match(side, /import \{ RAIL_MIN \} from '\.\.\/\.\.\/\.\.\/main\/frame'/)
  assert.doesNotMatch(side, /const RAIL_MIN =/)
  assert.match(side, /const RAIL_MAX = \(\) => Math\.min\(420, Math\.round\(window\.innerWidth \* 0\.4\)\)/)
  assert.match(side, /const RAIL_SNAP = 150/)
  assert.match(side, /usePane\('boathouse\.railWidth', defaultWidth\(\), RAIL_MIN, RAIL_MAX, RAIL_SNAP\)/)
  assert.match(read('../main/window.ts'), /\.\.\.darwinFrame\(process\.platform\)/)

  // Stored 72 (the old collapsed width) lifts to the new min; a width past the snap stays.
  assert.equal(snapSize(Math.max(RAIL_MIN, 72), RAIL_MIN, 150), RAIL_MIN)
  assert.equal(snapSize(Math.max(RAIL_MIN, 280), RAIL_MIN, 150), 280)
  assert.equal(snapSize(149, RAIL_MIN, 150), RAIL_MIN)
  assert.equal(snapSize(264, RAIL_MIN, 150), 264)
})
