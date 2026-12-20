import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { errMsg } from '../../util.js'
import { callHook, hookLimits, sendLike, servers, toolNames } from '../mcp/servers.js'
import type { RunEvent } from '../types.js'
import { intact, mcpId, pluginId, type Installed } from './store.js'

const sub = (v: unknown, vars: Record<string, string>): unknown =>
  typeof v === 'string' ? v.replace(/\$\{(\w+)\}/g, (m, k: string) => vars[k] ?? m)
  : Array.isArray(v) ? v.map((x) => sub(x, vars))
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x, vars)]))
  : v

/** Run a package's hooks for a run event on its own MCP servers. Same gates as a model call (a tool set to Ask or Block does not run); results are discarded; never throws. */
export async function runHooks(ctx: Ctx, row: Installed, e: RunEvent): Promise<void> {
  const vars = { hook_event_name: e.event, session_id: e.sessionId, turn_id: e.turnId, agent_id: e.agentId }
  await Promise.all((row.hooks?.[e.event] ?? []).flatMap((g) => g.hooks).map(async (h) => {
    let error: string | undefined
    try {
      const id = mcpId(row.id, h.server)
      const rec = servers(ctx).get(id)
      const name = rec && toolNames(id, rec.tools).get(h.tool)
      const t = rec?.tools.find((x) => x.name === h.tool)
      const skip = ctx.settings.get().halted ? 'halted'
        : !intact(ctx, row) ? 'package changed'
        : !rec || rec.source !== pluginId(row.id) ? 'server missing'
        : ctx.plugins.isOff(`mcp:${id}`) ? 'server off'
        : !rec.hash || rec.pending ? 'server not approved'
        : !t || !name ? 'tool not approved'
        : sendLike({ name: t.name, description: t.description, write: true }) ? 'send-like tool'
        : ctx.settings.get().toolPolicy[name] === 'block' ? 'tool blocked'
        : ctx.plugins.policy(`mcp:${id}`, name) !== 'allow' ? 'tool is set to Ask' // no card can be shown for a hook, so only a tool the owner set to Allow runs from one
        : ''
      if (skip) { log.warn('mcp', `[mcp] hook ${row.id} ${e.event} ${h.server}.${h.tool} skipped: ${skip}`); return }
      const r = await callHook(ctx, id, h.tool, sub(h.input ?? {}, vars) as Record<string, unknown>, (h.timeout ? h.timeout * 1000 : hookLimits.defaultMs))
      if (r.isError) error = r.text.slice(0, 200)
    } catch (err) { error = errMsg(err) }
    try {
      if (error) log.warn('mcp', `[mcp] hook ${row.id} ${e.event} ${h.server}.${h.tool} failed: ${error}`)
      ctx.audit.log('mcp_hook', e.agentId, { pkg: row.id, server: h.server, tool: h.tool, event: e.event, ok: !error, ...(error ? { error } : {}) })
    } catch { /* closing db */ }
  }))
}
