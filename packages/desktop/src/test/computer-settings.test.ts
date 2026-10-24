import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'node:test'
import { ComputerRuntime, WebPagesField } from '../renderer/src/pages/SettingsComputer'

const html = (appleAvailable: boolean, value: 'docker' | 'apple-container' = 'docker') =>
  renderToStaticMarkup(createElement(ComputerRuntime, {
    value,
    appleAvailable,
    note: appleAvailable ? undefined : "The container CLI isn't installed, so Apple containers stay off.",
    onChange() {},
  }))

test('Settings Computer: how the bot sees web pages defaults to screenshots only', () => {
  const html = renderToStaticMarkup(createElement(WebPagesField, { value: 'screenshots', onChange() {} }))
  assert.match(html, /How the bot sees web pages/)
  assert.match(html, /Screenshots only/)
  assert.match(html, /Screenshots \+ page map/)
  assert.match(html, /value="screenshots"/)
  assert.doesNotMatch(html, /value="map" selected/)
})

test('Settings Computer: Docker is the choice, Apple containers grey out with a note when the CLI is missing', () => {
  const off = html(false)
  assert.match(off, /Bot computers run in/)
  assert.match(off, /Docker/)
  assert.match(off, /Apple containers/)
  assert.match(off, /disabled/)
  assert.match(off, /container CLI isn(&#x27;|')t installed/)
  const on = html(true)
  assert.doesNotMatch(on, /disabled/)
  assert.doesNotMatch(on, /isn't installed/)
})
