import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { highlightCode } from '../renderer/src/lib/highlight'

const html = (n: ReactNode) => renderToStaticMarkup(createElement('code', null, n))
const text = (h: string) => h.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')

test('a ts fence yields token spans and the text is the source, exactly', () => {
  const src = 'const a: number = 1 // note\nlet s = "x"\n'
  const h = html(highlightCode('ts', src))
  assert.ok(h.includes('hljs-keyword') && h.includes('hljs-string') && h.includes('hljs-comment'), h)
  assert.equal(text(h), src)
})

test('markup in a fence is text, never an element', () => {
  for (const lang of ['html', 'ts', 'xml', 'markdown']) {
    const src = '<img src=x onerror=alert(1)>'
    const h = html(highlightCode(lang, src))
    assert.ok(!h.includes('<img') && h.includes('&lt;'), `${lang}: ${h}`)
    assert.equal(text(h), src)
    assert.ok(!/<(?!\/?(code|span)[ >])/.test(h), `${lang}: only span elements: ${h}`)
  }
})

test('unknown and empty languages are not highlighted (no auto-detect)', () => {
  assert.equal(highlightCode('', 'const a = 1'), null)
  assert.equal(highlightCode('nosuchlang', 'const a = 1'), null)
  assert.equal(highlightCode('mermaid', 'graph TD'), null)
  assert.equal(highlightCode('math', 'x^2'), null)
})

test('every fence name we promise resolves and round-trips its text', () => {
  const src = 'a = 1\n'
  for (const l of 'ts tsx js jsx json bash sh python py html css diff yaml yml sql swift markdown md'.split(' ')) {
    const out = highlightCode(l, src)
    assert.ok(out, l)
    assert.equal(text(html(out)), src, l)
  }
})
