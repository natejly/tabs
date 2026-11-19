import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { TOP_RAIL_CENTRE, TOP_RAIL_H, TRAFFIC_CLUSTER, TRAFFIC_INSET, TRAFFIC_Y, RAIL_HEADER, RAIL_MIN, RAIL_TILE, TRAFFIC_BUTTON, FRAME_GAP, darwinFrame, railInset } from '../main/frame'
import { snapSize } from '../renderer/src/components/Splitter'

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
  assert.equal(TOP_RAIL_CENTRE, 29)
  assert.match(read('../renderer/src/structure.css'), new RegExp(`--top-rail-cy:\\s*${TOP_RAIL_CENTRE}px`), 'CSS token mirrors the constant (the Show sidebar button)')
  assert.match(read('../renderer/src/components/toprail.css'), new RegExp(`\\.top-rail \\{[^}]*height:\\s*${TOP_RAIL_H}px`))
  assert.deepEqual(darwinFrame('linux'), {})
  assert.deepEqual(darwinFrame('win32'), {})
  assert.equal(TRAFFIC_INSET, 14)
  assert.match(read('../renderer/src/structure.css'), new RegExp(`--traffic-inset:\\s*${TRAFFIC_INSET}px`), 'CSS token mirrors the inset (the Show sidebar button sits right of the lights)')
  assert.equal(TRAFFIC_CLUSTER, 54)
  assert.equal(RAIL_HEADER, FRAME_GAP + 1 + TOP_RAIL_H, 'rail content starts where the top rail row ends')
  assert.equal(RAIL_HEADER, 49)
  assert.ok(RAIL_HEADER >= TRAFFIC_Y + TRAFFIC_BUTTON + FRAME_GAP, 'rail content starts below the lights')
  assert.ok(TRAFFIC_INSET + TRAFFIC_CLUSTER <= RAIL_MIN)

  assert.equal(token('--rail-w'), RAIL_MIN)
  const tile = /\.rail-tile \{([^}]*)\}/.exec(css)
  assert.ok(tile)
  assert.match(tile[1], new RegExp(`width:\\s*${RAIL_TILE}px`))
  const drag = /html\[data-mac\]:not\(\[data-fs\]\) \.rail-drag \{([^}]*)\}/.exec(css)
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
