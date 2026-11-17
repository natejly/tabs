import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Crewmate } from '../renderer/src/components/crewmate/Crewmate'

// F27: the sleep "z" glyph must never become part of a Bot's accessible name ("zzBoathouse").
test('Crewmate: decorative glyph text is aria-hidden and the SVG carries the label', () => {
  const html = renderToStaticMarkup(createElement(Crewmate, { shape: 'circle', color: 'violet', mood: 'sleepy', label: 'Boathouse, sleeping' }))
  assert.match(html, /<svg[^>]*role="img"[^>]*aria-label="Boathouse, sleeping"/)
  const texts = html.match(/<text\b[^>]*>/g) ?? []
  assert.ok(texts.length > 0)
  for (const t of texts) assert.match(t, /aria-hidden="true"/)
  assert.match(html, /<g aria-hidden="true" role="presentation">/)
})
