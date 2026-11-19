import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const css = readFileSync(new URL('../renderer/src/styles.css', import.meta.url), 'utf8')
const md = readFileSync(new URL('../renderer/src/components/Markdown.tsx', import.meta.url), 'utf8')

test('every math surface loads katex.css with the math plugins', () => {
  assert.match(md, /import\('katex\/dist\/katex\.min\.css'\)/)
})

test('display math scrolls instead of clipping, with room for tall glyphs', () => {
  assert.match(css, /\.md \.katex-display \{[^}]*overflow-x: auto;[^}]*overflow-y: hidden;[^}]*padding-block/)
})

test('chat typography does not leak into .katex', () => {
  assert.match(css, /\.md \.katex \{ overflow-wrap: normal; \}/)
  assert.match(css, /\.md \.katex \{ letter-spacing: normal;/)
})

test('virtualised chat rows holding math are not paint-contained', () => {
  assert.match(css, /\.entry-row:has\(\.katex\) \{ content-visibility: visible; \}/)
})
