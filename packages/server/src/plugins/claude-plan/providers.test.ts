import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { PROVIDER_IDS } from '@boathouse/protocol'
import { ConfigError } from '../../claude.js'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { allProviders, providerInfo } from '../../providers/keys.js'
import { createRouter } from '../../providers/router.js'
import { payerOf } from '../../usage.js'
import { cliClient } from '../../providers/cliclient.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { resetCliCache } from '../claude-code/cli.js'
import claudePlan from './index.js'
import { FAKE, handlers, req, rig } from './rig.js'
import { claudeStatus, planConfig, resetStatus, setPlanConfig } from './status.js'

const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined),
}
const throwing: PluginManifest = { id: 'throws', name: 't', icon: 'x', version: '1', description: '', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, health: () => { throw new Error('boom') } }
const models = (async () => new Response(JSON.stringify({ data: [{ id: 'claude-sonnet-5-5' }] }), { status: 200 })) as unknown as typeof fetch

test('Stop all reaches the plugin: halt is 0 without a client, and counts and kills the live child when one exists', async () => {
  assert.equal(claudePlan.halt!({} as never), 0)
  assert.equal(typeof claudePlan.start, 'function')
  assert.equal(claudePlan.hidden, true)
  assert.equal(claudePlan.defaultEnabled, false)
  assert.deepEqual(claudePlan.tools, [])

  // The plugin builds its own client with defaultBin, which asks $SHELL for `command -v claude`: point that at the fake, never the real CLI.
  resetStatus()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const r = rig({ turns: [[{ blocks: [], hang: true }]] })
  const sh = path.join(r.dir, 'sh')
  fs.writeFileSync(sh, `#!/bin/sh\necho '${FAKE}'\n`, { mode: 0o755 })
  const prev = process.env.SHELL
  process.env.SHELL = sh
  resetCliCache()
  const stop = claudePlan.start!(ctx)
  try {
    setPlanConfig(ctx, { enabled: true })
    const turn = cliClient()!.stream(req(), handlers().h).then(() => undefined, (e: Error) => e)
    await waitFor(() => r.of('stdin').length === 1)
    const [pid] = r.of('start').map((e) => e.pid)
    assert.equal(claudePlan.halt!(ctx), 1)
    assert.equal(((await turn) as Error).name, 'AbortError')
    await waitFor(() => { try { process.kill(pid, 0); return false } catch { return true } }, 5000)
    assert.equal(claudePlan.halt!(ctx), 0)
  } finally {
    stop()
    if (prev === undefined) delete process.env.SHELL; else process.env.SHELL = prev
    resetCliCache()
    r.cleanup(); cleanup(); resetStatus()
  }
})
