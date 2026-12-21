import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import { crashDialogText, hookGuestCrashes, nextCrashDialog, originOf, reportCrash, type CrashDeps } from './crashes'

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

test('hookGuestCrashes: a webview guest crash is reported with its origin only; other web contents are ignored', () => {
  const app = new EventEmitter()
  const msgs: string[] = []
  hookGuestCrashes(app, (m) => msgs.push(m))
  const guest = (type: string, url: string) => Object.assign(new EventEmitter(), { getType: () => type, getURL: () => url })
  const web = guest('webview', 'https://example.com/private/path?token=secret#frag')
  const win = guest('window', 'file:///app/index.html')
  app.emit('web-contents-created', {}, web)
  app.emit('web-contents-created', {}, win)
  win.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
  assert.deepEqual(msgs, [])
  web.emit('render-process-gone', {}, { reason: 'oom', exitCode: 9 })
  assert.equal(msgs.length, 1)
  assert.match(msgs[0], /oom exit 9 \(https:\/\/example\.com\)/)
  assert.ok(!/private|secret|frag/.test(msgs[0]))
  assert.equal(originOf('not a url'), 'unknown')
})
