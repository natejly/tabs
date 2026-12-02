import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isNudge } from './classify.js'

test('isNudge: short empty-ish follow-ups are nudges, real messages are not', () => {
  const yes = ['?', '??', 'hello?', 'Hey?', 'status?', 'Status', 'any update?', 'try again', 'Try again.', 'continue', 'Continue!', 'keep going', 'are you there?', 'hello? status?', 'still working?', 'retry', '  ?  ']
  const no = ['', '   ', 'hello', 'hi there', 'continue with the second chapter and add a table', 'try again with the other account', 'what is the status of the Acme deal', 'thanks', 'ok', 'status report for Q3 please', 'x'.repeat(50), 'no, that is wrong']
  for (const t of yes) assert.equal(isNudge(t), true, `nudge: ${JSON.stringify(t)}`)
  for (const t of no) assert.equal(isNudge(t), false, `not a nudge: ${JSON.stringify(t)}`)
})
