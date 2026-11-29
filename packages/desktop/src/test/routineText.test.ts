import assert from 'node:assert/strict'
import { test } from 'node:test'
import { plainRoutineText } from '../renderer/src/lib/routineText'

test('tool and argument sentences are dropped from a routine preview', () => {
  assert.equal(plainRoutineText('Check the calendar and summarise tomorrow. Then send it with routine_report (notify false).'), 'Check the calendar and summarise tomorrow.')
  assert.equal(plainRoutineText('Water the plants.'), 'Water the plants.')
})

test('a prompt that is only a tool call stays as written', () => {
  assert.equal(plainRoutineText('Call routine_report with notify false.'), 'Call routine_report with notify false.')
})
