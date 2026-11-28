import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LocalFallbackHint } from '../renderer/src/components/LocalFallbacks'

test('the hint renders nothing until the server has answered (no flash of a warning)', () => {
  assert.equal(renderToStaticMarkup(createElement(LocalFallbackHint, { feature: 'search' })), '')
})
