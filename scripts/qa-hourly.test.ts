import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  commandsFor, forbidden, formatLine, needsIssue, PERSONA_CMDS, PERSONA_TITLE, plan, SCOPED_CMD, SCOPED_TITLE, shas, shouldSkip, windowIso, WINDOW_MS,
} from './qa-hourly.mjs'

test('skip only when nothing merged and persona tests last passed', () => {
  assert.equal(shouldSkip(0, true), true)
  assert.equal(shouldSkip(0, false), false)
  assert.equal(shouldSkip(2, true), false)
})

test('plan runs scoped tests only for new commits, and never the full suite', () => {
  assert.deepEqual(plan(0, true), [])
  assert.deepEqual(plan(0, false), ['persona'])
  assert.deepEqual(plan(3, true), ['scoped', 'persona'])
  for (const n of [0, 1, 5]) {
    for (const passed of [true, false]) {
      for (const step of commandsFor(plan(n, passed))) {
        assert.equal(forbidden(step.cmd), false, step.cmd.join(' '))
        assert.equal(step.cmd.includes('test:full'), false)
        assert.equal(step.cmd.includes('electron-vite'), false)
        assert.equal(step.cmd.includes('install'), false)
      }
    }
  }
  assert.ok(SCOPED_CMD.includes('--no-e2e'))
  assert.equal(PERSONA_CMDS.length, 2)
  assert.equal(forbidden(['pnpm', 'test:full']), true)
  assert.equal(forbidden(['pnpm', 'e2e']), true)
  assert.equal(forbidden(['pnpm', 'install']), true)
  assert.equal(forbidden(['pnpm', 'exec', 'electron-vite', 'build']), true)
})

test('an open issue with the same title is not filed again', () => {
  assert.equal(needsIssue([SCOPED_TITLE], SCOPED_TITLE), false)
  assert.equal(needsIssue(['QA hourly: scoped tests failed (old)'], SCOPED_TITLE), true)
  assert.equal(needsIssue([], PERSONA_TITLE), true)
})

test('rev-list output and the 70 minute window', () => {
  assert.deepEqual(shas('abc1234\n\n0123456789abcdef\nnot a sha\n'), ['abc1234', '0123456789abcdef'])
  assert.deepEqual(shas(''), [])
  const now = Date.parse('2026-10-24T06:00:00Z')
  assert.equal(windowIso(now), new Date(now - WINDOW_MS).toISOString())
  assert.equal(WINDOW_MS, 70 * 60 * 1000)
  assert.match(formatLine('2026-10-24T06:00:00.000Z', 'skip', 'commits=0'), /^2026-10-24T06:00:00.000Z {2}skip {2}commits=0$/)
})
