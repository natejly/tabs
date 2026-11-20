import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crashDialogText, nextCrashDialog, reportCrash, type CrashDeps } from './crashes'

test('reportCrash: posts, dedupes within 10s, falls back to errors.jsonl shape when post fails', async () => {
  let t = 1_000_000
  const posts: unknown[] = []
  const lines: string[] = []
  let fail = false
  const deps: CrashDeps = { post: async (b) => { if (fail) throw new Error('down'); posts.push(b) }, append: (l) => { lines.push(l) }, now: () => t }
  await reportCrash('main', 'a', 's', deps)
  await reportCrash('main', 'a', 's', deps)
  assert.equal(posts.length, 1)
  fail = true
  t += 11_000
  await reportCrash('server-exit', 'a', undefined, deps)
  assert.equal(lines.length, 1)
  const rec = JSON.parse(lines[0])
  assert.equal(rec.source, 'server-exit')
  assert.equal(rec.scope, 'client')
  assert.equal(rec.msg, 'a')
  assert.match(rec.ts, /^\d{4}-/)
})

test('crash dialog: plain sentence, stack only in Dev mode, once per run', () => {
  const err = new Error('boom'); err.stack = 'Error: boom\n    at /Users/me/x.js:1:1'
  assert.equal(crashDialogText(err, true), 'Error: boom\n    at ~/x.js:1:1') // home path redacted
  assert.ok(!/boom|\/Users/.test(crashDialogText(err, false)))
  assert.ok(nextCrashDialog(err, false))
  assert.equal(nextCrashDialog(err, true), null)
})
