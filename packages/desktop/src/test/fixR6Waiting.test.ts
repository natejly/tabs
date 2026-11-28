import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bodyClickDismisses } from '../renderer/src/lib/toastText'
import { parseCron, suggestionPrefill } from '../renderer/src/lib/routines'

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
