import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { callSecret, SECRET_NAME, secretTool } from './secrettool.js'

test('request_secret takes a name, a kind and a note, never a session id; an ended session is refused', async () => {
  const t = secretTool()
  assert.deepEqual(Object.keys((t.inputSchema as { properties: object }).properties), ['name', 'kind', 'note'])
  assert.equal((t.inputSchema as { additionalProperties: boolean }).additionalProperties, false)
  assert.equal(SECRET_NAME, 'mcp__boathouse__request_secret')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const r = await callSecret(ctx, 'nope', { name: 'x', note: 'y' }, new AbortController().signal)
    assert.equal(r.isError, true)
  } finally { cleanup() }
})
