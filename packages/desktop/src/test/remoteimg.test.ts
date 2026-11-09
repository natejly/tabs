import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../renderer/src/components/Markdown'
import { remoteImg, setImgWidth } from '../renderer/src/lib/embeds'

;(globalThis as { document?: unknown }).document ??= { documentElement: { dataset: {} } }
const md = (text: string, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(Markdown, { text, ...props }))
const withPage = (loc: { href: string; origin: string }, fn: () => void) => {
  const g = globalThis as { location?: unknown }, had = g.location
  g.location = loc
  try { fn() } finally { if (had === undefined) delete g.location; else g.location = had }
}

test('remoteImg: packaged file:// page counts every http(s) image', () => withPage({ href: 'file:///a/index.html', origin: 'null' }, () => {
  assert.equal(remoteImg('http://x.test/a.png')?.hostname, 'x.test')
  assert.equal(remoteImg('https://x.test/a.png')?.protocol, 'https:')
  for (const s of ['pic.png', 'data:image/png;base64,AA', 'blob:x', 'canvas://f/1/2', undefined]) assert.equal(remoteImg(s), null, String(s))
}))

test('remoteImg: same origin is not remote, another origin or scheme is', () => withPage({ href: 'http://me.test:4000/app', origin: 'http://me.test:4000' }, () => {
  for (const s of ['/x.png', 'http://me.test:4000/x.png']) assert.equal(remoteImg(s), null, s)
  for (const s of ['http://me.test:5000/x.png', 'https://me.test:4000/x.png']) assert.ok(remoteImg(s), s)
}))

test('setImgWidth skips remote images when counting', () => {
  const t = '![r](https://x.test/a.png) ![l](local.png)'
  assert.equal(setImgWidth(t, 0, 200), '![r](https://x.test/a.png) ![l|200](local.png)')
})

test('remote markdown images render as a link chip, never an <img>', () => {
  const h = md('![a|300](https://x.test/a.png)')
  assert.ok(!h.includes('<img') && h.includes('md-img-chip') && h.includes('>a<') && !h.includes('a|300'), h)
  assert.ok(md('![](https://x.test/a.png)').includes('>x.test<'))
  assert.ok(md('![a](pic.png)').includes('<img'))
  assert.ok(md('![a](https://x.test/a.png)', { embeds: { html: {} } }).includes('<img'))
})
