import { execFileSync } from 'node:child_process'
import { denyNonOwner } from '../../auth.js'
import { setProviderClient } from '../../providers/cliclient.js'
import { setChatStatus } from '../../providers/keys.js'
import { HttpError } from '../../util.js'
import { registerEngine } from '../claude-code/engines.js'
import { createChatClient } from '../cli-chat/client.js'
import { grokChat } from '../cli-chat/clis.js'
import type { PluginManifest } from '../types.js'
import { grokFingerprint, killGroup, NOT_INSTALLED, notInstalledOn, resolveGrok } from './cli.js'
import { grokQuery } from './query.js'
import { grokStatus } from './status.js'

/**
 * Grok as a coding engine for the Claude Code app's sessions (runner, cards and the Computer tab are shared). Design: docs/grok-cli-engine.md.
 * The plugin id is `grok-cli` and the engine id is `grok`. The plugin id must stay clear of the ids the agents migration strips from Bot plugin lists (`cursor`, `codex`, ...): `grok` alone would invite the same mix-up.
 */
registerEngine({
  id: 'grok',
  enforcesAsk: false, // headless grok has no approval hook: the agent decides, and the app shows its one owner card at start
  attendedOnly: true, // runs on the owner's own `grok login`; an API key is never passed
  hint: "Tabs cannot ask the owner before Grok edits a file or runs a command; it can only check afterwards and stop the run. Edits inside the session folder run; a shell command that is not read-only, or an edit elsewhere, is refused by the CLI. Say in one line what you are about to do before you do it. If a call is refused, say so plainly.",
  runsRemote: true, // on another paired computer: its own `grok` and sign-in, started over the bridge (claude-code/remoteengine.ts)
  remoteBin: 'grok',
  remoteMissing: notInstalledOn,
  admit(ctx, o) {
    if (ctx.plugins.isOff('grok-cli')) throw new HttpError(409, 'Grok is off. Turn it on from Settings > Connections > Apps, or change the coding engine.')
    if (!o?.remote && !resolveGrok()) throw new HttpError(409, NOT_INSTALLED) // a session on another computer needs the CLI there, not here
  },
  fingerprint: grokFingerprint,
  shipsItself: false, // Tabs commits, pushes and opens the PR (shipself.ts)
  status: async (ctx) => { const s = await grokStatus(ctx); return { ready: s.state === 'ready' && s.enabled, ...(s.hint ? { hint: s.hint } : {}), models: s.models.map((m) => ({ id: m.id, label: m.label, ...(m.isDefault ? { isDefault: true } : {}) })) } },
  query: grokQuery,
  kill: killGroup, // a run that ignores SIGTERM must not outlive the restart that orphaned it
  isProcess: (pid) => { try { const c = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' }); return /(^|[\s/])grok(\s|$)/.test(c) && /(\s-p(\s|$)|--single)/.test(c) && /streaming-messages-json/.test(c) } catch { return false } },
})

/** The same plugin also answers chat: `grok:<id>` models run this CLI through the chat client (cli-chat), registered here so the router can reach it. */
let chat: ReturnType<typeof createChatClient> | undefined

const grok: PluginManifest = {
  id: 'grok-cli',
  name: 'Grok',
  icon: 'code',
  version: '1.0.0',
  app: true,
  description: 'Run coding sessions on the Grok CLI (grok), on your own Grok sign-in',
  tools: [],
  hot: [],
  outbound: [],
  capabilities: ['host_shell'], // ctx.bridge only: a session on a paired computer starts its CLI through the daemon (claude-code/remoteengine.ts); no host_* tool surface, so the gate is unchanged
  defaultEnabled: true,
  halt: () => chat?.stopAll() ?? 0,
  start: () => {
    const c = createChatClient(grokChat)
    chat = c
    setProviderClient('grok', c)
    setChatStatus('grok', grokStatus)
    return () => { c.stopAll(); if (chat === c) chat = undefined; setProviderClient('grok', undefined); setChatStatus('grok', undefined) }
  },
  // Status stays ready: a needs-setup plugin would put a "connect Grok" note in every Bot's prompt. The app page shows the real state.
  routes: (app, ctx) => {
    app.get('/api/grok/status', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(await grokStatus(ctx, c.req.query('fresh') === '1'))
    })
  },
}
export default grok
