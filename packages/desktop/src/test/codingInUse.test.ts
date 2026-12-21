import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codingInUse, createInUseCache } from '../renderer/src/plugins/claude-code/inUseModel'

const bot = (plugins?: string[], archived = false) => ({ kind: 'bot' as const, plugins, archived })

test('codingInUse: nothing in use is quiet', () => {
  assert.equal(codingInUse({ repos: 0, sessions: 0, bots: [bot(['web'])] }), false)
  assert.equal(codingInUse({}), false)
})

test('codingInUse: each trigger alone', () => {
  assert.equal(codingInUse({ repos: 1, sessions: 0, bots: [bot(['web'])] }), true)
  assert.equal(codingInUse({ repos: 0, sessions: 1, bots: [bot(['web'])] }), true)
  assert.equal(codingInUse({ repos: 0, sessions: 0, bots: [bot(['web', 'claude-code'])] }), true)
})

test('codingInUse: a Bot with an unset list is legacy and an archived one does not count', () => {
  assert.equal(codingInUse({ repos: 0, sessions: 0, bots: [bot(undefined)] }), false)
  assert.equal(codingInUse({ repos: 0, sessions: 0, bots: [bot(['claude-code'], true)] }), false)
})

test('inUse cache: two calls inside 10 s make one fetch; a later one refetches; a failure counts as none', async () => {
  let n = 0, t = 0
  const c = createInUseCache(async () => { n++; return { repos: 2, sessions: 0 } }, () => t)
  await c.get(); t = 9_000; await c.get()
  assert.equal(n, 1)
  t = 10_000; await c.get()
  assert.equal(n, 2)
  const bad = createInUseCache(async () => { throw new Error('x') }, () => 0)
  assert.deepEqual(await bad.get(), { repos: 0, sessions: 0 })
})
