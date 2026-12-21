import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { createRouter } from '../../providers/router.js'
import { beginSignIn, planHooks, planModels, publicStatus, signOut } from '../chatgpt/session.js'
import { TEST_BIN, TEST_HOME } from './cli.js'
import { resetStatus } from './status.js'

test('local ChatGPT account serves attended Bots through Codex, disconnect is local, no API key fallback', async (t) => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const saved = { ...process.env }
  process.env[TEST_BIN] = path.join(import.meta.dirname, 'fakecodex.mjs')
  process.env[TEST_HOME] = path.join(root, 'cli')
  resetStatus()
  t.after(() => { process.env = saved; resetStatus(); cleanup() })
  assert.equal((await publicStatus(ctx)).viaCodex, true)
  assert.ok('session' in await beginSignIn(ctx))
  const model = 'openai:fake-codex-1'
  assert.deepEqual((await planModels(ctx)).map((m) => m.id), [model])
  const client = createRouter(() => undefined, async () => { throw Error('unexpected HTTP request') }, undefined, () => planHooks(ctx))
  assert.equal(client.runsUnattended!(model, 'routine'), false)
  const req = { model, source: 'user' as const, effort: 'low' as const, system: [], tools: [], messages: [{ role: 'user' as const, content: 'hello' }] }
  const h = { start() {}, delta() {} }
  const answer = await client.stream(req, h)
  assert.match(JSON.stringify(answer.content), /hello/)
  assert.equal(answer.usage.output_tokens, 10)
  await assert.rejects(client.stream({ ...req, source: 'routine' }, h), /only runs chats/)
  const probe = { ...req, messages: [{ role: 'user' as const, content: 'TABS_DYNAMIC_PROBE' }], tools: [{ name: 'tabs_echo', input_schema: { type: 'object' as const } }] }
  const call = await client.stream(probe, h)
  assert.equal(call.stop_reason, 'tool_use')
  assert.deepEqual(call.content, [{ type: 'tool_use', id: 'probe', name: 'tabs_echo', input: { text: 'ok' } }])
  await assert.rejects(client.stream({ ...probe, toolChoice: 'none' }, h), /outside this chat/)
  await signOut(ctx)
  assert.equal((await publicStatus(ctx)).status, 'disconnected')
  assert.deepEqual(await planModels(ctx), [])
  assert.ok('session' in await beginSignIn(ctx))
  for (const state of ['apiKey', 'none']) {
    fs.writeFileSync(path.join(root, 'cli/codex/fake-auth'), state)
    resetStatus()
    assert.equal((await publicStatus(ctx)).status, 'disconnected')
    assert.deepEqual(await planModels(ctx), [])
  }
})
