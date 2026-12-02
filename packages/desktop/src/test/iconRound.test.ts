import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('sidebar agent icons and favicons use --radius-icon and no extra chrome', () => {
  const css = read('../renderer/src/styles.css')
  assert.match(css, /--radius-icon:\s*6px/)
  const link = css.match(/\.md a \.link-icon \{([^}]*)\}/)
  assert.ok(link)
  assert.match(link[1], /border-radius:\s*var\(--radius-icon\)/)
  assert.doesNotMatch(link[1], /box-shadow|border:|glow|filter:/)
  const rail = css.match(/\.rail \.pb > svg,\n\.rail \.bhm > svg \{([^}]*)\}/)
  assert.ok(rail)
  assert.match(rail[1], /border-radius:\s*var\(--radius-icon\)/)
  assert.match(rail[1], /overflow:\s*hidden/)
  assert.doesNotMatch(rail[1], /box-shadow|border:|glow|filter:/)
  const pebble = read('../renderer/src/components/Pebble.tsx').match(/pebble: '([^']+)'/)?.[1]
  assert.ok(pebble, 'Pebble.tsx defines the parameterized pebble path')
  const nums = pebble.match(/-?\d+(\.\d+)?/g)!.map(Number)
  assert.ok(Math.min(...nums) >= 6 && Math.max(...nums) <= 94, 'pebble stays inside the 6..94 avatar box')
  assert.match(pebble, /^M50,6 C80,6 94,18 94,50 .* Z$/, 'squircle: starts top-centre, straight-ish shoulders into the right edge')
  assert.notEqual(pebble, read('../renderer/src/components/Pebble.tsx').match(/round: '([^']+)'/)?.[1], 'pebble is not the plain circle')
  assert.match(read('../renderer/src/ui.tsx'), /M50,10 C82,10 90,18 90,50/)
})
