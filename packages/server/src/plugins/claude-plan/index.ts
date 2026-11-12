import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import { setCliClient } from '../../providers/cliclient.js'
import { setCliProvider } from '../../providers/keys.js'
import type { PluginManifest } from '../types.js'
import { createCliClient } from './client.js'
import { cachedStatus, claudeStatus, defaultBin, noteAuth, planConfig, setPlanConfig } from './status.js'

/** The model backend that drives the owner's own `claude` CLI on their plan. No tools, no UI of its own: Settings → Models reads the routes. */
let client: ReturnType<typeof createCliClient> | undefined
const stop = (): number => client?.stopAll() ?? 0

const claudePlan: PluginManifest = {
  id: 'claude-plan',
  name: 'Claude plan',
  icon: 'key',
  version: '1.0.0',
  description: 'Use your own Claude CLI sign-in as a model backend, including background work',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  halt: () => stop(),
  start: (ctx) => {
    client = createCliClient({ enabled: () => planConfig(ctx).enabled, prewarmOn: () => planConfig(ctx).prewarm, bin: defaultBin, onAuth: noteAuth })
    setCliClient(client)
    setCliProvider(async (c) => ({ enabled: planConfig(c).enabled, state: (await claudeStatus(c)).state }))
    return () => { stop(); setCliClient(undefined) }
  },
  // From the cache only: /health must never wait on a process. Nothing is reported while the backend is off.
  health: (ctx) => {
    if (!planConfig(ctx).enabled) return undefined
    const s = cachedStatus(ctx)
    return { enabled: true, state: s?.state ?? 'checking', ...(s?.plan ? { plan: s.plan } : {}) }
  },
  routes: (app, ctx) => {
    app.get('/api/claude-plan/status', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(await claudeStatus(ctx))
    })
    app.put('/api/claude-plan/config', async (c) => {
      const no = denyNonOwner(c); if (no) return no // turning on a billing route is the owner's call
      const b = z.object({ enabled: z.boolean().optional(), prewarm: z.boolean().optional() }).parse(await c.req.json())
      const next = setPlanConfig(ctx, b)
      if (!next.enabled) stop()
      return c.json(await claudeStatus(ctx))
    })
  },
}
export default claudePlan
