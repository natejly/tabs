import { SETTINGS_PATHS } from '@boathouse/protocol'
import { execFileSync } from 'node:child_process'
import type { AcpAgentView, AcpAgentsRes, CodeEngineId } from '@boathouse/protocol'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import { HttpError } from '../../util.js'
import { registerEngine } from '../claude-code/engines.js'
import { killGroup } from '../codex-cli/cli.js'
import type { PluginManifest } from '../types.js'
import { isProfile, subModels, profileView } from './profiles.js'
import { bindCtx, findBinary, isRecordedProcess, findBinaryAsync, newId, pickAgent, PRESETS, readAgents, writeAgents, type ResolvedAgent } from './agents.js'
import { acpQuery } from './query.js'
import { cachedModels } from './options.js'
import { browse } from './registry.js'

/** Any Agent Client Protocol agent as a coding engine ("Other agents", Settings > Coding). The agent decides which actions it asks about (enforcesAsk false); the leak detector ends an Ask first session that skips a request. */
registerEngine({
  id: 'acp' as CodeEngineId,
  enforcesAsk: false,
  hostTools: true,
  hint: 'Tabs shows the owner a card for each tool call this agent asks permission for; the agent decides which calls it asks about. Combine related checks into ONE shell command instead of several.',
  admit(ctx) {
    if (ctx.plugins.isOff('acp-engine')) throw new HttpError(409, 'Other agents are off. Turn them on from the Plugins page, or change the coding engine.')
    const on = readAgents(ctx).filter((a) => a.enabled)
    if (!on.length) throw new HttpError(409, `No other agent is set up. Add one in ${SETTINGS_PATHS.engineSetup}, or change the coding engine.`)
    if (!on.some((a) => findBinary(a.command))) throw new HttpError(409, `${on[0]!.label} is not installed on this Mac. Install it yourself, or change the coding engine. Tabs never installs agents.`)
  },
  describe: (ctx, model) => { const a = pickAgent(readAgents(ctx), model); return 'error' in a ? undefined : { name: a.label, runs: a.line ?? [a.command, ...a.args].join(' ') } },
  attendedOnly: true, // an agent's own sign-in may be a subscription: owner-started turns only, including later messages to a running or resumed session
  // The model word of an other-agent session is the agent's id, then `/` and a sub-choice for a vendor profile (a Kiro agent, an fx backend and model), listed under the sub-choice's heading.
  status: async (ctx) => {
    const on = readAgents(ctx).filter((a) => a.enabled && findBinary(a.command))
    const models = (await Promise.all(on.map(async (a) => { const subs = await subModels(a.profile, findBinary(a.command)!); return subs.length ? subs.map((s) => ({ id: `${a.id}/${s.id}`, label: s.label, group: s.group })) : [{ id: a.id, label: a.label }, ...(a.profile ? [] : cachedModels(ctx, a.id).map((m) => ({ id: `${a.id}/${m.id}`, label: m.label, group: a.label })))] }))).flat()
    return { ready: !ctx.plugins.isOff('acp-engine') && on.length > 0, ...(on.length ? {} : { hint: 'Set up an agent in Settings → Models → Other agents.' }), models }
  },
  query: acpQuery,
  kill: killGroup,
  // Pid-reuse guard: the process line must start with the exact executable recorded when this pid was spawned (agents and custom commands alike). No record = leave it alone.
  isProcess: (pid) => { try { return isRecordedProcess(pid, execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' })) } catch { return false } },
})


const view = async (a: ResolvedAgent, fresh: boolean): Promise<AcpAgentView> => {
  const bin = await findBinaryAsync(a.command, fresh)
  return { id: a.id, ...(a.preset ? { preset: a.preset } : {}), name: a.label, ...(a.name ? { displayName: a.name } : {}), ...(a.profile ? { unverified: true, profile: profileView(a.profile) } : {}), ...(a.signIn ? { signIn: a.signIn } : {}), ...(a.project ? { project: a.project } : {}), ...(a.location ? { location: a.location } : {}), ...(a.launchArgs ? { launchArgs: a.launchArgs } : {}), enabled: a.enabled, command: a.line ?? [a.command, ...a.args].join(' '), installed: !!bin, ...(bin ? { path: bin } : {}) }
}
const res = async (list: ResolvedAgent[], fresh = false): Promise<AcpAgentsRes> => ({ agents: await Promise.all(list.map((a) => view(a, fresh))), presets: PRESETS.map((p) => ({ id: p.id, label: p.label, command: [p.command, ...p.args].join(' '), ...(isProfile(p.id) ? { unverified: true, profile: profileView(p.id) } : {}) })) })

const acp: PluginManifest = {
  id: 'acp-engine',
  name: 'Other agents',
  icon: 'code',
  version: '1.0.0',
  description: 'Run coding sessions on other ACP agents, such as Gemini CLI, with Tabs approvals',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: true,
  everyBot: true,
  // The list is in this plugin's own collection, written only by the owner-only /api/acp/agents route (not settings.plugins, which a paired device can PUT).
  collections: ['acp_agents', 'acp_pids'],
  start: (ctx) => { bindCtx(ctx); return () => undefined },
  halt: () => 0, // agent processes belong to the coding sessions, which Stop all already ends
  routes: (app, ctx) => {
    app.get('/api/acp/agents', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(await res(readAgents(ctx), c.req.query('fresh') === '1'))
    })
    // Fetched only when the owner opens Browse (never in the background); cached in memory.
    app.get('/api/acp/registry', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      try { return c.json(await browse(c.req.query('fresh') === '1')) } catch (e) { throw new HttpError(503, e instanceof Error ? e.message : 'The ACP Registry could not be reached.') }
    })
    // Owner only: the command is run as the owner, so it never comes from a Bot or from model output.
    app.put('/api/acp/agents', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = z.object({ agents: z.array(z.record(z.unknown())).max(12) }).safeParse(await c.req.json().catch(() => null))
      if (!b.success) throw new HttpError(400, 'Each agent needs a preset or a command, and at most 12 are allowed.')
      try { return c.json(await res(writeAgents(ctx, b.data.agents.map((a) => ({ ...a, id: typeof a.id === 'string' && a.id ? a.id : newId() }))), true)) } catch (e) { throw new HttpError(400, e instanceof z.ZodError ? 'Each agent needs a preset or a local command, and a name of at most 60 characters.' : e instanceof Error ? e.message : 'Invalid agents') }
    })
  },
}
export default acp
