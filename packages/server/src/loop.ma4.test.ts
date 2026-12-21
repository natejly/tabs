// MA-4: a tool image that reaches a model which cannot read images posts one owner notice per turn; ToolCtx.can follows the model's caps.
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { setModelConfig } from './providers/registry.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'
import type { ToolDef } from './tools/types.js'

afterEach(() => setModelConfig(undefined, undefined))

const PNG = Buffer.from('not-really-a-png').toString('base64')
const seen: (boolean | undefined)[] = []
const shot: ToolDef = {
  name: 'acme_shot', description: 'attach two images', properties: {}, required: [], readOnly: true, summary: () => 'shot',
  async run(_i, c) {
    seen.push(c.can?.('imageResults'))
    c.attach?.([{ mediaType: 'image/png', dataBase64: PNG }, { mediaType: 'image/png', dataBase64: PNG }])
    return 'attached'
  },
}
const acme = ({ id: 'acme', name: 'Acme', icon: 'terminal', version: '1.0.0', description: 'x', tools: [shot], hot: ['acme_shot'], outbound: [], hidden: true, suggestable: false, defaultEnabled: false }) as unknown as PluginManifest

async function run(model: string, calls: number) {
  seen.length = 0
  const script = [...Array.from({ length: calls }, (_, k) => [toolUse(`t${k}`, 'acme_shot', {})]), [text('done')]]
  const { ctx, cleanup } = makeCtx(new FakeClaude(script as never), undefined, [acme])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'], model })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'look' })
    await ctx.loop.idle(main.id)
    return ctx.tx.page(main.id, undefined, 100, main.currentSessionId).filter((e) => e.body.kind === 'notice' && /tool results/.test((e.body as { text: string }).text)).length
  } finally { cleanup() }
}

test('MA-4 blind model: two image calls in one turn post exactly one notice; can() is false', async () => {
  assert.equal(await run('local:mistral-7b', 2), 1)
  assert.deepEqual(seen, [false, false])
})

test('MA-4 vision model: no notice; can() is true', async () => {
  assert.equal(await run('anthropic:claude-sonnet-4-5', 2), 0)
  assert.deepEqual(seen, [true, true])
})
