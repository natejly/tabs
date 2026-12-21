import { presentVaultHttp } from './present.js'
import type { Ctx } from '../../ctx.js'
import { S, str, botIdOf, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { vaultFetch } from './http.js'
import type { CdpClient } from '../../slots.js'
import { elementCenter } from '../computer/pagemap.js'
import { approve, check } from './resolve.js'
import { byName, fieldKey, fieldList, FIELDS, KINDS, load, pub, SLUG, secrets, type SecretKind } from './store.js'

/** Tools that opted in with `ToolDef.vault`, for the picker and the Bot-initiated request. */
export function vaultTools(ctx: Ctx): { name: string; plugin: string; site: boolean }[] {
  return ctx.plugins.list().flatMap((m) => m.tools.filter((t) => t.vault).map((t) => ({ name: t.name, plugin: m.id, site: !!t.vault!.site })))
}

/** Bot-initiated saves waiting for the owner to type the value. The value never passes through here as tool input. */
export const requests = new Map<string, { agentId: string; name: string; kind: SecretKind; note: string; tools: string[]; sites: string[]; saved: boolean }>()

export const VAULT_GUIDE = `Vault: saved secrets you can use but never read.
- Write {{vault:name}} where the secret goes, in vault_http headers/body or a box_shell command; the server fills it in. Never ask the owner to type a secret in chat.
- vault_list shows the names and where each may be used. If one is missing, call vault_request: the owner types it into a private card.
- Logins, cards and contacts have fields: {{vault:name.field}} (password and card number by default). To type one into the browser, call vault_fill (name, field, optional page-map ref).
- A secret only works on the tools and sites the owner allowed; each use may need approval.`

/** The page the owner sees: first http(s) tab. ponytail: assumes one real tab; pick by focus if multi-tab filling matters. */
async function pageOf(cdp: CdpClient): Promise<{ host: string; sid: string }> {
  const r = await cdp.send('Target.getTargets') as { targetInfos?: { type: string; url?: string; targetId: string }[] }
  const page = (r.targetInfos ?? []).find((x) => x.type === 'page' && /^https?:/.test(x.url ?? ''))
  if (!page) throw new Error('The browser has no web page open. Open the site first.')
  const a = await cdp.send('Target.attachToTarget', { targetId: page.targetId, flatten: true }) as { sessionId?: string }
  if (!a.sessionId) throw new Error('Could not reach the browser page')
  return { host: new URL(page.url!).hostname.toLowerCase(), sid: a.sessionId }
}

const vaultFill: ToolDef = {
  name: 'vault_fill',
  description: 'Type a saved secret field into the Bot browser (login username/password, card number, contact address...) without seeing it. Give the secret name, the field (default: password for logins, number for cards) and optionally a page-map ref [n] to click first; without ref it types into the focused field. Checks the page\'s current site against the secret\'s allowed sites. Logins, cards, contacts and passwords need no tool listed; other kinds must list vault_fill in their tools. Returns only what was filled.',
  properties: {
    name: S('Secret name'),
    field: S('Field to type, e.g. password, username, number, cvc'),
    ref: { type: 'integer', description: 'Element number [n] from the latest page map; omit to use the focused field' },
  },
  required: ['name'],
  summary: (i) => `Fill ${String(i.field ?? 'value')} from "${String(i.name)}"`,
  async run(i, c) {
    const { ctx, t } = c
    const id = t.agent.id
    const s = byName(ctx, str(i.name, 'name'))
    if (!s) throw new Error(`Secret '${String(i.name)}' does not exist`)
    if (t.tAgentId !== id && ctx.plugins.threadDriver(t.tAgentId)) throw new Error("Saved secrets can't be used in crew threads")
    const field = fieldKey(s, typeof i.field === 'string' ? i.field : undefined)
    if (s.source === 'op' && field !== 'value') throw new Error('A 1Password entry has one value')
    let cdp: CdpClient | null
    try { cdp = await ctx.slots.get('browser', { agent: { ...t.agent, capabilities: { ...t.agent.capabilities, browser: 'box' } } }).cdp(id) } catch { throw new Error("This Bot has no browser (it needs a computer)") }
    if (!cdp) throw new Error('The browser is not running. Open it with the computer tool first.')
    try {
      const { host, sid } = await pageOf(cdp)
      await check(ctx, s, 'vault_fill', botIdOf(t), host, true)
      await approve(ctx, { t, def: vaultFill, turn: c.turn, toolUseId: c.toolUseId, toolEntryId: c.toolEntryId, signal: c.signal, source: c.source, isChild: c.isChild }, s, host, field)
      const ev = async (expression: string) => ((await cdp!.send('Runtime.evaluate', { expression, returnByValue: true }, sid)) as { result?: { value?: unknown } }).result?.value
      if (i.ref !== undefined) {
        const at = typeof i.ref === 'number' ? elementCenter(id, i.ref) : undefined
        if (!at) throw new Error(`No element [${String(i.ref)}]. Take a screenshot first so the page map is current.`)
        // Page-map points are screen pixels; the page wants viewport pixels.
        const off = await ev('[window.screenX, window.screenY + window.outerHeight - window.innerHeight]') as number[] | undefined
        const p = { x: at[0] - (off?.[0] ?? 0), y: at[1] - (off?.[1] ?? 0), button: 'left', clickCount: 1 }
        for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...p }, sid)
      }
      // Select what is there so the typed value replaces it.
      const ok = await ev('(()=>{const e=document.activeElement;if(!e)return false;if(typeof e.select==="function"){e.select();return true}return e.isContentEditable===true})()')
      if (ok !== true) throw new Error('No text field is focused. Pass the ref of the field, or click it first.')
      const value = (await load(ctx, s))[field]!
      await cdp.send('Input.insertText', { text: value }, sid)
      secrets(ctx).put({ ...s, lastUsedAt: Date.now() })
      return `Filled ${field} for ${s.name} on ${host}`
    } finally { cdp.close() }
  },
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']

