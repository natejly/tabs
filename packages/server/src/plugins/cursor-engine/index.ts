import { execFileSync } from 'node:child_process'
import { denyNonOwner } from '../../auth.js'
import { HttpError } from '../../util.js'
import { registerEngine } from '../claude-code/engines.js'
import type { PluginManifest } from '../types.js'
import { killGroup, NOT_INSTALLED, resolveSdk, WORKER_CMD } from './cli.js'
import { cancelLogin, loginState, logout, startLogin } from './login.js'
import { cursorQuery, HINT } from './query.js'
import { cursorStatus } from './status.js'

/**
 * Cursor as a coding engine for the Claude Code app's sessions (runner, cards and the Computer tab are shared), through Cursor's own `@cursor/sdk` (local agent), not ACP.
 * Design and the approval verdict: docs/cursor-engine.md. The plugin id is `cursor-engine`, not `cursor`: `cursor` was a removed plugin whose id is still stripped from stored Bot plugin
 * lists at boot (agents migrate). The engine id (Bot.codingEngine, session.engine) is `cursor`.
 */
registerEngine({
  id: 'cursor',
  // Shell and edits are gated through a preToolUse hook (hooks.ts), but the SDK's types and code cannot prove every mutating path goes through one, so this stays false: every session starts with a card, tainted sessions are refused, and a canary and tripwire kill a run that gets past the hook. See docs/cursor-engine.md.
  attendedOnly: true, // the owner's own Cursor sign-in: only the owner's turns send it work (boot checks the starter, claude-code/attended.ts checks every later message)
  enforcesAsk: false,
  hint: HINT,
  admit(ctx) {
    if (ctx.plugins.isOff('cursor-engine')) throw new HttpError(409, 'The Cursor SDK engine is off. Turn it on in Settings > Models > Coding agents, or change the coding engine.')
    if (!resolveSdk()) throw new HttpError(409, NOT_INSTALLED)
  },
  status: async (ctx) => { const s = await cursorStatus(ctx); return { ready: s.state === 'ready' && s.enabled, ...(s.hint ? { hint: s.hint } : {}), models: s.models.map((m) => ({ id: m.id, label: m.label })) } },
  query: cursorQuery,
  kill: killGroup, // a worker that ignores SIGTERM must not outlive the restart that orphaned it
  isProcess: (pid) => { try { return WORKER_CMD.test(execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' }).trim()) } catch { return false } },
})


const cursor: PluginManifest = {
  id: 'cursor-engine',
  name: 'Cursor SDK',
  icon: 'code',
  version: '1.0.0',
  description: 'Run coding sessions on Cursor through its SDK (Grok Build): pictures, mid-turn steering, rewind, read-only helpers. Unverified against a live Cursor sign-in',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false, // an account-gated engine: off until the owner turns it on in Settings, built and tested against a scripted SDK only
  // Status stays ready: a needs-setup plugin would put a "connect Cursor" note in every Bot's prompt. The settings card shows the real state.
  routes: (app, ctx) => {
    app.get('/api/cursor-sdk/status', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(await cursorStatus(ctx, c.req.query('fresh') === '1'))
    })
    // Owner only: these change which Cursor account is spent.
    app.get('/api/cursor-sdk/login', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(loginState()) })
    app.post('/api/cursor-sdk/login', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(startLogin()) })
    app.post('/api/cursor-sdk/login/cancel', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(cancelLogin()) })
    app.post('/api/cursor-sdk/logout', async (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(await logout().catch((e) => { throw new HttpError(503, e instanceof Error ? e.message : 'Cursor could not sign out') })) })
  },
}
export default cursor
