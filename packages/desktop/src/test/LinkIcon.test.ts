import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LinkIcon, iconCache, iconKey } from '../renderer/src/components/LinkIcon'

test('no icon is rendered until it loads, and there is no letter or glyph fallback', () => {
  for (const href of ['https://github.com/x', 'https://example.com/a', 'meeting:abc', 'boathouse://connect/google', undefined]) {
    assert.equal(renderToStaticMarkup(createElement(LinkIcon, { href })), '')
  }
  const src = readFileSync(new URL('../renderer/src/components/LinkIcon.tsx', import.meta.url), 'utf8')
  assert.match(src, /if \(!shown\) return null/)
  assert.match(src, /\/api\/favicon\?domain=/)
  assert.doesNotMatch(src, /src=\{?['"]https?:/)
  const md = readFileSync(new URL('../renderer/src/components/Markdown.tsx', import.meta.url), 'utf8')
  assert.match(md, /<LinkIcon href=\{href\}/)
  const css = readFileSync(new URL('../renderer/src/styles.css', import.meta.url), 'utf8')
  assert.match(css, /\.link-icon \{[^}]*width: 14px; height: 14px/)
})

test('a cached icon renders on first render (remounts do not blank), and Markdown keeps stable components', () => {
  const href = 'https://example.com/x'
  iconCache.set(iconKey(href)!, 'blob:cached')
  assert.match(renderToStaticMarkup(createElement(LinkIcon, { href })), /<img class="link-icon" src="blob:cached"/)
  const md = readFileSync(new URL('../renderer/src/components/Markdown.tsx', import.meta.url), 'utf8')
  assert.match(md, /const MdLink = /)
  assert.match(md, /a: MdLink,/)
  assert.match(md, /const components = useMemo/)
  assert.match(md, /components=\{components\}/)
  assert.doesNotMatch(md, /a: \(\{ href/)
})
