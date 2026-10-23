import assert from 'node:assert/strict'
import { test } from 'node:test'
import { archiveSummary, roleLine, thinkingLine, unusedDays } from '../renderer/src/lib/crew'

test('thinkingLine: none, one, two, three', () => {
  assert.equal(thinkingLine([]), null)
  assert.equal(thinkingLine(['Planner']), 'Planner is thinking…')
  assert.equal(thinkingLine(['Planner', 'Coder']), 'Planner and Coder are thinking…')
  assert.equal(thinkingLine(['A', 'B', 'C']), 'A, B and C are thinking…')
})

test('roleLine: first meaningful line, shortened', () => {
  assert.equal(roleLine('\n# You plan the work.\nMore'), 'You plan the work.')
  assert.equal(roleLine(undefined), '')
  assert.equal(roleLine('x'.repeat(200), 10).length, 10)
})

test('unusedDays and archiveSummary', () => {
  assert.equal(unusedDays({ lastActiveAt: 0, createdAt: 0 }, 31.5 * 86_400_000), 31)
  assert.equal(archiveSummary([]), 'No routines will stop.')
  assert.equal(archiveSummary(['Daily mail', 'Digest']), 'These routines will stop: Daily mail, Digest.')
})
