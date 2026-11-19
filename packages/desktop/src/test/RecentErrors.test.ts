import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'node:test'
import { ADVANCED_PAGES } from '../renderer/src/lib/nav'
import { RecentErrors } from '../renderer/src/pages/RecentErrors'

test('recent errors list the bot id and are empty when there are none', () => {
  const html = renderToStaticMarkup(createElement(RecentErrors, { rows: [{ ts: 't0', scope: 'box', msg: 'docker exploded', botId: 'bot-9' }] }))
  assert.match(html, /docker exploded/)
  assert.match(html, /bot-9/)
  assert.match(html, /box/)
  assert.match(renderToStaticMarkup(createElement(RecentErrors, { rows: [] })), /No recent errors/)
})

test('the Logs page that hosts recent errors is dev-only', () => {
  assert.ok(ADVANCED_PAGES.includes('advanced/logs'))
})
