import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeRail, type CodeRailSession } from '../renderer/src/lib/code/rail'

const s = (id: string, over: Partial<CodeRailSession> = {}): CodeRailSession => ({
  id, agentId: 'a', title: id, state: 'stopped', live: false, createdAt: Number(id) || 1, cli: 'Claude Code', ...over,
})

test('code rail: running and queued before recent finished, newest first, cap the finished ones, keep other CLIs', () => {
  const rows = codeRail([
    s('1', { createdAt: 1, state: 'stopped' }),
    s('5', { createdAt: 5, state: 'running', live: true }),
    s('4', { createdAt: 4, state: 'queued', cli: 'Codex' }),
    s('3', { createdAt: 3, state: 'idle', cli: 'Codex' }),
    s('2', { createdAt: 2, state: 'failed' }),
    s('9', { createdAt: 9, state: 'waiting', live: true }),
  ], 2)
  assert.deepEqual(rows.map((r) => [r.id, r.cli]), [['9', 'Claude Code'], ['5', 'Claude Code'], ['4', 'Codex'], ['3', 'Codex'], ['2', 'Claude Code']])
})

test('code rail: empty in, empty out', () => {
  assert.deepEqual(codeRail([]), [])
})
