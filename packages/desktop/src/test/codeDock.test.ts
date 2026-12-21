import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DOCK_MIN, clampDock, dockWasOpen, orphans, setDockOpen } from '../renderer/src/plugins/claude-code/tab/dock'
import { viewApi } from '../renderer/src/plugins/claude-code/tab/viewApi'

test('dock height stays between the minimum and what leaves the transcript room', () => {
  assert.equal(clampDock(10, 800), DOCK_MIN)
  assert.equal(clampDock(300, 800), 300)
  assert.equal(clampDock(900, 800), 640)
  assert.equal(clampDock(500, 200), DOCK_MIN, 'a tiny tab never goes below the minimum')
})

test('open state is per session and toggles', () => {
  assert.equal(dockWasOpen('a'), false)
  setDockOpen('a', true); assert.equal(dockWasOpen('a'), true); assert.equal(dockWasOpen('b'), false)
  setDockOpen('a', false); assert.equal(dockWasOpen('a'), false)
})

test('a dock shell is reaped only when no coding tab holds its session any more', () => {
  const items = [{ kind: 'code', ref: 's1' }, { kind: 'codeview', ref: 'diff:s2' }, { kind: 'web', ref: 's3' }]
  assert.deepEqual(orphans(['s1', 's2', 's3', 's4'], items), ['s2', 's3', 's4'])
  assert.deepEqual(orphans(['s1'], items), [])
})

test('cwd is never sent by the client: the shell start body carries no folder, so the server resolves it from the session record', async () => {
  const seen: { url: string; body: unknown }[] = []
  const g = globalThis as unknown as { fetch: unknown; window?: unknown }
  const keep = g.fetch
  const keepWin = g.window
  g.window = { desktop: { getServerConnection: async () => ({ url: 'http://127.0.0.1:1', token: 't' }), environment: { platform: 'darwin' } } }
  g.fetch = async (u: string, init?: { body?: string }) => { seen.push({ url: String(u), body: init?.body ? JSON.parse(init.body) : undefined }); return new Response('{}', { headers: { 'content-type': 'application/json' } }) }
  try { await viewApi.startShell('s1').catch(() => {}) } finally { g.fetch = keep; g.window = keepWin }
  assert.ok(seen.length > 0, 'the start request was made')
  for (const s of seen) assert.ok(!('cwd' in ((s.body as object) ?? {})), 'no cwd in the request')
})
