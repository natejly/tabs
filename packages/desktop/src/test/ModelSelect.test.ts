import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ProviderInfo } from '@boathouse/protocol'
import { ModelSelect } from '../renderer/src/components/ModelSelect'

const list: ProviderInfo[] = [{
  id: 'anthropic', name: 'Anthropic', connected: true, source: null,
  models: [{ id: 'anthropic:x', label: 'X' }],
}]

test('ModelSelect renders outside the app provider', () => {
  const html = renderToStaticMarkup(createElement(ModelSelect, { list, value: '', onChange() {}, none: 'Fastest', label: 'Answer model' }))
  assert.match(html, /Answer model/)
  assert.match(html, /Fastest/)
})
