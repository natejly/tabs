import { engineLabel } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { errMsg, uid } from '../../util.js'
import { errResult, type McpResult, type McpTool } from '../claude-plan/mcphost.js'
import { targetFor } from '../claude-code/perms.js'
import { liveRec } from '../claude-code/runner.js'
import { byName, isTouchid, load } from '../vault/store.js'
import { revokeAll } from '../mcp/oauth.js'
import { NAME_RE, parse, signature, store, view, type CodeMcp, type Val } from './model.js'

/**
 * `mcp_servers_read` and `mcp_server_update` (Labs, off by default; T3's t3_mcp_servers_read / t3_mcp_server_update): the coding agent lists the MCP servers Tabs hands to
 * coding sessions and PROPOSES an add, replace or remove. Nothing changes until the owner answers a card that names the whole change; the card is never waived by Skip or Auto
 * (strict + secret). A secret comes only from a vault secret the owner saved through a `request_secret` card (`secretRef`), a shell variable reference (`env`) or `stored` (keep the
 * old one); a literal value is accepted only for a name that does not look like a credential. Served by the session's own loopback host (browsermcp.ts): the session is fixed by the host.
 */
export const AGENT_MCP_READ = 'mcp_servers_read'
export const AGENT_MCP_WRITE = 'mcp_server_update'
export const AGENT_MCP_TOOLS = [AGENT_MCP_READ, AGENT_MCP_WRITE] as const
export const agentAddOn = (ctx: Ctx): boolean => ctx.settings.pluginSetting('code-mcp', 'agentAdd') === true

const valueSchema = {
  type: 'object', additionalProperties: false,
  description: 'One header or variable value: { value } (not for credentials), { env: "VAR" } (a shell variable the owner has set), { secretRef: "vault-name", prefix?: "Bearer " } (a secret the owner saved through request_secret) or { stored: true } (keep the stored value on replace).',
  properties: { value: { type: 'string', maxLength: 2000 }, env: { type: 'string', maxLength: 100 }, secretRef: { type: 'string', maxLength: 40 }, prefix: { type: 'string', maxLength: 40 }, stored: { type: 'boolean' } },
}
export const agentMcpTools = (): McpTool[] => [
  { name: AGENT_MCP_READ, description: 'List the MCP servers Tabs shares with coding sessions: name, kind (url or command), address or command line, whether the owner approved it, whether it is on, and which projects. Never shows a secret value.', inputSchema: { type: 'object', additionalProperties: false, properties: {} } },
  {
    name: AGENT_MCP_WRITE,
    description: 'Propose adding, replacing or removing an MCP server for coding sessions. The owner sees the whole change on a card and nothing happens until they approve it; if it is declined do not retry. A new or changed server is available to sessions started afterwards. ' +
      'Never put a key in a plain value: ask for it with request_secret first and pass its name as secretRef. A command server runs on the owner\'s Mac with their permissions, so propose one only when the task needs it.',
    inputSchema: {
      type: 'object', required: ['action', 'name'], additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['add', 'replace', 'remove'] },
        name: { type: 'string', description: 'Lowercase letters, digits, - or _ (at most 48, starting with a letter)' },
        type: { type: 'string', enum: ['http', 'stdio'], description: 'add and replace: a URL server or a command' },
        url: { type: 'string', description: 'http: the server address (https, or http for localhost)' },
        headers: { type: 'object', additionalProperties: valueSchema, description: 'http: header name to value' },
        command: { type: 'string', description: 'stdio: the program' },
        args: { type: 'array', items: { type: 'string' }, maxItems: 100 },
        env: { type: 'object', additionalProperties: valueSchema, description: 'stdio: variable name to value' },
        scope: { type: 'string', enum: ['project', 'environment'], description: "project (default): this session's project only; environment: every project" },
        note: { type: 'string', maxLength: 300, description: 'Why, shown to the owner on the card' },
      },
    },
  },
]

const text = (t: string): McpResult => ({ content: [{ type: 'text', text: t }] })
const CREDENTIAL = /auth|token|key|secret|passw|cookie|credential|bearer|signature/i

