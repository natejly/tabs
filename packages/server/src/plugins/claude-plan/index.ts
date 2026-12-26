import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import { setCliClient, setCliSearch } from '../../providers/cliclient.js'
import { setCliProvider } from '../../providers/keys.js'
import { setClaudeCliState } from '../claude-code/clistate.js'
import type { PluginManifest } from '../types.js'
import { createCliClient } from './client.js'
import { planModels } from './models.js'
import { startSignin, submitCode, cancelSignin, signinState, openSigninPage } from './signin.js'
import { cachedStatus, claudeStatus, defaultBin, noteAuth, noteLimit, planConfig, setPlanConfig } from './status.js'

/** The model backend that drives the owner's own `claude` CLI on their plan. No tools, no UI of its own: Settings → Models reads the routes. */
let client: ReturnType<typeof createCliClient> | undefined
const stop = (): number => client?.stopAll() ?? 0

// Claude Code on its own login counts as ready for the owner's New tab when this sign-in check says so.
setClaudeCliState(async (c) => (await claudeStatus(c)).state === 'signed_in')

const claudePlan: PluginManifest = {
  id: 'claude-plan',
  name: 'Claude plan',
  icon: 'key',
  version: '1.0.0',
  description: 'Use your own Claude CLI sign-in as a model backend for chats, routines and background work',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  halt: () => { cancelSignin(); return stop() },
  start: (ctx) => {
    client = createCliClient({ enabled: () => planConfig(ctx).enabled, prewarmOn: () => planConfig(ctx).prewarm, bin: defaultBin, onAuth: noteAuth, onLimit: noteLimit })
    setCliClient(client)
    const search = client.search
    setCliSearch({ ready: () => planConfig(ctx).enabled && cachedStatus(ctx)?.state === 'signed_in', search })
    setCliProvider(async (c) => {
      const { enabled } = planConfig(c)
      const { state } = await claudeStatus(c)
      return { enabled, state, ...(enabled && state === 'signed_in' ? { models: await planModels(c, defaultBin()) } : {}) }
    })
    return () => { stop(); cancelSignin(); setCliClient(undefined); setCliSearch(undefined) }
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
    // In-app `claude auth login`. Owner only: it signs a Claude account in on this machine.
    app.post('/api/claude-plan/signin', (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(startSignin(ctx))
    })
    app.get('/api/claude-plan/signin', (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(signinState())
    })
    app.post('/api/claude-plan/signin/open', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      try { await openSigninPage(); return c.json(signinState()) } catch (e) { return c.json({ error: (e as Error).message }, 400) }
    })
    app.post('/api/claude-plan/signin/code', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = z.object({ code: z.string().min(1).max(2000) }).parse(await c.req.json())
      const ok = submitCode(b.code)
      return c.json(ok ? signinState() : { ...signinState(), error: 'Not waiting for a code.' })
    })
    app.delete('/api/claude-plan/signin', (c) => {
      const no = denyNonOwner(c); if (no) return no
      cancelSignin()
      return c.json(signinState())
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
