import { presentVaultHttp } from './present.js'
import type { Ctx } from '../../ctx.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import { vaultFetch } from './http.js'
import { byName, KINDS, pub, SLUG, secrets, type SecretKind } from './store.js'

/** Tools that opted in with `ToolDef.vault`, for the picker and the Bot-initiated request. */
export function vaultTools(ctx: Ctx): { name: string; plugin: string; site: boolean }[] {
  return ctx.plugins.list().flatMap((m) => m.tools.filter((t) => t.vault).map((t) => ({ name: t.name, plugin: m.id, site: !!t.vault!.site })))
}

/** Bot-initiated saves waiting for the owner to type the value. The value never passes through here as tool input. */
export const requests = new Map<string, { agentId: string; name: string; kind: SecretKind; note: string; tools: string[]; sites: string[]; saved: boolean }>()

export const VAULT_GUIDE = `Vault: saved secrets you can use but never read.
- Write {{vault:name}} exactly where the secret goes, in vault_http headers/body or a box_shell command. The server fills it in; you cannot see the value and should not ask the owner to type it in chat.
- vault_list shows the names, what each is for and where it may be used. If you need one that is not listed, call vault_request: the owner types the value into a private card.
- A secret only works on the tools and sites the owner allowed; the owner may be asked to approve each use.`

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']

export const vaultToolDefs: ToolDef[] = [
  {
    name: 'vault_list',
    description: 'List the saved secrets you may use: name, kind, hint, note, and the tools and sites each is allowed for. Never shows values.',
    properties: {},
    required: [],
    summary: () => 'List saved secrets',
    async run(_i, c) {
      const rows = secrets(c.ctx).list().filter((s) => !s.agents.length || s.agents.includes(c.t.tAgentId))
      if (!rows.length) return 'No saved secrets. Use vault_request to ask the owner to save one.'
      return rows.map((s) => { const p = pub(s); return `{{vault:${p.name}}} (${p.kind}${p.hint ? `, ${p.hint}` : ''}) tools: ${p.tools.join(', ') || 'none yet'}; sites: ${p.sites.join(', ') || 'any'}${p.note ? ` - ${p.note}` : ''}` }).join('\n')
    },
  },
  {
    name: 'vault_request',
    description: 'Ask the owner to save a secret (API key, password). They type the value into a private card; you never see it. Afterwards use it as {{vault:name}}.',
    properties: {
      name: S('Slug: a-z, 0-9, - or _ (up to 40 characters)'),
      kind: { type: 'string', enum: [...KINDS], description: 'Kind of secret' },
      note: S('What it is for (shown to you later and to the owner)'),
      tools: { type: 'array', items: { type: 'string' }, description: 'Tool names that should be allowed to use it, e.g. vault_http' },
      sites: { type: 'array', items: { type: 'string' }, description: 'Hostnames it may be sent to, e.g. api.github.com or *.example.com' },
    },
    required: ['name', 'kind', 'note'],
    summary: (i) => `Ask to save secret "${i.name}"`,
    async run(i, c) {
      const name = str(i.name, 'name')
      if (!SLUG.test(name)) throw new Error('name must be 1 to 40 characters: a-z, 0-9, - or _')
      if (byName(c.ctx, name)) throw new Error(`A secret named "${name}" already exists`)
      const kind = KINDS.find((k) => k === i.kind) ?? 'other'
      const note = typeof i.note === 'string' ? i.note.slice(0, 500) : ''
      const tools = strs(i.tools).slice(0, 20), sites = strs(i.sites).slice(0, 20)
      const rec = { agentId: c.t.tAgentId, name, kind, note, tools, sites, saved: false }
      let id = ''
      const g = await c.ctx.approvals.gate({
        t: c.t, surface: 'outbound', toolName: 'vault_request', toolUseId: c.toolUseId, toolEntryId: c.toolEntryId,
        input: { name, kind, tools, sites }, summary: `Save "${name}"`, detail: `${note}\nTools: ${tools.join(', ') || 'none'}\nSites: ${sites.join(', ') || 'any'}\n(you type the value on this card; the Bot never sees it)`,
        signal: c.signal, source: c.source, strict: true, title: 'Bot wants to save a secret',
        card: { vault: { secret: name, request: { kind, note, tools, sites } } },
        onAsk: (a) => { id = a; requests.set(a, rec) },
      })
      requests.delete(id)
      if (!g.ok && g.steered) return g.reason
      if (!g.ok || !rec.saved) return 'Owner declined'
      return `Saved as {{vault:${name}}}`
    },
  },
  {
    name: 'vault_http',
    description: 'Make an HTTP request from the server. Put {{vault:name}} in headers or body to send a saved secret (you never see it). Only public http(s) hosts; the response is cut at 64 KB.',
    properties: {
      url: S('Full http(s) URL'),
      method: { type: 'string', enum: METHODS, description: 'Default GET' },
      headers: { type: 'object', additionalProperties: { type: 'string' }, description: 'Request headers' },
      body: S('Request body'),
    },
    required: ['url'],
    outboundWhenTainted: true,
    vault: { site: (i) => new URL(String(i.url)).hostname },
    present: presentVaultHttp,
    summary: (i) => `${String(i.method ?? 'GET')} ${String(i.url ?? '')}`.slice(0, 200),
    async run(i, c) {
      const method = String(i.method ?? 'GET').toUpperCase()
      if (!METHODS.includes(method)) throw new Error(`method must be one of ${METHODS.join(', ')}`)
      const headers = Object.fromEntries(Object.entries((i.headers ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
      const res = await vaultFetch(str(i.url, 'url'), { method, headers, ...(typeof i.body === 'string' && method !== 'GET' && method !== 'HEAD' ? { body: i.body } : {}) }, c.vaultAllows ?? (() => true))
      return `HTTP ${res.status}\n${res.body}`
    },
  },
]
