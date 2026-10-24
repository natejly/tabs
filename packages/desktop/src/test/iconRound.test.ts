import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('sidebar agent icons and favicons use --radius-icon and no extra chrome', () => {
  const css = read('../renderer/src/styles.css')
  assert.match(css, /--radius-icon:\s*4px/)
  const link = css.match(/\.md a \.link-icon \{([^}]*)\}/)
  assert.ok(link)
  assert.match(link[1], /border-radius:\s*var\(--radius-icon\)/)
  assert.doesNotMatch(link[1], /box-shadow|border:|glow|filter:/)
  const rail = css.match(/\.rail \.pb > svg,\n\.rail \.bhm > svg \{([^}]*)\}/)
  assert.ok(rail)
  assert.match(rail[1], /border-radius:\s*var\(--radius-icon\)/)
  assert.match(rail[1], /overflow:\s*hidden/)
  assert.doesNotMatch(rail[1], /box-shadow|border:|glow|filter:/)
  assert.match(read('../renderer/src/components/Pebble.tsx'), /M50,6 C70,6 94,30 94,50/)
  assert.match(read('../renderer/src/ui.tsx'), /M50,10 C68,10 90,32 90,50/)
})
