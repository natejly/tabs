import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ADVANCED_PAGES } from '../renderer/src/lib/nav'
import { errorsText } from '../renderer/src/pages/RecentErrors'

test('copied errors carry the bot id, scope, message and the top of the stack', () => {
  const text = errorsText([{ ts: 't0', scope: 'box', msg: 'docker exploded', botId: 'bot-9', stack: 'a\nb\nc\nd\ne' }])
  assert.equal(text, 't0 box bot-9 docker exploded\na\nb\nc\nd')
  assert.equal(errorsText([]), '')
})

test('the page that hosts recent errors is dev-only', () => {
  assert.ok(ADVANCED_PAGES.includes('advanced/server'))
})