/** Ask the owner to save a secret into a private card (a Bot's vault_request, a coding session's request_secret). The value never passes through here. */
export async function requestSecret(c: Pick<ToolCtx, 'ctx' | 't' | 'toolUseId' | 'toolEntryId' | 'signal' | 'source'>, i: Record<string, unknown>, where = 'the Bot only gets a {{vault:name}} placeholder, never the value; the value goes to the tools and sites listed above'): Promise<string> {
  const name = str(i.name, 'name')
  if (!SLUG.test(name)) throw new Error('name must be 1 to 40 characters: a-z, 0-9, - or _')
  if (byName(c.ctx, name)) throw new Error(`A secret named "${name}" already exists`)
  const kind = KINDS.find((k) => k === i.kind) ?? 'other'
  const note = typeof i.note === 'string' ? i.note.slice(0, 500) : ''
  const tools = strs(i.tools).slice(0, 20), sites = strs(i.sites).slice(0, 20)
  const rec = { agentId: botIdOf(c.t), name, kind, note, tools, sites, saved: false }
  let id = ''
  const g = await c.ctx.gate.ask({
    t: c.t, surface: 'outbound', toolName: 'vault_request', toolUseId: c.toolUseId, toolEntryId: c.toolEntryId,
    input: { name, kind, note, tools, sites }, summary: `Save "${name}"`, detail: `${note}\nTools: ${tools.join(', ') || 'none'}\nSites: ${sites.join(', ') || 'any'}\n(you type the value on this card; ${where})`,
    signal: c.signal, source: c.source, strict: true, title: 'Bot wants to save a secret',
    card: { vault: { secret: name, request: { kind, note, tools, sites } } }, secret: true,
    onAsk: (a) => { id = a; requests.set(a, rec) },
  })
  requests.delete(id)
  if (!g.ok && g.steered) return g.reason
  if (!g.ok || !rec.saved) return 'Owner declined'
  return `Saved as {{vault:${name}}}`
}

export const vaultToolDefs: ToolDef[] = [
  {
    name: 'vault_list',
    description: 'List the saved secrets you may use: name, kind, note, and the tools and sites each is allowed for. Never shows values.',
    properties: {},
    required: [],
    summary: () => 'List saved secrets',
    async run(_i, c) {
      const rows = secrets(c.ctx).list().filter((s) => !s.agents.length || s.agents.includes(botIdOf(c.t)))
      if (!rows.length) return 'No saved secrets. Use vault_request to ask the owner to save one.'
      return rows.map((s) => { const p = pub(s); return `{{vault:${p.name}}} (${p.kind}${FIELDS[p.kind] ? `, fields: ${fieldList(s).join('/')}` : ''}) tools: ${p.tools.join(', ') || 'none yet'}; sites: ${p.sites.join(', ') || 'any'}${p.note ? ` - ${p.note}` : ''}` }).join('\n')
    },
  },
  {
    name: 'vault_request',
    description: 'Ask the owner to save a secret (API key, password, login, card, contact). They type the value or fields into a private card; you never see them. Afterwards use it as {{vault:name}} or {{vault:name.field}}.',
    properties: {
      name: S('Slug: a-z, 0-9, - or _ (up to 40 characters)'),
      kind: { type: 'string', enum: [...KINDS], description: 'Kind of secret' },
      note: S('What it is for (shown to you later and to the owner)'),
      tools: { type: 'array', items: { type: 'string' }, description: 'Tool names that should be allowed to use it, e.g. vault_http' },
      sites: { type: 'array', items: { type: 'string' }, description: 'Hostnames it may be sent to, e.g. api.github.com or *.example.com' },
    },
    required: ['name', 'kind', 'note'],
    summary: (i) => `Ask to save secret "${i.name}"`,
    run: (i, c) => requestSecret(c, i),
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
  vaultFill,
]
