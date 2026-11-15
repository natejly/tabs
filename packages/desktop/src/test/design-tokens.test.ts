import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const css = readFileSync(new URL('../renderer/src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const decls = css.split(/[;{}]/).map((d) => d.trim())

test('gradients only in the functional allow-list', () => {
  const allowed = /^(background-image: linear-gradient\(45deg|background: linear-gradient\(90deg|mask-image: linear-gradient\(to right|background: radial-gradient\(circle, var\(--bot\) 0%)/ // select chevron, skeleton, shimmer text, scroll-edge fade, onboarding halo
  for (const d of decls.filter((d) => /(linear|radial)-gradient/.test(d))) assert.match(d, allowed, d)
})

// Half-step values (6/10/14px) that predate the grid test. A ratchet: new declarations must sit on the grid; snap these when their surface is next touched.
const legacyOffGrid = new Set([
  'padding: 1px 7px',
  'padding: var(--s-3) 14px',
  'margin-top: 6px',
  'margin: 10px 10px 0',
  'gap: 6px',
  'margin: 10px 10px 8px',
  'padding: 10px 10px 4px',
  'padding: 0 10px',
  'gap: 10px',
  'gap: 14px',
  'padding: 10px 14px',
  'padding: 6px 8px',
  'padding: 4px 10px',
  'padding: 3px 10px',
])

test('padding, margin and gap px values sit on the 4px grid', () => {
  for (const d of decls.filter((d) => /^(padding|margin|gap|row-gap|column-gap)[\w-]*\s*:/.test(d) && !legacyOffGrid.has(d)))
    for (const [, n] of d.matchAll(/(-?\d*\.?\d+)px/g)) {
      const a = Math.abs(Number(n))
      assert.ok(a <= 2 && Number.isInteger(a) || a % 4 === 0, d)
    }
})

test('literal durations are <=120ms except progress and ambient animations', () => {
  const ambient = /infinite|entry-flash|flash |pb-squish|pb-read|bhm-dip|bhm-wake-dip|ob-|opacity 0\.6s/ // ob-: the one-time onboarding scenes (#749); the halo fade is ambient too
  for (const d of decls.filter((d) => /^(transition|animation)(-duration)?\s*:/.test(d) && !ambient.test(d)))
    for (const [, n, u] of d.matchAll(/(?<![\w-])(\d*\.?\d+)(ms|s)\b/g)) assert.ok(Number(n) * (u === 's' ? 1000 : 1) <= 120, d)
})

test('radius tokens are 8px and 16px (#737)', () => {
  assert.match(css, /--radius-sm:\s*8px/)
  assert.match(css, /--radius-lg:\s*16px/)
})

test('markdown paper: pdf page, .md and .viewer-doc share one white rule; the light token block covers it', () => {
  assert.match(css, /\.pdf-page,\s*\.md,\s*\.viewer-doc\s*\{\s*background:\s*#fff\s*\}/)
  assert.match(css, /:is\(\.md:not\(\.transcript [^)]*\), \.viewer-doc\),\s*\[data-theme='light'\]\s*\{\s*--bg:/ /* a Bot reply in the transcript (prose or bubble) is excluded: it keeps the theme's tokens */)
})

test('a long doc in the clipping .file-body can still shrink and scroll', () => {
  assert.match(css, /\.file-body > \.viewer-doc\s*\{\s*flex-shrink:\s*1/)
})
