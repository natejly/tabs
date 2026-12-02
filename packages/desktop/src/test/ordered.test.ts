import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ordered } from '../renderer/src/plugins/claude-code/tab/ordered'

test('ordered: overlapping sends run one at a time in call order, a failure does not drop the rest', async () => {
  const run = ordered(), log: string[] = []
  const job = (n: string, ms: number, fail = false) => () => new Promise<string>((res, rej) => { log.push(`start ${n}`); setTimeout(() => { log.push(`end ${n}`); fail ? rej(new Error(n)) : res(n) }, ms) })
  const all = await Promise.allSettled([run(job('a', 20)), run(job('b', 1, true)), run(job('c', 1))])
  assert.deepEqual(log, ['start a', 'end a', 'start b', 'end b', 'start c', 'end c'])
  assert.deepEqual(all.map((r) => r.status), ['fulfilled', 'rejected', 'fulfilled'])
})
