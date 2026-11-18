import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text } from '../testutil.js'

const png = [{ mediaType: 'image/png', dataBase64: 'AAAA' }]
const acme = { id: 'acme', name: 'Acme', baseUrl: 'https://acme.test/v1', keyRef: 'custom:acme' }

async function notices(model: string, o: { overrides?: Record<string, { vision?: boolean }> } = {}): Promise<number> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('ok')]]))
  try {
    ctx.settings.put({ customProviders: [acme], modelOverrides: o.overrides ?? {} }, 'owner')
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { model })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'i1', text: 'look', images: png })
    await ctx.loop.idle(main.id)
    return ctx.tx.page(main.id).filter((e) => e.body.kind === 'notice' && /can't read images/.test((e.body as { text: string }).text)).length
  } finally { cleanup() }
}

test('the "model can\'t see images" notice fires for any non-vision model: custom, local, Fireworks; not for vision ones or after an override', async () => {
  assert.equal(await notices('acme:some-text-model'), 1, 'custom, no vision in its name')
  assert.equal(await notices('local:qwen3-8b'), 1, 'local')
  assert.equal(await notices('fireworks:accounts/fireworks/models/llama-v3p3-70b-instruct'), 1)
  assert.equal(await notices('acme:gpt-4o'), 0, 'custom with a vision-looking name')
  assert.equal(await notices('local:llava-1.6'), 0)
  assert.equal(await notices('anthropic:claude-sonnet-5-5'), 0)
  assert.equal(await notices('acme:some-text-model', { overrides: { 'acme:some-text-model': { vision: true } } }), 0, 'owner says it can')
  assert.equal(await notices('acme:gpt-4o', { overrides: { 'acme:gpt-4o': { vision: false } } }), 1, 'owner says it cannot')
})

test('PDFs go to the attachments hook as native documents only when the model\'s caps say so', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ customProviders: [acme] }, 'owner')
    const main = ctx.agents.ensureMain()
    const owner = ctx.plugins.list().find((p) => p.attachments)!
    const seen: boolean[] = []
    const orig = owner.attachments!
    owner.attachments = async (c, refs, caps) => (seen.push(caps.documents), orig(c, refs, caps))
    for (const model of ['anthropic:claude-sonnet-5-5', 'openai:gpt-6.1-sol', 'fireworks:accounts/x/models/y', 'local:z', 'acme:m', 'claude-cli:claude-sonnet-5-5']) {
      ctx.agents.update(main.id, { model })
      await (ctx.loop as any).attachmentContent({ agent: ctx.agents.get(main.id) }, [{ id: 'nope', name: 'f.pdf' }])
    }
    assert.deepEqual(seen, [true, false, false, false, false, false])
  } finally { cleanup() }
})
