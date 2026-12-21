import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sessionPill } from '../renderer/src/plugins/claude-code/sessions/pills'

const base = { phase: 'running', state: 'running', live: true, step: 'Editing' } as never
test('pills: plan, connecting, working, completed-unread', () => {
  assert.equal(sessionPill({ ...(base as object), phase: 'needs_you', state: 'waiting', waiting: { title: 'Plan', kind: 'approval', toolName: 'ExitPlanMode' } } as never)?.label, 'Plan ready')
  assert.equal(sessionPill({ ...(base as object), step: 'Starting' } as never)?.label, 'Connecting')
  assert.equal(sessionPill(base)?.label, 'Working')
  const done = { phase: 'ready', state: 'idle', live: false } as never
  assert.equal(sessionPill(done), undefined)
  assert.equal(sessionPill({ ...(done as object), unreadAt: 5 } as never)?.label, 'Completed')
  assert.equal(sessionPill({ ...(done as object), unreadAt: 5, settledAt: 6 } as never), undefined)
  assert.equal(sessionPill({ ...(done as object), unreadAt: 5, wokeAt: 5 } as never)?.label, 'Woke') // a snooze that ended, until the owner opens it
  assert.equal(sessionPill({ ...(done as object), wokeAt: 5 } as never), undefined) // read: no pill
})
