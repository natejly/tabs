import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addNeedsSource, goNext, type Stop } from '../renderer/src/lib/needsNext'

test('the key walks questions before unread finishes, oldest first, across sources, once per shared key', async () => {
  const seen: string[] = []
  const stop = (key: string, rank: 0 | 1, at: number, more: Partial<Stop> = {}): Stop => ({ key, rank, at, open: () => seen.push(more.prefer ? `${key}*` : key), ...more })
  const off = [
    addNeedsSource(() => [stop('approval:1', 0, 5), stop('bot:b', 1, 1)]),
    addNeedsSource(async () => [stop('approval:1', 0, 5, { prefer: true }), stop('code:q', 0, 2, { here: true })]),
    addNeedsSource(() => { throw new Error('one broken source') }),
  ]
  for (let i = 0; i < 4; i++) assert.equal(await goNext(), true)
  assert.deepEqual(seen, ['approval:1*', 'bot:b', 'code:q', 'approval:1*'], 'the one already in front is passed on the first press')
  off.forEach((f) => f())
  assert.equal(await goNext(), false)
})
