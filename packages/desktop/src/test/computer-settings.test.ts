import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'node:test'
import { ComputerRuntime } from '../renderer/src/plugins/computer/SettingsComputer'

const html = (appleAvailable: boolean, value: 'docker' | 'apple-container' = 'docker') =>
  renderToStaticMarkup(createElement(ComputerRuntime, {
    value,
    appleAvailable,
    note: appleAvailable ? undefined : "The container CLI isn't installed, so Apple containers stay off.",
    onChange() {},
  }))

test('Settings Computer: no web pages choice, page maps are always on', () => {
  assert.doesNotMatch(html(true), /How the bot sees web pages|Screenshots only/)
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
