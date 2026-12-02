import assert from 'node:assert/strict'
import { test } from 'node:test'

const g = globalThis as Record<string, unknown>
g.window = { desktop: { getServerConnection: async () => ({ url: 'http://127.0.0.1:1', token: 't' }), environment: { platform: 'darwin' } } }
const calls: { url: string; body: unknown }[] = []
let answer: unknown = { id: 's1' }
g.fetch = async (url: string, init: { body?: string }) => { calls.push({ url, body: init.body ? JSON.parse(init.body) : undefined }); return new Response(JSON.stringify(answer), { status: 200 }) }

const { codeApi } = await import('../renderer/src/plugins/claude-code/api')
const { errText } = await import('../renderer/src/api')

test('Resume under low memory: the 200 `needsConfirmation` answer is surfaced as the "resume anyway" prompt, and the confirmed retry sends confirm', async () => {
  answer = { needsConfirmation: true, freeMemoryPct: 12 }
  calls.length = 0
  const e = await codeApi.resume('s1').then(() => undefined, (x: unknown) => x)
  assert.ok(e, 'the answer is not swallowed as a success')
  assert.match(errText(e), /Only 12% of memory is free\..*resume anyway/)
  assert.deepEqual(calls[0]!.body, {}, 'the first try does not confirm')
  answer = { id: 's1' }
  await codeApi.resume('s1', true)
  assert.deepEqual(calls[1]!.body, { confirm: true })
})
