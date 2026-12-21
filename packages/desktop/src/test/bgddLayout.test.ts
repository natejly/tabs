import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fitPlaceholder } from '../renderer/src/components/composer/fitPlaceholder'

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

test('fitted placeholder never shortens "Message <name>"; at 760x480 (about 22 chars of room) a long Bot name stays whole', () => {
  const w = (s: string) => s.length
  const name = 'Quarterly Finance Reconciliation Bot'
  const keep = `Message ${name}`
  const full = `${keep}: Enter queues, Ctrl+Enter sends now, Esc interrupts`
  assert.equal(fitPlaceholder(full, 22, w, keep), keep)
  assert.equal(fitPlaceholder(full, keep.length, w, keep), keep)
  const mid = fitPlaceholder(full, keep.length + 12, w, keep)
  assert.ok(mid?.startsWith(keep) && mid.endsWith('…') && mid.length <= keep.length + 12)
  assert.equal(fitPlaceholder(full, 500, w, keep), undefined)
  assert.equal(fitPlaceholder('Message Bot: Enter queues', 14, w, 'Message Bot'), 'Message Bot:…')
  assert.match(fitPlaceholder('abcdefghij', 5, w) ?? '', /^abcd…$/)
  assert.match(read('components/Composer.tsx'), /placeholderKeep=\{halted \? undefined : `Message /)
})

test('PR row title keeps a readable minimum (12ch, ellipsis) and lets the badges wrap instead of squeezing it to one letter at 760x480', () => {
  const css = read('plugins/pulls/pulls.css')
  assert.match(css, /\.pr-title \{[^}]*flex-wrap: wrap/)
  assert.match(css, /\.pr-title > span:first-child \{[^}]*min-width: min\(12ch, 100%\)[^}]*text-overflow: ellipsis/)
})

test('composer placeholder is cut to the box width and ends in an ellipsis (textarea placeholders ignore text-overflow)', () => {
  const tsx = read('components/composer/ComposerField.tsx')
  assert.match(tsx, /measureText/)
  assert.match(tsx, /fitPlaceholder\(/)
  assert.match(tsx, /new ResizeObserver\(run\)/)
  assert.match(tsx, /placeholder=\{fit \?\? p\.placeholder\}/)
})
