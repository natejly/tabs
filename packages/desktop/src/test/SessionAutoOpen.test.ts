import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeSession } from '@boathouse/protocol'
import { pickAutoOpen } from '../renderer/src/plugins/claude-code/sessions/autoOpen'

const NOW = 1_000_000
const s = (o: Partial<CodeSession>) => ({ id: 'a', agentId: 'bot', live: true, createdAt: NOW - 1000, startedAt: NOW - 1000, ...o }) as CodeSession

test('a fresh Bot-started live session opens once, then never again', () => {
  const opened = new Set<string>()
  assert.deepEqual(pickAutoOpen([s({})], 'bot', opened, NOW).map((x) => x.id), ['a'])
  assert.deepEqual(pickAutoOpen([s({})], 'bot', opened, NOW + 2000), [])
})

test('history, reloads, owner-started, other Bots and finished sessions never open', () => {
  const old = s({ id: 'old', startedAt: NOW - 60_000 })
  const mine = s({ id: 'mine', origin: 'user' })
  const other = s({ id: 'other', agentId: 'x' })
  const done = s({ id: 'done', live: false })
  assert.deepEqual(pickAutoOpen([old, mine, other, done], 'bot', new Set(), NOW), [])
  assert.deepEqual(pickAutoOpen([s({})], null, new Set(), NOW), [])
})
