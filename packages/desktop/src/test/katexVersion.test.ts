import assert from 'node:assert/strict'
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { test } from 'node:test'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'

const desktop = fileURLToPath(new URL('../..', import.meta.url))
const version = (dir: string) => JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).version as string

// rehype-katex renders with ITS katex (a sibling in the pnpm store); the css we ship comes from the desktop package's katex. They must be one version.
const rehypeDir = realpathSync(path.join(desktop, 'node_modules/rehype-katex'))
const cssKatex = realpathSync(path.join(desktop, 'node_modules/katex'))

test('rehype-katex resolves the same katex as the css we import', () => {
  assert.equal(version(realpathSync(path.join(rehypeDir, '../katex'))), version(cssKatex))
})

test('chat math markup uses classes the imported katex.min.css defines', () => {
  const css = readFileSync(path.join(cssKatex, 'dist/katex.min.css'), 'utf8')
  const src = String.raw`$p_{uv} = \frac{1}{d^2}, b \neq a, v \notin A$`
  const html = renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkMath], rehypePlugins: [rehypeKatex] }, src))
  const used = new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1]!.split(/\s+/)))
  for (const c of ['katex-sizing', 'reset-size6', 'size3', 'mfrac', 'vlist-t', 'katex-inner', 'katex-fix']) assert.ok(used.has(c), `markup lacks ${c}`)
  for (const c of used) if (/^(reset-size\d+|size\d+|katex-sizing|vlist-t|mfrac|frac-line|mathnormal|msupsub)$/.test(c)) assert.ok(css.includes(`.${c}`), `css lacks .${c}`)
  for (const c of ['katex-inner', 'katex-fix', 'rlap', 'llap']) if (used.has(c)) assert.ok(css.includes(`.${c}`), `css lacks .${c}`)
})
