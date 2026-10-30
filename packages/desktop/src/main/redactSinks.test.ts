import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rememberSecret } from '@boathouse/protocol/redact'
import { crashDialogText, reportCrash, type CrashDeps } from './crashes'
import { notificationFor, redactLines } from './logic'

const KEY = 'sk-' + 'a1B2c3D4e5F6g7H8i9J0k1L2'

test('reportCrash redacts msg+stack for post and the jsonl fallback; dev dialog too', async () => {
  const posts: any[] = []
  const lines: string[] = []
  let fail = false
  const deps: CrashDeps = { post: async (b) => { if (fail) throw new Error('x'); posts.push(b) }, append: (l) => { lines.push(l) }, now: () => 1 }
  await reportCrash('main', `boom ${KEY}`, `at /Users/alice/x.ts ${KEY}`, deps)
  assert.ok(!JSON.stringify(posts).includes(KEY) && !JSON.stringify(posts).includes('alice'))
  fail = true
  await reportCrash('main', `again ${KEY}`, `at /Users/alice/x.ts`, { ...deps, now: () => 99_999_999 })
  assert.ok(lines.length === 1 && !lines[0].includes(KEY) && !lines[0].includes('alice'))
  assert.ok(!crashDialogText(new Error(`k ${KEY}`), true).includes(KEY))
})

test('notificationFor redacts title and body', () => {
  const entry = { entryId: 'e', createdAt: 0, body: { kind: 'error', message: `rate limit for token=${KEY} at /Users/bob/f` } } as any
  const n = notificationFor(entry, 'Bot', true)!
  assert.ok(!n.body.includes(KEY) && !n.body.includes('bob'))
})

test('redactLines redacts per line, across chunk splits, and flushes the tail; remembered values hidden', async () => {
  rememberSecret('exact-token-value-1234')
  const t = redactLines()
  let out = ''
  t.on('data', (d) => { out += d })
  t.write(`one ${KEY.slice(0, 10)}`)
  t.write(`${KEY.slice(10)}\ntwo exact-token-value-1234\ntail ${KEY}`)
  await new Promise((r) => t.end(r))
  assert.ok(!out.includes(KEY) && !out.includes('exact-token-value-1234'), out)
  assert.ok(out.startsWith('one [secret hidden]\ntwo [secret hidden]\ntail [secret hidden]'))
})
