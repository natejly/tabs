import { execFileSync } from 'node:child_process'
import type { AcpAgentView, AcpAgentsRes, CodeEngineId } from '@boathouse/protocol'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import { HttpError } from '../../util.js'
import { registerEngine } from '../claude-code/engines.js'
import { killGroup } from '../opencode/cli.js'
import type { PluginManifest } from '../types.js'
import { findBinary, knownCommandWords, newId, PRESETS, readAgents, writeAgents, type ResolvedAgent } from './agents.js'
import { acpQuery } from './query.js'
import { browse } from './registry.js'

/** Any Agent Client Protocol agent as a coding engine ("Other agents", Settings > Models). The agent decides which actions it asks about (enforcesAsk false); the leak detector ends an Ask first session that skips a request. */
registerEngine({
  id: 'acp' as CodeEngineId,
  enforcesAsk: false,
  hint: 'Boathouse shows the owner a card for each tool call this agent asks permission for; the agent decides which calls it asks about. Combine related checks into ONE shell command instead of several.',
  admit(ctx) {
    if (ctx.plugins.isOff('acp-engine')) throw new HttpError(409, 'Other agents are off. Turn them on from the Plugins page, or change the coding engine.')
    const on = readAgents(ctx).filter((a) => a.enabled)
    if (!on.length) throw new HttpError(409, 'No other agent is set up. Add one in Settings > Models > Other agents, or change the coding engine.')
    if (!on.some((a) => findBinary(a.command))) throw new HttpError(409, `${on[0]!.label} is not installed on this Mac. Install it yourself, or change the coding engine. Boathouse never installs agents.`)
  },
  query: acpQuery,
  kill: killGroup,
  // Exact enough for pid reuse: the process line must name a command the owner configured (or a preset).
  isProcess: (pid) => { try { const c = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' }); return knownCommandWords().some((w) => c.includes(w)) } catch { return false } },
})

const view = (a: ResolvedAgent, fresh: boolean): AcpAgentView => {
  const bin = findBinary(a.command, fresh)
  return { id: a.id, ...(a.preset ? { preset: a.preset } : {}), name: a.label, ...(a.name ? { displayName: a.name } : {}), enabled: a.enabled, command: a.line ?? [a.command, ...a.args].join(' '), installed: !!bin, ...(bin ? { path: bin } : {}) }
}
const res = (list: ResolvedAgent[], fresh = false): AcpAgentsRes => ({ agents: list.map((a) => view(a, fresh)), presets: PRESETS.map((p) => ({ id: p.id, label: p.label, command: [p.command, ...p.args].join(' ') })) })

const acp: PluginManifest = {
  id: 'acp-engine',
  name: 'Other agents',
  icon: 'code',
  version: '1.0.0',
  description: 'Run coding sessions on other Agent Client Protocol agents (Gemini CLI and more), with Boathouse approvals',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: true,
  // The list lives here as JSON text; the Settings card edits it through /api/acp/agents, which validates it. No generic form renders it.
  settings: { fields: [{ key: 'agents', kind: 'text', label: 'Other agents', default: '[]', multiline: true }] },
  routes: (app, ctx) => {
    app.get('/api/acp/agents', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(res(readAgents(ctx), c.req.query('fresh') === '1'))
    })
    // Fetched only when the owner opens Browse (never in the background); cached in memory.
    app.get('/api/acp/registry', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      try { return c.json({ entries: await browse(c.req.query('fresh') === '1') }) } catch (e) { throw new HttpError(503, e instanceof Error ? e.message : 'The ACP Registry could not be reached.') }
    })
    // Owner only: the command is run as the owner, so it never comes from a Bot or from model output.
    app.put('/api/acp/agents', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = z.object({ agents: z.array(z.record(z.unknown())).max(12) }).safeParse(await c.req.json().catch(() => null))
      if (!b.success) throw new HttpError(400, 'Each agent needs a preset or a command, and at most 12 are allowed.')
      try { return c.json(res(writeAgents(ctx, b.data.agents.map((a) => ({ ...a, id: typeof a.id === 'string' && a.id ? a.id : newId() }))), true)) } catch (e) { throw new HttpError(400, e instanceof z.ZodError ? 'Each agent needs a preset or a local command, and a name of at most 60 characters.' : e instanceof Error ? e.message : 'Invalid agents') }
    })
  },
}
export default acp
