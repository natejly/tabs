import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AuditEvent } from '@boathouse/protocol'
import { filterAudit, undoableEntry, UNDO_WINDOW_MS } from '../renderer/src/lib/audit'

const ev = (id: string, kind: string, data: Record<string, unknown>, ts = 1000): AuditEvent => ({ id, ts, kind, data })

test('Automated filter keeps hands-off writes and undo records only; undo shows until window or undone', () => {
  const auto = ev('1', 'tool_call', { status: 'done', surface: 'writes', authorizedBy: 'standing' })
  const approved = ev('2', 'tool_call', { status: 'done', surface: 'writes', authorizedBy: 'approval' })
  const read = ev('3', 'tool_call', { status: 'done', authorizedBy: 'standing' })
  const undoable = ev('4', 'tool_undoable', { entryId: 'e1' })
  const autoMode = ev('6', 'tool_call', { status: 'done', surface: 'writes', authorizedBy: 'auto-mode' })
  const all = [auto, approved, read, undoable, autoMode]
  assert.deepEqual(filterAudit(all, { automated: true }).map((e) => e.id), ['1', '4', '6'])
  assert.equal(undoableEntry(undoable, all, 1000 + 5), 'e1')
  assert.equal(undoableEntry(undoable, all, 1000 + UNDO_WINDOW_MS + 1), undefined)
  assert.equal(undoableEntry(undoable, [...all, ev('5', 'tool_undone', { entryId: 'e1' })], 1005), undefined)
  assert.equal(undoableEntry(auto, all, 1005), undefined)
})
