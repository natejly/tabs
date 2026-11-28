import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PendingApproval } from '@boathouse/protocol'
import { asksStillWaiting, WAITING_TOAST_MS } from '../renderer/src/plugins/waiting/waiting'
import { bodyClickDismisses } from '../renderer/src/lib/toastText'
import { parseCron, suggestionPrefill } from '../renderer/src/lib/routines'

const ask = (id: string, botId: string, title: string) => ({ approvalId: id, agentId: botId, botId, title, createdAt: 1 }) as PendingApproval

test('a waiting toast is a heads-up: it times out in about six seconds', () => {
  assert.ok(WAITING_TOAST_MS >= 5000 && WAITING_TOAST_MS <= 7000)
})

test('the toast stays only while its asks are pending and their Bot is not the one on screen', () => {
  const asks = [{ botId: 'a', botName: 'A', what: 'Write x' }, { botId: 'b', botName: 'B', what: 'Write y' }]
  assert.equal(asksStillWaiting(asks, [ask('1', 'a', 'Write x'), ask('2', 'b', 'Write y')], null).length, 2)
  assert.deepEqual(asksStillWaiting(asks, [ask('2', 'b', 'Write y')], null).map((x) => x.botId), ['b']) // answered elsewhere
  assert.deepEqual(asksStillWaiting(asks, [ask('1', 'a', 'Write x'), ask('2', 'b', 'Write y')], 'a').map((x) => x.botId), ['b']) // opened
  assert.equal(asksStillWaiting(asks, [], null).length, 0) // all answered: the toast comes down
})

// The routine Undo bug: the toast's whole body dismissed on click, and the Undo pill is ~50x28 inside a 350x100 toast.
test('a click on the body of a toast with a button (Undo, Open) does not dismiss it', () => {
  assert.equal(bodyClickDismisses(true), false)
  assert.equal(bodyClickDismisses(false), true)
})

test('a routine suggestion opens the Add routine dialog with its name, prompt and schedule', () => {
  assert.deepEqual(suggestionPrefill({ name: 'Morning brief', prompt: 'Summarise my day', cron: '30 8 * * 1-5' }), {
    name: 'Morning brief', prompt: 'Summarise my day', schedule: { freq: 'weekdays', time: '08:30', dow: '1' },
  })
  assert.deepEqual(parseCron('30 8 * * 1-5'), { freq: 'weekdays', time: '08:30', dow: '1' })
  // a cron the picker cannot show leaves the schedule at the dialog's default
  assert.equal(suggestionPrefill({ name: 'n', prompt: 'p', cron: '*/5 * * * *' }).schedule, undefined)
})
