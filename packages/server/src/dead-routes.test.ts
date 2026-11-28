import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kvSet } from './db.js'
import { createApp } from './http.js'
import { SettingsStore } from './settings.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('removed routes are gone (404)', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
    for (const [method, path] of [
      ['GET', '/api/files/search?q=x'], ['POST', '/api/files/folder/move'], ['POST', '/api/recovery/reconcile'],
      ['GET', '/api/proactive/nudges'], ['GET', '/api/claude-code/merges'], ['POST', '/api/claude-code/merges'],
      ['POST', '/api/claude-code/merges/m1/push'], ['DELETE', '/api/claude-code/merges/m1'], ['POST', '/api/selfimprove/g1/resolve'],
    ] as const) assert.equal((await app.request(path, { method, headers: H, body: method === 'POST' ? '{}' : undefined })).status, 404, `${method} ${path}`)
  } finally { cleanup() }
})

test('a stored taskLocation (old settings row) still loads and is dropped on the next save', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    kvSet(ctx.db, 'settings', JSON.stringify({ taskLocation: 'host', timezone: 'Pacific/Auckland' }))
    const s = new SettingsStore(ctx.db)
    assert.equal(s.get().timezone, 'Pacific/Auckland')
    assert.equal('taskLocation' in s.get(), false)
    s.put({ taskLocation: 'host', docDiffs: false }, 'owner') // an old client PUTting the whole object back is not a 400
    assert.equal(s.get().docDiffs, false)
    assert.ok(!/taskLocation/.test(JSON.stringify(s.get())))
  } finally { cleanup() }
})
