import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SettingsSchema } from '@boathouse/protocol'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SchemaForm, schemaPatch } from '../renderer/src/plugins/SchemaSettings'
import { fieldValue } from '../renderer/src/plugins/schemaValue'

type F = SettingsSchema['fields'][number]
const FIELDS: F[] = [
  { key: 'on', kind: 'toggle', label: 'Flag', default: false, legacy: 'flatOn' },
  { key: 'pick', kind: 'select', label: 'Pick', options: [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }], default: 'a' },
  { key: 'n', kind: 'number', label: 'Count', min: 1, max: 9, default: 3 },
  { key: 'name', kind: 'text', label: 'Name', default: 'dflt' },
  { key: 'note', kind: 'text', multiline: true, label: 'Note', default: 'nd' },
]
const render = (settings: Record<string, unknown>, devMode = false, devOnly?: string[]) =>
  renderToStaticMarkup(createElement(SchemaForm, { id: 'p', fields: FIELDS, settings: settings as never, devMode, devOnly, save: async () => {} }))

test('each kind renders its control with the default', () => {
  const h = render({})
  assert.match(h, /role="switch"[^>]*aria-checked="false"|aria-checked="false"/)
  assert.match(h, /<select[^>]*><option value="a" selected="">Alpha<\/option>/)
  assert.match(h, /type="number" min="1" max="9" value="3"/)
  assert.match(h, /<input[^>]*value="dflt"/)
  assert.match(h, /<textarea[^>]*>nd<\/textarea>/)
})

test('plugins[id][key] beats the default and legacy flat key wins', () => {
  const h = render({ plugins: { p: { pick: 'b', n: 7, name: 'x', note: 'y', on: false } }, flatOn: true })
  assert.match(h, /<option value="b" selected="">Beta/)
  assert.match(h, /value="7"/)
  assert.match(h, /value="x"/)
  assert.match(h, />y<\/textarea>/)
  assert.match(h, /aria-checked="true"/)
})

test('devOnly keys are hidden unless dev mode', () => {
  assert.equal(render({}, false, ['n']).includes('Count'), false)
  assert.equal(render({}, true, ['n']).includes('Count'), true)
})

test('schemaPatch round-trips through the server merge', () => {
  const vals: Record<string, unknown> = { on: true, pick: 'b', n: 5, name: 'z', note: 'multi\nline' }
  for (const f of FIELDS) {
    const patch = schemaPatch('p', f.key, vals[f.key])
    const settings: Record<string, unknown> = { plugins: { p: {} } }
    const plugins = settings.plugins as Record<string, Record<string, unknown>>
    plugins.p = { ...plugins.p, ...patch.plugins.p }
    assert.equal(fieldValue(settings as never, 'p', { ...f, legacy: undefined } as F), vals[f.key], f.key)
  }
})

test('the proactive calendarOverlap toggle renders on by default and saves under plugins.proactive', () => {
  const fields: F[] = [{ key: 'calendarOverlap', kind: 'toggle', label: 'Flag overlapping calendar events', default: true }]
  const h = renderToStaticMarkup(createElement(SchemaForm, { id: 'proactive', fields, settings: {} as never, devMode: false, save: async () => {} }))
  assert.match(h, /Flag overlapping calendar events/)
  assert.match(h, /aria-checked="true"/)
  assert.deepEqual(schemaPatch('proactive', 'calendarOverlap', false), { plugins: { proactive: { calendarOverlap: false } } })
})
