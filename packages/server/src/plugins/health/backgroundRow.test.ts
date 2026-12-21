import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { setPlanConfig } from '../claude-plan/status.js'
import { collectHealth } from './check.js'

const bins = { claude: true }
const row = (ctx: Parameters<typeof collectHealth>[0]) => collectHealth(ctx, bins).find((f) => f.id === 'background')

test('MA-5-11: a Cursor Bot gets one row naming the Background model and saying chats run only when you are in them; other Bots get none', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    setPlanConfig(ctx, { enabled: true }) // a model route
    const main = ctx.agents.ensureMain()
    assert.equal(row(ctx), undefined, 'a Claude Bot has nothing to say')
    ctx.agents.update(main.id, { model: 'cursor:auto' })
    ctx.settings.put({ reviewerModel: 'openai:gpt-5-mini' }, 'owner')
    const f = row(ctx)!
    assert.equal(f.title, 'Background work runs on gpt-5-mini')
    assert.match(f.summary, /Cursor runs only when you are in the chat/)
    ctx.agents.update(main.id, { model: 'grok:grok-5' })
    assert.match(row(ctx)!.summary, /^Grok runs only when you are in the chat/)
    ctx.agents.update(main.id, { model: 'openai:gpt-5' })
    assert.equal(row(ctx), undefined)
  } finally { cleanup() }
})
