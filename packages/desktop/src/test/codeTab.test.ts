import assert from 'node:assert/strict'
import test from 'node:test'
import type { CodeEvent, CodeSession } from '@boathouse/protocol'
import { buildRows, controlView, enforcesAsk, phaseOf, queueAfter } from '../renderer/src/plugins/claude-code/tab/model'

const s = (o: Partial<CodeSession> = {}): CodeSession => ({ id: 's', agentId: 'b1', repoId: 'r', cwd: '/r', title: 't', prompt: 'p', source: 'agent', state: 'running', live: true, files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1, ...o }) as CodeSession
const name = (id: string) => (id === 'b1' ? 'Kite' : 'Other')

test('control: legacy record is the Bot driving; owner hold offers a hand back to the starting Bot', () => {
  assert.deepEqual(controlView(s(), name), { mine: false, label: 'Kite is driving', action: 'take', actionLabel: 'Take over', giveTo: 'b1' })
  const v = controlView(s({ control: { holder: 'owner', since: 2 } }), name)
  assert.equal(v.label, "You're driving"); assert.equal(v.actionLabel, 'Hand to Kite'); assert.equal(v.action, 'give')
})
test('rows: results fold into calls, text merges, edits and commands are named', () => {
  const ev = [
    { seq: 1, at: 1, kind: 'text', text: 'Hel' }, { seq: 2, at: 1, kind: 'text', text: 'lo' },
    { seq: 3, at: 1, kind: 'tool_use', id: 'a', name: 'Bash', input: { command: 'pnpm test' } },
    { seq: 4, at: 1, kind: 'tool_result', toolUseId: 'a', tail: 'boom', isError: true },
    { seq: 5, at: 1, kind: 'tool_use', id: 'b', name: 'Edit', input: { file_path: 'src/a.ts' } },
    { seq: 6, at: 1, kind: 'status', state: 'running' },
  ] as CodeEvent[]
  const rows = buildRows(ev)
  assert.equal(rows.length, 3)
  assert.deepEqual(rows[0], { kind: 'text', seq: 1, text: 'Hello' })
  assert.equal(rows[1]!.kind === 'tool' && rows[1]!.status, 'error')
  assert.equal(rows[2]!.kind === 'tool' && rows[2]!.file, 'src/a.ts')
})
test('phase, ask enforcement and queue', () => {
  assert.equal(phaseOf(s({ state: 'waiting' })), 'needs_you')
  assert.equal(phaseOf(s({ state: 'idle', live: false, files: ['a'] })), 'ready')
  assert.equal(enforcesAsk({ engine: 'acp' }), false); assert.equal(enforcesAsk({}), true)
  assert.equal(queueAfter(2, { turnsEnded: 1, live: true }), 1); assert.equal(queueAfter(2, { turnsEnded: 0, live: false }), 0)
})
