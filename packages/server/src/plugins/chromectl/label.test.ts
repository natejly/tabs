import assert from 'node:assert/strict'
import { test } from 'node:test'
import '../../http.js' // loads the plugin graph in its normal order (tool.ts files import each other)
import { label } from './tool.js'
import { label as browserLabel } from '../boathouse-browser/tool.js'

test('label names the element, never its ref', () => {
  assert.equal(label({ action: 'click', ref: 'e1', _target: 'Send request' }), 'Click "Send request"')
  assert.equal(label({ action: 'click', ref: 'e1' }), 'Click an element')
  assert.equal(label({ action: 'click', coordinate: [3, 4] }), 'Click (3, 4)')
  assert.equal(label({ action: 'type', ref: 'e2', text: 'hi', _target: 'Search' }), 'Type "hi" into "Search"')
  assert.equal(label({ action: 'type', ref: 'e2', text: 'hi' }), 'Type "hi"')
  assert.equal(label({ action: 'scroll', direction: 'down', ref: 'e3' }), 'Scroll down')
  assert.equal(label({ action: 'click', _target: 'x'.repeat(80) }), `Click "${'x'.repeat(40)}…"`)
})

test('password typing shows a count, never text or a ref', () => {
  const l = browserLabel({ action: 'type', ref: 'e4', text: 'hunter2', _sensitive: 'password', _target: 'Password' })
  assert.equal(l, 'Type 7 characters into "Password"')
  assert.ok(!/hunter2|\[e/.test(browserLabel({ action: 'type', ref: 'e4', text: 'hunter2', _sensitive: 'password' })))
})
