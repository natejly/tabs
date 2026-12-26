import { parseSecretRef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { gatewayOn } from './gateway.js'
import { sessionServers, shareOn, store, warmCodeMcpRefs, type CodeMcp, type Val, type Wire } from './model.js'

/** ACP's `mcpServers` entry. */
export type AcpMcp = { name: string; command: string; args: string[]; env: { name: string; value: string }[] } | { type: 'http'; name: string; url: string; headers: { name: string; value: string }[] }

// A value the owner did not mark secret can still be one: judged by its name too.
const SECRET_NAME = /key|token|secret|passw|auth|cookie|cred|bearer|session|_pat$|^pat$/i
const open_ = (name: string, v: Val): boolean => !v.secret && !SECRET_NAME.test(name) && !v.value.includes('${') && !parseSecretRef(v.value)

/** True when the config holds nothing an agent could print that it should not have. */
export function secretFree(r: CodeMcp): boolean {
  if (r.oauth || r.clientSecret || Object.keys(r.secrets ?? {}).length) return false
  if (r.type === 'stdio') return ![r.command ?? '', ...(r.args ?? [])].some((t) => t.includes('${')) && Object.entries(r.env ?? {}).every(([n, v]) => open_(n, v))
  let url: URL
  try { url = new URL(r.url ?? '') } catch { return false }
  return !url.username && !url.password && !url.search && !r.url!.includes('${') && Object.keys(r.headers ?? {}).length === 0
}

/**
 * The owner's shared servers for an engine that is handed its config and may show it to the model (ACP agents): only the ones with no saved key or variable,
 * and URL servers through the gateway, which keeps the keys here. Approval, the sharing switch, projects and trust are judged as for Claude Code.
 */
export async function acpServers(ctx: Ctx, s: { id: string; repoId?: string; trusted: boolean }, o: { http: boolean }, say: (t: string) => void): Promise<Record<string, AcpMcp>> {
  if (!shareOn(ctx)) return {}
  await warmCodeMcpRefs(ctx)
  const { servers, notes } = sessionServers(ctx, s)
  for (const n of notes) say(n)
  const out: Record<string, AcpMcp> = {}
  const rows = new Map(store(ctx).list().map((r) => [r.name, r]))
  const pairs = (m: Record<string, string>) => Object.entries(m).map(([name, value]) => ({ name, value }))
  for (const [name, w] of Object.entries(servers) as [string, Wire][]) {
    const r = rows.get(name)!
    const viaGateway = r.type === 'http' && gatewayOn(ctx)
    if (w.type === 'http' && !o.http) say(`${name} was left out: this agent does not take URL servers.`)
    else if (!viaGateway && !secretFree(r)) say(r.type === 'http' ? `${name} was left out: it needs a saved key, which this agent could read. The MCP gateway (Settings > Labs) keeps the key in Tabs.` : `${name} was left out: it needs a saved key or variable, which this agent could read.`)
    else out[name] = w.type === 'http' ? { type: 'http', name, url: w.url, headers: pairs(w.headers) } : { name, command: w.command, args: w.args, env: pairs(w.env) }
  }
  return out
}
