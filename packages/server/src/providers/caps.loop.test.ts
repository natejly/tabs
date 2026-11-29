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

test('PDFs go to the attachments hook as native documents only when the model\'s caps say so', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const owner = ctx.plugins.list().find((p) => p.attachments)!
    const seen: boolean[] = []
    const orig = owner.attachments!
    owner.attachments = async (c, refs, caps) => (seen.push(caps.documents), orig(c, refs, caps))
    // No model that can be chosen takes a native document block now (the Anthropic API was the only one), so every row is false; the hook still passes the cap through.
    for (const model of ['openai:gpt-6.1-sol', 'local:z', 'claude-cli:claude-sonnet-5-5']) {
      ctx.agents.update(main.id, { model })
      await (ctx.loop as any).attachmentContent(ctx.agents.get(main.id), [{ id: 'nope', name: 'f.pdf' }])
    }
    assert.deepEqual(seen, [false, false, false])
  } finally { cleanup() }
})
