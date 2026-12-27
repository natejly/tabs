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

test('what a Bot started while the window was hidden opens when it is back, also when it is over by then', () => {
  const now = 10_000_000, hiddenAt = now - 3_600_000
  const during = s({ id: 'during', createdAt: hiddenAt + 60_000, startedAt: hiddenAt + 60_000 })
  const over = s({ id: 'over', live: false, createdAt: hiddenAt + 120_000, startedAt: hiddenAt + 120_000 })
  const before = s({ id: 'before', createdAt: hiddenAt - 60_000, startedAt: hiddenAt - 60_000 })
  const waiting = s({ id: 'waiting', live: false, createdAt: hiddenAt + 60_000, startedAt: undefined })
  const mine = s({ id: 'mine', origin: 'user', startedAt: hiddenAt + 60_000 })
  const opened = new Set<string>()
  assert.deepEqual(pickAutoOpen([during, over, before, waiting, mine], 'bot', opened, now, hiddenAt).map((x) => x.id), ['during', 'over'])
  assert.deepEqual(pickAutoOpen([during, over], 'bot', opened, now, hiddenAt), []) // once
})

test('proactive panels: Diff after a turn with new edits, PR once, refused when the owner picked a panel, and never again until something new', async () => {
  const { pickProactive } = await import('../renderer/src/plugins/claude-code/sessions/autoOpen')
  const seen = new Map()
  const tab = () => true
  const at = (o: Partial<CodeSession>) => s({ turns: 1, files: [], ...o })
  assert.deepEqual(pickProactive([at({})], seen, tab, () => false), []) // first sight only records
  assert.deepEqual(pickProactive([at({ turns: 2, files: ['a.ts'] })], seen, tab, () => false), [{ id: 'a', panel: 'diff' }])
  assert.deepEqual(pickProactive([at({ turns: 3, files: ['a.ts'] })], seen, tab, () => false), []) // same edits: nothing new
  assert.deepEqual(pickProactive([at({ turns: 4, files: ['a.ts', 'b.ts'] })], seen, tab, () => true), []) // the owner picked a panel
  assert.deepEqual(pickProactive([at({ turns: 5, files: ['a.ts', 'b.ts'] })], seen, tab, () => false), []) // refused change counts as seen
  assert.deepEqual(pickProactive([at({ turns: 5, files: ['a.ts', 'b.ts'], result: { pr: { url: 'u' } } as CodeSession['result'] })], seen, tab, () => false), [{ id: 'a', panel: 'pr' }])
  assert.deepEqual(pickProactive([at({ turns: 6, files: ['c.ts'] })], seen, () => false, () => false), []) // no tab open for it
})
