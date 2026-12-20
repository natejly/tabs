import { execFileSync } from 'node:child_process'
import { denyNonOwner } from '../../auth.js'
import { setProviderClient } from '../../providers/cliclient.js'
import { setChatStatus } from '../../providers/keys.js'
import { HttpError } from '../../util.js'
import { registerEngine } from '../claude-code/engines.js'
import { createChatClient } from '../cli-chat/client.js'
import { cursorChat } from '../cli-chat/clis.js'
import type { PluginManifest } from '../types.js'
import { cursorFingerprint, killGroup, NOT_INSTALLED, notInstalledOn, resolveCursor } from './cli.js'
import { cursorQuery } from './query.js'
import { cursorStatus } from './status.js'

/**
 * Cursor as a coding engine for the Claude Code app's sessions (runner, cards and the Computer tab are shared). Design: docs/cursor-cli-engine.md.
 * The plugin id and the engine id are both `cursor-cli`: `cursor` and `cursor-engine` belong to the cut SDK-based engine, whose ids are still stripped from stored Bot plugin lists at boot
 * (agents migrate) and whose stored sessions stay "removed"; re-using either would bring that cleanup down on this plugin.
 */
registerEngine({
  id: 'cursor-cli',
  enforcesAsk: false, // print mode has no approval hook: the agent decides, and the app shows its one owner card at start
  attendedOnly: true, // runs on the owner's own `cursor-agent login`; an API key is never passed
  hint: "Tabs cannot ask the owner before Cursor edits a file or runs a command; it can only check afterwards and stop the run. Say in one line what you are about to do before you do it. A shell command is rejected unless the owner's Cursor settings allow it: if a call is rejected, say so plainly.",
  runsRemote: true, // on another paired computer: its own `cursor-agent` and sign-in, started over the bridge (claude-code/remoteengine.ts)
  remoteBin: 'cursor-agent',
  remoteMissing: notInstalledOn,
  admit(ctx, o) {
    if (ctx.plugins.isOff('cursor-cli')) throw new HttpError(409, 'Cursor is off. Turn it on from Settings > Connections > Apps, or change the coding engine.')
    if (!o?.remote && !resolveCursor()) throw new HttpError(409, NOT_INSTALLED) // a session on another computer needs the CLI there, not here
  },
  fingerprint: cursorFingerprint,
  shipsItself: false, // Tabs commits, pushes and opens the PR (shipself.ts)
  status: async (ctx) => { const s = await cursorStatus(ctx); return { ready: s.state === 'ready' && s.enabled, ...(s.hint ? { hint: s.hint } : {}), models: s.models.map((m) => ({ id: m.id, label: m.label, ...(m.isDefault ? { isDefault: true } : {}) })) } },
  query: cursorQuery,
  kill: killGroup, // a run that ignores SIGTERM must not outlive the restart that orphaned it
  isProcess: (pid) => { try { const c = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' }); return /(cursor-agent|(^|[\s/])agent(\s|$))/.test(c) && /(\s-p(\s|$)|--print)/.test(c) && /stream-json/.test(c) } catch { return false } },
})

/** The same plugin also answers chat: `cursor:<id>` models run this CLI through the chat client (cli-chat), registered here so the router can reach it. */
let chat: ReturnType<typeof createChatClient> | undefined

const cursor: PluginManifest = {
  id: 'cursor-cli',
  name: 'Cursor',
  icon: 'code',
  version: '1.0.0',
  app: true,
  description: 'Run coding sessions on the Cursor CLI (cursor-agent), on your own Cursor sign-in',
  tools: [],
  hot: [],
  outbound: [],
  capabilities: ['host_shell'], // ctx.bridge only: a session on a paired computer starts its CLI through the daemon (claude-code/remoteengine.ts); no host_* tool surface, so the gate is unchanged
  defaultEnabled: true,
  halt: () => chat?.stopAll() ?? 0,
  start: () => {
    const c = createChatClient(cursorChat)
    chat = c
    setProviderClient('cursor', c)
    setChatStatus('cursor', cursorStatus)
    return () => { c.stopAll(); if (chat === c) chat = undefined; setProviderClient('cursor', undefined); setChatStatus('cursor', undefined) }
  },
  // Status stays ready: a needs-setup plugin would put a "connect Cursor" note in every Bot's prompt. The app page shows the real state.
  routes: (app, ctx) => {
    app.get('/api/cursor/status', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(await cursorStatus(ctx, c.req.query('fresh') === '1'))
    })
  },
}
export default cursor
