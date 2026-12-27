import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import '../acp-engine/index.js'
import '../codex-cli/index.js'
import '../cursor-cli/index.js'
import '../cursor-engine/index.js'
import '../grok-cli/index.js'
import { closeBrowserMcp, ensureBrowserMcp, hostOf, sdkEnv, sdkServers } from './browsermcp.js'
import { registeredEngines } from './engines.js'
import { newRec, setup } from './fakesdk.js'

test('the session tool host goes only to engines that can take it alone: never Cursor or Grok, never an outside agent, and closing ends it', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, root, {}, false)
  const bot = ctx.agents.ensureMain()
  try {
    assert.deepEqual(Object.fromEntries(registeredEngines().map((e) => [e.id, !!e.hostTools])), { acp: true, codex: true, cursor: false, 'cursor-cli': false, grok: false })
    for (const e of [...registeredEngines(), { id: 'claude-code', hostTools: true }]) {
      const rec = newRec(bot.id, root, { engine: e.id as never, origin: 'user' })
      await ensureBrowserMcp(ctx, rec)
      assert.equal(!!hostOf(ctx, rec.id), !!e.hostTools, e.id)
      assert.deepEqual(Object.keys(sdkServers(ctx, rec.id).mcpServers ?? {}), e.hostTools ? ['boathouse'] : [], e.id)
      assert.equal(Object.keys(sdkEnv(ctx, rec.id)).length, e.hostTools ? 1 : 0, e.id)
      closeBrowserMcp(ctx, rec.id)
      assert.equal(hostOf(ctx, rec.id), undefined, e.id)

      const outside = newRec(bot.id, root, { engine: e.id as never, parent: { agentId: 'outside:t', name: 'o' }, taintSources: ['outside-agent'] })
      await ensureBrowserMcp(ctx, outside)
      assert.equal(hostOf(ctx, outside.id), undefined, `${e.id}, outside agent`)
    }
  } finally { cleanup() }
})