export function callAgentRead(ctx: Ctx): McpResult {
  if (!agentAddOn(ctx)) return errResult('Agent-added MCP servers are off (Settings > Labs).')
  const rows = store(ctx).list().map((r) => ({ ...view(r), url: r.url, command: r.command, args: r.args }))
  if (!rows.length) return text('No MCP servers are shared with coding sessions yet.')
  return text(rows.map((r) => `${r.name} | ${r.type === 'http' ? `url ${r.url}` : `command ${[r.command, ...(r.args ?? [])].join(' ')}`} | ${r.approved ? 'approved' : 'not approved'}, ${r.enabled ? 'on' : 'off'} | ${r.projects.length ? `${r.projects.length} project(s)` : 'every project'}${r.signIn ? ` | sign-in: ${r.signIn.state}` : ''}`).join('\n'))
}

/** One value of the request to the form `parse` takes (sealed there when secret), plus a line for the card. null keeps the stored one. */
export async function resolveValue(ctx: Ctx, agentId: string, key: string, v: unknown, old: Val | undefined, notes: string[]): Promise<Val | null> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${key}: give { value }, { env }, { secretRef } or { stored: true }`)
  const o = v as { value?: unknown; env?: unknown; secretRef?: unknown; prefix?: unknown; stored?: unknown }
  if (o.stored === true) {
    if (!old) throw new Error(`${key}: there is no stored value to keep`)
    notes.push(`${key}: keeps the stored value`)
    return null
  }
  if (typeof o.env === 'string') {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(o.env)) throw new Error(`${key}: "${o.env}" is not a variable name`)
    notes.push(`${key}: the variable $${o.env}`)
    return { value: `\${${o.env}}` }
  }
  if (typeof o.secretRef === 'string') {
    const s = byName(ctx, o.secretRef)
    if (!s) throw new Error(`${key}: no saved secret "${o.secretRef}". Ask the owner for it with request_secret first.`)
    if (isTouchid(s) || s.kind === 'card') throw new Error(`${key}: "${o.secretRef}" needs Touch ID or is a card and cannot be handed to a server`)
    if (s.agents.length && !s.agents.includes(agentId)) throw new Error(`${key}: "${o.secretRef}" is not available to this Bot`)
    const f = await load(ctx, s)
    const val = f.value ?? Object.values(f)[0] ?? ''
    if (!val) throw new Error(`${key}: "${o.secretRef}" is empty`)
    notes.push(`${key}: the saved secret "${s.name}"`)
    return { value: `${typeof o.prefix === 'string' ? o.prefix : ''}${val}`, secret: true }
  }
  if (typeof o.value === 'string') {
    if (CREDENTIAL.test(key)) throw new Error(`${key}: looks like a credential, so it cannot be a plain value. Use secretRef (after request_secret) or env.`)
    notes.push(`${key}: ${o.value.length > 80 ? `${o.value.slice(0, 80)}...` : o.value}`)
    return { value: o.value }
  }
  throw new Error(`${key}: give { value }, { env }, { secretRef } or { stored: true }`)
}

async function valuesOf(ctx: Ctx, agentId: string, m: unknown, old: Record<string, Val> | undefined, notes: string[]): Promise<Record<string, unknown> | undefined> {
  if (m === undefined) return undefined
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('headers and env are name/value objects')
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(m).slice(0, 50)) { const r = await resolveValue(ctx, agentId, k, v, old?.[k], notes); out[k] = r === null ? { value: null } : r }
  return out
}

/** The call as the host receives it. `sid` is fixed by the host. The owner's card decides; this never runs on its own say-so. */
export async function callAgentWrite(ctx: Ctx, sid: string, args: Record<string, unknown>, signal: AbortSignal): Promise<McpResult> {
  if (!agentAddOn(ctx)) return errResult('Agent-added MCP servers are off (Settings > Labs).')
  const rec = liveRec(ctx, sid)
  if (!rec) return errResult('This session has ended.')
  const t = targetFor(ctx, rec)
  if (!t) return errResult('The Bot that owns this session no longer exists')
  if (rec.tainted) return errResult('Not changed: this session read untrusted content, so it may not change MCP servers. Ask the owner to do it in Settings > Tools.')
  try {
    const action = args.action, name = typeof args.name === 'string' ? args.name.trim() : ''
    if (action !== 'add' && action !== 'replace' && action !== 'remove') throw new Error('action must be add, replace or remove')
    if (!NAME_RE.test(name)) throw new Error('name: lowercase letters, digits, - or _ (at most 48, starting with a letter)')
    const old = store(ctx).list().find((r) => r.name === name)
    if (action === 'add' && old) throw new Error(`"${name}" already exists: use replace`)
    if (action !== 'add' && !old) throw new Error(`There is no server called "${name}"`)
    const scope = args.scope === 'environment' ? 'environment' : 'project'
    if (scope === 'project' && !rec.repoId && action !== 'remove') throw new Error('This session has no project: use scope "environment"')
    const notes: string[] = []
    let next: CodeMcp | undefined
    if (action !== 'remove') {
      const type = (args.type ?? old?.type) as string
      if (old && type !== old.type) throw new Error('A server cannot change kind: remove it, then add the new one')
      const body: Record<string, unknown> = { name, type, enabled: true, projects: scope === 'environment' ? [] : [rec.repoId] }
      if (type === 'http') { body.url = args.url ?? old?.url; const h = await valuesOf(ctx, rec.agentId, args.headers, old?.headers, notes); if (h) body.headers = h }
      else if (type === 'stdio') { body.command = args.command ?? old?.command; if (args.args !== undefined) body.args = args.args; const e = await valuesOf(ctx, rec.agentId, args.env, old?.env, notes); if (e) body.env = e }
      else throw new Error('type must be http or stdio')
      next = parse(ctx, body, old)
    }
    const line = next ? (next.type === 'http' ? `URL: ${next.url}` : `Command: ${[next.command, ...(next.args ?? [])].join(' ')}`) : `Remove "${name}"`
    const detail = [`${action === 'add' ? 'Add' : action === 'replace' ? 'Replace' : 'Remove'} the MCP server "${name}"${next ? ` (${next.type === 'http' ? 'URL' : 'a command that runs on this Mac'})` : ''}`, line, ...(next ? [scope === 'environment' ? 'For every project' : `For this session's project only`] : []), ...notes, ...(typeof args.note === 'string' && args.note ? [`Agent says: ${args.note.slice(0, 300)}`] : []), ...(next?.type === 'stdio' ? ['A command runs with your permissions inside the coding agent.'] : [])].join('\n')
    const g = await ctx.gate.ask({
      t, surface: 'outbound', toolName: 'mcp_server_update', toolUseId: uid(), toolEntryId: uid(), input: { action, name }, auditInput: { action, name, type: next?.type },
      summary: `${action} MCP server "${name}"`, detail, signal, source: rec.source, strict: true, secret: true, title: `${engineLabel(rec)} wants to change MCP servers`,
      card: { folded: true, command: detail, ...(rec.title ? { context: rec.title.slice(0, 120) } : {}), open: { label: 'Open session', kind: 'code', ref: rec.id } },
    })
    if (!g.ok) return errResult(`Not changed: the owner declined${g.reason ? ` (${g.reason})` : ''}.`)
    if (!next) { await revokeAll(ctx, old as never).catch(() => {}); store(ctx).del(old!.id) }
    else {
      if (old?.oauth && old.url !== next.url) await revokeAll(ctx, old as never).catch(() => {}) // a different address cannot keep the old sign-in
      store(ctx).put({ ...next, ...(old?.oauth && old.url === next.url ? { oauth: old.oauth } : {}), approvedSig: signature(next), approvedAt: Date.now(), from: 'agent' })
    }
    void ctx.audit.log('code_mcp_agent_update', rec.agentId, { sessionId: rec.id, action, name, type: next?.type, scope })
    return text(`${action === 'remove' ? 'Removed' : action === 'add' ? 'Added' : 'Replaced'} "${name}". Sessions started from now on get it${next?.type === 'http' ? '; it may still need the owner to sign in (Settings > Tools)' : ''}.`)
  } catch (e) { return errResult(`Not changed: ${errMsg(e)}`) }
}
