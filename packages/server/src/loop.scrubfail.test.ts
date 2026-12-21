// scrubToolResult keeps saved passwords and imported cookies from the model; a scrub that throws must withhold the result, never pass it through.
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { PluginManifest } from './plugins/types.js'
import { SCRUB_FAILED, scrubByPlugins } from './plugins/scrubhooks.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })

const plugin = (scrub: PluginManifest['scrubToolResult']): PluginManifest => ({
  id: 'zzs', name: 'ZZS', icon: 'x', version: '1', description: 'zz', hot: [], outbound: [], defaultEnabled: false,
  tools: [{ name: 'zz_page', description: 'page', properties: {}, required: [], summary: () => 'page', readOnly: true, run: async () => 'page text with hunter2-MARKER' }],
  scrubToolResult: scrub,
})

async function modelSaw(scrub: PluginManifest['scrubToolResult']): Promise<string> {
  const claude = new FakeClaude([[toolUse('t1', 'zz_page', {})], [text('done')]])
  const m = makeCtx(claude, undefined, [plugin(scrub)]); cleanups.push(m.cleanup)
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'zzs'] })
  await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
  await m.ctx.loop.idle(main.id)
  return JSON.stringify(claude.calls[1]?.messages ?? claude.calls)
}

test('a working scrub still redacts the result', async () => {
  const saw = await modelSaw((_c, _a, _t, s) => s.replace('hunter2-MARKER', '[redacted]'))
  assert.ok(!saw.includes('hunter2-MARKER') && saw.includes('[redacted]'))
})

test('a scrub that throws withholds the result: the marker never reaches the model', async () => {
  const saw = await modelSaw(() => { throw new Error('db closing') })
  assert.ok(!saw.includes('hunter2-MARKER'), 'unscrubbed text reached the model')
  assert.ok(saw.includes('withheld'))
})

test('a scrub that returns no text withholds the result too', async () => {
  const saw = await modelSaw((() => undefined) as never)
  assert.ok(!saw.includes('hunter2-MARKER'))
})

test('scrubByPlugins: one failing plugin withholds, even when an earlier plugin already ran', () => {
  const m = makeCtx(new FakeClaude([]), undefined, [plugin(() => { throw new Error('x') })]); cleanups.push(m.cleanup)
  assert.equal(scrubByPlugins(m.ctx, m.ctx.agents.ensureMain(), 'zz_page', 'secret'), SCRUB_FAILED)
})
