import type { Hono } from 'hono'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { errMsg, HttpError } from '../../util.js'
import { connectClient } from '../mcp/servers.js'
import { bearer, finishSignIn, liveToken, revokeAll, signOut, startSignIn, wantsSignIn } from '../mcp/oauth.js'
import type { PluginManifest } from '../types.js'
import { agentSignInRoutes } from './agentsignin.js'
import { gatewayRoutes } from './gateway.js'
import { findAgentServers } from './found.js'
import { AGENTS_ID, agentOff, approved, expand, lookupEnv, ownRefs, parse, shareOn, warmEnv, warmCodeMcpRefs, signature, store, threads, view, wireOf, type CodeMcp } from './model.js'

const body = async (c: { req: { json(): Promise<unknown> } }): Promise<Record<string, unknown>> => { const b = await c.req.json().catch(() => ({})); return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {} }
const must = (ctx: Ctx, id: string): CodeMcp => { const r = store(ctx).get(id); if (!r) throw new HttpError(404, 'No such server'); return r }
const asRec = (r: CodeMcp) => r as never

/** The tools an http server offers right now, for the approval dialog. A command is never run just to list tools: its calls ask you one by one. */
async function toolsOf(ctx: Ctx, r: CodeMcp): Promise<string[] | undefined> {
  if (r.type !== 'http') return undefined
  await warmEnv(); await warmCodeMcpRefs(ctx)
  const w = wireOf(ctx, r, lookupEnv())
  if (w.wire?.type !== 'http') return undefined
  const h = w.wire.headers
  const f = (async (i: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => { const x = new Headers(init?.headers); for (const [k, v] of Object.entries(h)) x.set(k, v); return fetch(i, { ...init, headers: x }) }) as never
  const client = await connectClient(w.wire.url, f).catch(() => undefined)
  if (!client) return undefined
  try { return (await client.listTools()).tools.map((t) => t.name).slice(0, 100) } catch { return undefined } finally { void client.close().catch(() => {}) }
}

export function routes(app: Hono, ctx: Ctx): void {
  agentSignInRoutes(app, ctx)
  const owner = (c: Parameters<typeof denyNonOwner>[0]) => denyNonOwner(c)
  app.get('/api/code-mcp', (c) => {
    const no = owner(c); if (no) return no
    const rows = store(ctx).list()
    const have = new Set(rows.map((r) => `${r.command ?? r.url}`))
    return c.json({ share: shareOn(ctx), servers: rows.map(view), agentOff: [...agentOff(ctx)], found: findAgentServers().filter((f) => !have.has(f.command ?? f.url ?? '')) })
  })
  app.post('/api/code-mcp/servers', async (c) => {
    const no = owner(c); if (no) return no
    const r = store(ctx).put(parse(ctx, await body(c)))
    ctx.audit.log('code_mcp_added', undefined, { id: r.id, type: r.type, ...(r.from ? { from: r.from } : {}) })
    return c.json(view(r))
  })
  app.put('/api/code-mcp/servers/:id', async (c) => {
    const no = owner(c); if (no) return no
    const old = must(ctx, c.req.param('id'))
    const b = await body(c)
    const r = parse(ctx, { ...b, name: old.name, type: old.type }, old)
    if (r.enabled && !approved(r)) throw new HttpError(409, 'Approve this server before you turn it on')
    const next = { ...r, ...('muted' in b ? (b.muted ? { muted: true as const } : {}) : old.muted ? { muted: true as const } : {}) }
    store(ctx).put(next)
    ctx.audit.log('code_mcp_edited', undefined, { id: r.id, enabled: r.enabled, projects: r.projects, approved: approved(r) })
    return c.json(view(next))
  })
  app.delete('/api/code-mcp/servers/:id', async (c) => {
    const no = owner(c); if (no) return no
    const r = must(ctx, c.req.param('id'))
    await revokeAll(ctx, asRec(r)).catch(() => {})
    store(ctx).del(r.id)
    ctx.audit.log('code_mcp_removed', undefined, { id: r.id })
    return c.json({ ok: true })
  })
  // The approval: the dialog names the server, what it runs, and (for a URL) the tools it offers; this click is the only thing that sets it.
  app.get('/api/code-mcp/servers/:id/tools', async (c) => {
    const no = owner(c); if (no) return no
    return c.json({ tools: (await toolsOf(ctx, must(ctx, c.req.param('id')))) ?? null })
  })
  app.post('/api/code-mcp/servers/:id/approve', async (c) => {
    const no = owner(c); if (no) return no
    const r = must(ctx, c.req.param('id'))
    const b = await body(c)
    if (b.signature !== signature(r)) throw new HttpError(409, 'The server changed while you were reviewing it: look again')
    const next = store(ctx).put({ ...r, approvedSig: signature(r), approvedAt: Date.now() })
    ctx.audit.log('code_mcp_approved', undefined, { id: r.id, type: r.type, ...(r.type === 'stdio' ? { command: r.command } : { url: r.url }) })
    return c.json(view(next))
  })
  app.get('/api/code-mcp/servers/:id/signature', (c) => { const no = owner(c); if (no) return no; return c.json({ signature: signature(must(ctx, c.req.param('id'))) }) })

  // OAuth sign-in: same browser round trip as a Bot's MCP app (the desktop runs the loopback); the tokens stay sealed here.
  app.post('/api/code-mcp/servers/:id/signin', async (c) => {
    const no = owner(c); if (no) return no
    const r = must(ctx, c.req.param('id'))
    if (r.type !== 'http') throw new HttpError(400, 'Only a URL server signs in')
    const b = await body(c)
    await warmEnv(); await warmCodeMcpRefs(ctx)
    const get = lookupEnv()
    const unset = new Set<string>()
    const url = expand(r.url!, ownRefs(ctx, r, get), unset)
    if (unset.size) throw new HttpError(400, `$${[...unset][0]} is not set`)
    try {
      if (b.step === 'start') {
        const { open } = await import('../../secrets.js')
        return c.json({ url: await startSignIn(ctx, { serverUrl: url, redirectUri: b.redirectUri, rec: asRec({ ...r, url }), ...(r.clientId ? { clientId: r.clientId } : {}), ...(r.clientSecret ? { clientSecret: open(ctx.cfg.dataRoot, r.clientSecret) } : {}), ...(r.oauth?.want ?? r.oauth?.scope ? { scope: r.oauth.want ?? r.oauth.scope } : {}) }) })
      }
      const fin = await finishSignIn(ctx, b)
      if (fin.rec !== r.id) throw new Error('Sign-in expired or unknown: start again')
      const cur = must(ctx, r.id)
      store(ctx).put({ ...cur, oauth: fin.oauth, signInNeeded: false })
      ctx.audit.log('code_mcp_signin', undefined, { id: r.id, issuer: fin.oauth.issuer, scope: fin.oauth.scope })
      return c.json({ ok: true })
    } catch (e) { throw new HttpError(400, errMsg(e)) }
  })
  app.post('/api/code-mcp/servers/:id/signout', async (c) => {
    const no = owner(c); if (no) return no
    const r = must(ctx, c.req.param('id'))
    if (!r.oauth) throw new HttpError(404, 'This server has no sign-in')
    await signOut(ctx, asRec(r))
    ctx.audit.log('code_mcp_signout', undefined, { id: r.id })
    return c.json(view(must(ctx, r.id)))
  })
  // "Check again": a signed-in server refreshes (or says it needs you); one with no sign-in is asked whether it wants one.
  app.post('/api/code-mcp/servers/:id/check', async (c) => {
    const no = owner(c); if (no) return no
    return c.json(view(await check(ctx, must(ctx, c.req.param('id')))))
  })

  // Per-thread switches: which servers and skills one coding session gets, over the servers' own settings.
  app.get('/api/code-mcp/threads/:sid', (c) => {
    const no = owner(c); if (no) return no
    const t = threads(ctx).get(c.req.param('sid'))
    return c.json({ share: shareOn(ctx), servers: store(ctx).list().map((r) => ({ id: r.id, name: r.name, approved: approved(r), own: r.enabled, on: t?.servers[r.id] ?? null })), skills: t?.skills ?? {} })
  })
  app.put('/api/code-mcp/threads/:sid', async (c) => {
    const no = owner(c); if (no) return no
    const sid = c.req.param('sid')
    if (!sid || sid.length > 100 || sid === AGENTS_ID) throw new HttpError(400, 'Not a session')
    const b = await body(c)
    const t = threads(ctx).get(sid) ?? { id: sid, servers: {} }
    const merge = (cur: Record<string, boolean>, patch: unknown): Record<string, boolean> => {
      const o = { ...cur }
      if (patch && typeof patch === 'object') for (const [k, v] of Object.entries(patch).slice(0, 200)) { if (v === null) delete o[k]; else if (typeof v === 'boolean') o[k] = v }
      return o
    }
    const skillPatch = b.skills && typeof b.skills === 'object' ? Object.fromEntries(Object.entries(b.skills).filter(([k]) => /^[\w.:-]{1,100}$/.test(k))) : undefined // a name becomes a `Skill(name)` rule: no other syntax gets through
    const servers = merge(t.servers, b.servers), skills = merge(t.skills ?? {}, skillPatch)
    if (!Object.keys(servers).length && !Object.keys(skills).length) threads(ctx).del(sid)
    else threads(ctx).put({ id: sid, servers, ...(Object.keys(skills).length ? { skills } : {}) })
    return c.json({ servers, skills })
  })
  // An agent's own server (found in its config) the owner's sessions should leave out.
  app.put('/api/code-mcp/agent-servers/:name', async (c) => {
    const no = owner(c); if (no) return no
    const name = c.req.param('name')
    if (!name || name.length > 200) throw new HttpError(400, 'Not a server name')
    const t = threads(ctx).get(AGENTS_ID) ?? { id: AGENTS_ID, servers: {} }
    if ((await body(c)).off === true) t.servers[name] = false; else delete t.servers[name]
    threads(ctx).put(t)
    return c.json({ agentOff: [...agentOff(ctx)] })
  })
}

export async function check(ctx: Ctx, r: CodeMcp): Promise<CodeMcp> {
  if (r.type !== 'http') return r
  const at = Date.now()
  if (r.oauth) {
    try { await bearer(ctx, r.id) } catch { /* the sign-in state records it */ }
    return store(ctx).put({ ...(store(ctx).get(r.id) ?? r), checkedAt: at })
  }
  const unset = new Set<string>()
  await warmEnv(); await warmCodeMcpRefs(ctx)
  const url = expand(r.url!, ownRefs(ctx, r, lookupEnv()), unset)
  const needs = unset.size ? false : !!(await wantsSignIn(url).catch(() => undefined))
  return store(ctx).put({ ...r, signInNeeded: needs, checkedAt: at })
}

const codeMcp: PluginManifest = {
  id: 'code-mcp',
  name: 'Coding session MCP servers',
  icon: 'plug',
  version: '1.0.0',
  description: 'Give coding sessions the MCP servers you choose, next to the Tabs one',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: true,
  optIn: true,
  halt: () => 0, // start() only refreshes sign-ins in the background
  collections: ['code_mcp_servers', 'code_mcp_threads'],
  // Off by default: servers run inside the agent's own process, so sharing is the owner's call (and only the home device's).
  settings: { fields: [
    { key: 'share', kind: 'toggle', label: 'Share MCP servers with coding sessions', desc: 'Lets coding sessions use the MCP servers you approve in Settings > Tools. Each call still asks while a session is in Normal mode.', default: false },
    { key: 'gateway', kind: 'toggle', label: 'MCP gateway (unverified)', desc: 'Labs. Coding sessions reach your URL servers through a loopback address on this Mac, so a server token never lands in an agent config. Needs sharing on.', default: false },
    { key: 'agentAdd', kind: 'toggle', label: 'Let agents propose MCP servers (unverified)', desc: 'Labs. A coding agent may propose adding, replacing or removing a server; every change asks you on a card first.', default: false },
  ] },
  deviceLoosens: { plugins: (patch) => { const p = patch['code-mcp'] as Record<string, unknown> | undefined; return !!p && typeof p === 'object' && (p.share === true || p.gateway === true || p.agentAdd === true) } },
  routes,
  publicRoutes: gatewayRoutes, // /mcp/up/<name>: authenticates itself with a per-session gateway token (gateway.ts)
  // Sign-ins are refreshed in the background before they run out, so a session start does not wait on (or trip over) an expired token.
  start(ctx) {
    void warmEnv().catch(() => {})
    const t = setInterval(() => { if (shareOn(ctx)) for (const r of store(ctx).list()) if (r.oauth && !r.oauth.needs && !liveToken(ctx, r.id, 300_000)) void bearer(ctx, r.id, true).catch(() => {}) }, 30_000) // five minutes ahead of expiry
    t.unref()
    return () => clearInterval(t)
  },
}
export default codeMcp
