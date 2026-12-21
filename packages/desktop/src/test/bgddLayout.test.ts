import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (p: string) => readFileSync(new URL(`../renderer/src/${p}`, import.meta.url), 'utf8')

test('message thumbnails: the button is not size sm (".ui-btn.sm" height 28px ties with ".thumb-btn.ui-btn" and would clip the picture)', () => {
  const tsx = read('components/entries/MessageThumbs.tsx')
  const btn = tsx.match(/<Button[^>]*className="thumb-btn"[^>]*>/)?.[0]
  assert.ok(btn, 'thumb button found')
  assert.doesNotMatch(btn, /size=/)
  assert.match(read('styles.css'), /\.thumb-btn\.ui-btn \{[^}]*height: auto/)
})

test('stash button stays a 28px circle: the count is a corner badge, not inline', () => {
  assert.match(read('components/ComposerStash.tsx'), /className=\{`cshell-icon cshell-stash/)
  const css = read('components/composer-shell.css')
  assert.match(css, /\.cshell-stash \{ position: relative; \}/)
  assert.match(css, /\.cshell-stash \.hint \{ position: absolute;/)
})

test('composer placeholder is cut to the box width and ends in an ellipsis (textarea placeholders ignore text-overflow)', () => {
  const tsx = read('components/composer/ComposerField.tsx')
  assert.match(tsx, /measureText/)
  assert.match(tsx, /new ResizeObserver\(run\)/)
  assert.match(tsx, /placeholder=\{fit \?\? p\.placeholder\}/)
})
