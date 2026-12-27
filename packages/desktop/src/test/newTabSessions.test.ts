import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeSession } from '@boathouse/protocol'
import { tabModel } from '../renderer/src/lib/openBox'
import { newTabSessions } from '../renderer/src/plugins/claude-code/sessions/newTab'

const now = 1e12
const s = (id: string, o: Partial<CodeSession> = {}): CodeSession => ({ id, agentId: 'b', repoId: 'r', title: id, prompt: 'p', state: 'ready', live: false, createdAt: now - 9e6, startedAt: now - 6e5, turns: 1, files: [], ...o }) as unknown as CodeSession
const list = [s('older', { startedAt: now - 8e6 }), s('newer'), s('running', { state: 'running', live: true }), s('finished', { unreadAt: now - 1e5, endedAt: now - 1e5 }), s('failed', { state: 'failed', error: 'x', startedAt: now - 7e5 } as never), s('asks', { state: 'waiting', live: true, waiting: { kind: 'approval', approvalId: 'a', toolName: 'Bash', summary: 'x' } } as never), s('put-away', { settledAt: now }), s('asleep', { snoozedUntil: now + 1e6 })]
test('needs you and failed first, then finished and unread, then running, then newest; settled and snoozed only by typing', () => {
  const rows = newTabSessions(list, now)
  assert.deepEqual(rows.filter((r) => r.rank !== undefined).map((r) => r.id), ['asks', 'failed', 'finished', 'running', 'newer', 'older'])
  const src = { pages: [], files: [], sites: [], commands: [], home: { bookmarks: [], recent: [] }, coding: true, own: true, botId: 'b', codeSessions: rows } as never
  const sec = tabModel('', src, now).sections.find((x) => x.id === 'coding')
  assert.deepEqual(sec?.rows.map((r) => r.label), ['asks', 'failed', 'finished', 'running', 'newer', 'older'])
  assert.match(sec!.rows[0]!.age!, /^Needs you · /)
  assert.equal(sec!.rows[0]!.tone, 'warn')
  assert.deepEqual(sec!.rows.map((r) => r.dot), ['warn', 'bad', 'ok', 'run', 'idle', 'idle'])
  assert.ok(tabModel('put-away', src, now).all.some((r) => r.id === 'session-put-away'))
})
