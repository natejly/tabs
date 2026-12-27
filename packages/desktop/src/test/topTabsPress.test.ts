import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// What keeps a press on a top tab from being lost (e2e/pr/fix-top-tabs-unresponsive.spec.ts checks the same in the app).
const root = fileURLToPath(new URL('../renderer/src', import.meta.url))
const read = (f: string) => readFileSync(join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const all = readdirSync(root, { recursive: true, encoding: 'utf8' })

test('the strip is one no-drag box, and nothing inside it is a region', () => {
  const rules = [...read('components/toprail.css').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), region: /-webkit-app-region:\s*([\w-]+)/.exec(m[2]!)?.[1] })).filter((r) => r.region && /\.bs/.test(r.sel))
  assert.deepEqual(rules, [
    { sel: '.top-rail :is(.bs-scroll, .bs-bot-list)', region: 'no-drag' },
    { sel: '.top-rail .bs-scroll *, .top-rail .bs-bot-list *', region: 'initial' },
  ])
})

test('no view transition: while one runs, a click lands on the page root instead of the tab', () => {
  for (const f of all.filter((x) => /\.tsx?$/.test(x))) assert.doesNotMatch(read(f), /startViewTransition/, f)
})

test('no :has() looks at a style attribute: every inline style write would restyle the whole window, and a scrolling strip froze it', () => {
  for (const f of all.filter((x) => x.endsWith('.css'))) assert.doesNotMatch(read(f), /:has\((?:[^()]|\([^()]*\))*\[style/, f)
})
