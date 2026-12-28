import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeSession } from '@tabs/protocol'
import { pickAutoOpen, pickDue } from '../renderer/src/plugins/claude-code/sessions/autoOpen'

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

test('a look that was dropped because the Bot changed is made up by the next one, for the Bot that was open; what the new Bot did before stays history', () => {
  const hiddenAt = 10_000_000, back = hiddenAt + 3_600_000
  const over = s({ id: 'over', live: false, createdAt: hiddenAt + 60_000, startedAt: hiddenAt + 60_000 })
  const theirs = s({ id: 'theirs', agentId: 'two', live: false, createdAt: hiddenAt + 60_000, startedAt: hiddenAt + 60_000 })
  const due = new Map([['bot', hiddenAt], ['two', back]]), opened = new Set<string>() // the look for `bot` was dropped: nobody picked from its answer
  assert.deepEqual(pickDue([over, theirs], due, 'two', opened, back + 100, back + 50).map((x) => [x.s.id, x.isNew]), [['over', true]])
  assert.deepEqual([...due], [['two', back + 50]], 'only the open Bot is due after an answer')
  const later = s({ id: 'later', live: false, createdAt: back + 60_000, startedAt: back + 60_000 }) // `bot` started it while the other one was open
  due.set('bot', back + 3_600_000)
  assert.deepEqual(pickDue([over, theirs, later], due, 'bot', opened, back + 3_600_100, back + 3_600_000).map((x) => x.s.id), [])
})

test('proactive panels: a session that started and ended its turn between two looks gets its panels at first sight', async () => {
  const { pickProactive } = await import('../renderer/src/plugins/claude-code/sessions/autoOpen')
  const over = s({ turns: 1, files: ['a.ts'], result: { pr: { url: 'u' } } as CodeSession['result'] }), idle = s({ id: 'b', turns: 0, files: [] })
  const seen = new Map(), fresh = new Set(['a', 'b'])
  assert.deepEqual(pickProactive([over, idle], seen, () => true, () => false, fresh), [{ id: 'a', panel: 'diff' }, { id: 'a', panel: 'pr' }])
  assert.deepEqual(pickProactive([over, idle], seen, () => true, () => false, fresh), []) // once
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
