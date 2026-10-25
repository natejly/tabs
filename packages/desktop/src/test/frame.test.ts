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

test('traffic lights center in the sidebar header; default rail is a bit wider', () => {
  assert.ok(RAIL_MIN >= 72 + 20 && RAIL_MIN <= 72 + 40, `rail min ${RAIL_MIN} should be 20–40px over 72`)
  assert.equal(railInset(), (RAIL_MIN - RAIL_TILE) / 2)
  const y = (RAIL_HEADER - TRAFFIC_BUTTON) / 2
  assert.equal(y, Math.round(y))
  const frame = darwinFrame('darwin')
  assert.deepEqual(frame, { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: TRAFFIC_INSET, y } })
  assert.deepEqual(darwinFrame('linux'), {})
  assert.deepEqual(darwinFrame('win32'), {})
  const { x } = frame.trafficLightPosition
  assert.ok(x >= 16, 'left inset is comfortable')
  // native 20px pitch, cluster centered horizontally in the rail
  assert.equal(TRAFFIC_CLUSTER, 54)
  assert.equal(x * 2 + TRAFFIC_CLUSTER, RAIL_MIN)
  assert.ok(y >= 0 && y + TRAFFIC_BUTTON <= RAIL_HEADER)
  // 14px buttons, 8px gaps: the cluster stays inside the collapsed rail.
  assert.ok(RAIL_MIN - (x + TRAFFIC_CLUSTER) >= 12)

  assert.equal(token('--rail-w'), RAIL_MIN)
  assert.equal(token('--s-12'), RAIL_HEADER)
  const tile = /\.rail-tile \{([^}]*)\}/.exec(css)
  assert.ok(tile)
  assert.match(tile[1], new RegExp(`width:\\s*${RAIL_TILE}px`))
  const drag = /\.rail-drag \{([^}]*)\}/.exec(css)
  assert.ok(drag)
  const height = /height:\s*var\((--s-\d+)\)/.exec(drag[1])
  const pad = /padding-left:\s*var\((--s-\d+)\)/.exec(drag[1])
  assert.ok(height && pad)
  assert.equal(token(height[1]), RAIL_HEADER)
  assert.equal(token(pad[1]), railInset())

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
