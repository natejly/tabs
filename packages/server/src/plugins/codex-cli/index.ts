import { execFileSync } from 'node:child_process'
import { denyNonOwner } from '../../auth.js'
import { HttpError } from '../../util.js'
import { registerEngine } from '../claude-code/engines.js'
import type { PluginManifest } from '../types.js'
import { codexFingerprint, killGroup, NOT_INSTALLED, notInstalledOn, resolveCodex } from './cli.js'
import { codexQuery } from './query.js'
import { cancelLogin, loginState, startLogin } from './login.js'
import { authOfHome, codexStatus } from './status.js'
import { profileEnv } from '../claude-code/profiles.js'

/**
 * Codex as a coding engine for the Claude Code app's sessions (runner, cards, approvals and the Computer tab are shared). Design: docs/codex-engine.md.
 * The plugin id is `codex-cli`, not `codex`: `codex` was a removed plugin whose id is still stripped from stored Bot plugin lists at boot (agents migrate),
 * and re-using it would make that cleanup delete this plugin from Bots. The engine id (Bot.codingEngine, session.engine) is `codex`.
 */
registerEngine({
  id: 'codex',
  enforcesAsk: true,
  hostTools: true,
  fast: true, // `serviceTier: fast` on turn/start (switch.ts)
  attendedOnly: async (ctx, rec) => { const home = rec?.profile ? profileEnv(ctx, rec)?.CODEX_HOME : undefined; return (home ? await authOfHome(home) : (await codexStatus(ctx)).auth) !== 'apiKey' }, // the session's own account decides, not the default one // a ChatGPT sign-in (or one we cannot read) is the owner's subscription: owner-sent turns only, checked on every message (claude-code/attended.ts)
  hint: 'Tabs asks the owner before each shell command and each file edit, so every shell call is a separate approval card. Combine related checks into ONE shell command instead of several.',
  runsRemote: true, // on another paired computer: its own `codex` and sign-in, started over the bridge (claude-code/remoteengine.ts)
  remoteBin: 'codex',
  remoteMissing: notInstalledOn,
  admit(ctx, o) {
    if (ctx.plugins.isOff('codex-cli')) throw new HttpError(409, 'Codex is off. Turn it on from Settings > Connections > Apps, or change the coding engine.')
    if (!o?.remote && !resolveCodex()) throw new HttpError(409, NOT_INSTALLED) // a session on another computer needs the CLI there, not here
  },
  fingerprint: codexFingerprint,
  shipsItself: false, // sandbox profile: .git read-only, network off
  status: async (ctx) => { const s = await codexStatus(ctx); return { ready: s.state === 'ready' && s.enabled, ...(s.hint ? { hint: s.hint } : {}), models: s.models.map((m) => ({ id: m.id, label: m.label })) } },
  query: codexQuery,
  kill: killGroup, // an app-server that ignores SIGTERM must not outlive the restart that orphaned it
  isProcess: (pid) => { try { return /codex.*app-server/.test(execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' })) } catch { return false } },
})


const codex: PluginManifest = {
  id: 'codex-cli',
  name: 'Codex',
  icon: 'code',
  version: '1.0.0',
  app: true,
  description: 'Run coding sessions on the OpenAI Codex CLI, with Tabs approvals',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: true,
  everyBot: true,
  // Status stays ready: a needs-setup plugin would put a "connect Codex" note in every Bot's prompt. The app page shows the real state.
  routes: (app, ctx) => {
    app.get('/api/codex/status', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(await codexStatus(ctx, c.req.query('fresh') === '1'))
    })
    // Sign in without a Terminal (device code). Owner only: it changes which account Codex spends.
    app.get('/api/codex/login', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(loginState()) })
    app.post('/api/codex/login', async (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(await startLogin()) })
    app.post('/api/codex/login/cancel', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(cancelLogin()) })
  },
}
export default codex
