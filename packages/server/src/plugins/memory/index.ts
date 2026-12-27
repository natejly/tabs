import { log } from '../../log.js';
import { denyNonOwner } from '../../auth.js'
import { z } from 'zod'
import type { MemoryScope } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { searchHow, SlotError, type MemoryStore } from '../../slots.js'
import { kvGet, kvSet } from '../../db.js'
import { offline } from '../../offline.js'
import { errMsg, HttpError } from '../../util.js'
import { Tombstones } from '../../tombstone.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { injected, opened } from '../manifest.js'
import { snippet } from '../../search.js'
import { quoted } from '../../eventline.js'
import { publish, rememberLine } from './decide.js'
import { dayIn } from '../optmem/optmem.js'
import { refuseSecret } from './secret.js'
import { captureTurn, catchUpAll, hiddenSource, labelledSource, untrustedLabel } from './facts.js'
import { IMPORT_TEXT_MAX, previewImport } from './importtext.js'
import { ownerBlockReason, ownerWriteBlock, seenAtCall } from './gate.js'
import { presentNote } from './present.js'

const GUIDE = `- memory_note / memory_recall: your permanent memory; the "Your memory" block below is what you remember. Call memory_note {text} (one line, max 280 bytes) when you learn something new or worth keeping: a task that took real effort, something the owner teaches you, anything about their life, any event of lasting effect. Skip what you already know (a duplicate is skipped, a contradiction supersedes the old line). memory_recall {query} searches every memory word for word when the block lacks the detail. Subagents have no memory tools.
- Two memories. Yours (default) is for your own work: tasks, lessons, project details. The shared owner memory ("What you know about the owner" block, read by every Bot) is for a lasting fact ABOUT THE OWNER (name, location, family, work, stable preferences): memory_note {text, scope: "owner"}, never task details or one-offs. It is accepted only in a chat with the owner before you read anything untrusted; otherwise note it as your own. memory_recall {query, scope: "owner"} searches only the shared memory.`

export const OWNER_REFUSAL = 'Shared memory can only be written from a normal chat with the owner, before reading untrusted content. Note it as your own memory instead, or ask the owner to repeat it in a fresh chat.'

const scopeOf = (v: unknown): MemoryScope | undefined => (v === 'owner' || v === 'bot' ? v : undefined)
const SCOPE = { type: 'string', enum: ['bot', 'owner'], description: 'owner: a lasting fact about the owner themselves, shared with every Bot' }
const store = (c: ToolCtx) => c.ctx.slots.get('memory', { agent: c.t.agent })

/** Meaning-and-words search through the retrieval slot, laid out like the provider's regex recall; undefined = no provider or nothing found (the regex path then answers). */
async function recallHybrid(c: ToolCtx, query: string, scope: MemoryScope | undefined): Promise<string | undefined> {
  const id = c.t.agent.id
  try {
    const hits = await c.ctx.slots.get('retrieval').search(query, { owners: scope === 'owner' ? ['owner'] : scope === 'bot' ? [id] : [id, 'owner'], kinds: ['memory'], k: 20 })
    if (!hits.length) return undefined
    const m = store(c)
    const lines = new Map((await Promise.all([scope === 'owner' ? [] : m.list({ agentId: id, scope: 'bot' }), scope === 'bot' ? [] : m.list({ scope: 'owner' })])).flat().map((l) => [l.id, l]))
    const shared: string[] = [], own: string[] = []
    for (const h of hits) {
      const l = lines.get(h.ref)
      if (l) (l.scope === 'owner' ? shared : own).push(`#${l.index} ${dayIn(l.createdAt, c.ctx.settings.timezone())} ${untrustedLabel(l.source)}${l.text}`)
    }
    const n = shared.length + own.length
    if (!n) return undefined
    return `${[shared.length && `Shared (owner):\n${shared.join('\n')}`, own.length && (shared.length ? `Yours:\n${own.join('\n')}` : own.join('\n'))].filter(Boolean).join('\n\n')}\n${n} match${n === 1 ? '' : 'es'} (${searchHow(c.ctx)}).`
  } catch (e) {
    if (e instanceof SlotError) return undefined
    throw e
  }
}

// Sub-agents never get these (parentOnly): they cannot judge what is already known.
const tools: ToolDef[] = [
  {
    name: 'memory_note',
    description: 'Record one permanent memory: one line, max 280 bytes. Use whenever you learn something new or something worth keeping happens. A duplicate is skipped; a contradiction supersedes the old line. If the result asks for a compression, do it (memory_nap) before your next action. Never store passwords, keys, or card, bank or ID numbers.',
    properties: { text: S('One line, max 280 bytes'), scope: SCOPE },
    required: ['text'],
    parentOnly: true,
    present: presentNote,
    // The stored text: an UPDATE stores a merge, which the reply quotes.
    eventLine: (i, out) => {
      if (!/^Saved/.test(out)) return undefined
      const text = /Updated #\d+: stored a merge of it and your line, "(.*)"\./.exec(out.split('\n')[0]!)?.[1] ?? (typeof i.text === 'string' ? i.text : '')
      return text.trim() ? { text: `Saved a memory ${quoted(text)}`, kind: 'memory' } : undefined
    },
    summary: (i) => `${i.scope === 'owner' ? 'Note (shared)' : 'Note'}: ${i.text}`,
    async run(i, c) {
      const scope = scopeOf(i.scope) ?? 'bot'
      const block = scope === 'owner' ? ownerWriteBlock(c) : undefined
      if (block) return `${OWNER_REFUSAL} (Why: ${ownerBlockReason(block, c)}.)`
      // Labelled by what this turn had read when the call was written; an earlier turn's read (the chat latch) gates owner writes but does not mark the Bot's own notes. ponytail: first source only.
      const seen = seenAtCall(c), source = seen.sources[0] ?? (seen.tainted ? 'outside' : undefined)
      return rememberLine(c.ctx, c.t.agent, str(i.text, 'text'), { scope, ...(source ? { source } : {}) })
    },
  },
  {
    name: 'memory_recall',
    readOnly: true,
    idempotent: true,
    description: 'Search every memory ever recorded (yours and the shared owner memory), by words. A regular expression is still accepted. Use it when your memory block does not have the detail.',
    describe: (ctx) => `Search every memory ever recorded (yours and the shared owner memory), ${searchHow(ctx).replace('and words', 'and by words')}. A regular expression is still accepted. Use it when your memory block does not have the detail.`,
    properties: { query: S('What to look for: words, a question, or a regular expression'), scope: { ...SCOPE, description: 'owner: search only the shared owner memory; bot: only your own; default both' } },
    required: ['query'],
    parentOnly: true,
    summary: (i) => `Recall: ${i.query ?? i.regex}`,
    async run(i, c) {
      const scope = scopeOf(i.scope)
      // `regex` is the pre-slots name: a model that copies it from an old transcript still works.
      const query = str(i.query ?? i.regex, 'query')
      // Build's rule kept: a regex-looking query is tried as a regex first. A pattern that does not compile ("C++ projects"), or runs too long, falls through to meaning, then "no match", never an error.
      const regexy = /[\\|()\[\]^$*+?{}]/.test(query)
      const rx = async () => {
        try { return await store(c).recall(c.t.agent.id, query, scope ? { scope } : {}) } catch (e) {
          const m = errMsg(e)
          if (/^bad regex/.test(m)) return 'No match.'
          if (m === 'invalid pattern') return m
          throw e
        }
      }
      if (regexy) {
        const out = await rx()
        return out === 'No match.' ? (await recallHybrid(c, query, scope)) ?? out : out
      }
      return (await recallHybrid(c, query, scope)) ?? await rx()
    },
  },
]

const line = z.object({ scope: z.enum(['bot', 'owner']), agentId: z.string(), text: z.string(), createdAt: z.number(), source: z.string().optional() })
const IMPORT_MAX = 5_000_000

/** Run a provider cleanup; a missing provider is logged, not thrown. */
async function viaProvider<T>(ctx: Ctx, what: string, fallback: T, fn: (m: MemoryStore) => Promise<T>): Promise<T> {
  try { return await fn(ctx.slots.get('memory')) } catch (e) { log.error('plugin', `[plugin memory] ${what} failed: ${errMsg(e)}`); return fallback }
}

const CATCHUP_DELAY_MS = 90_000

const memory: PluginManifest = {
  id: 'memory',
  name: 'Memory',
  icon: 'brain',
  version: '1.0.0',
  description: 'Permanent memory, kept by the memory provider chosen in Settings',
  tools,
  hot: ['memory_note', 'memory_recall'],
  outbound: [],
  defaultEnabled: true,
  partOfCore: true,
  consumes: ['memory'],
  // A note written on a tainted turn is untrusted content: recalling it taints this turn like reading the source would.
  risk: { untrustedFrom: { memory_recall: labelledSource } },
  guide: GUIDE,
  // Only for turns that can read memory (never sub-agents). The provider lays the blocks out.
  context: async (ctx, agent, has) => (has('memory_recall') ? await ctx.slots.get('memory', { agent }).wake(agent.id, has, { agent }) : undefined),
  contextInfo: (b) => ({ label: b.startsWith('What you know about the owner') ? 'Shared memory' : 'Memory', group: 'memory' }),
  // The newest lines are what wake shows verbatim; older ones are summaries, so only these are listed. Gone providers list nothing.
  injected: async (ctx, agent, has) => {
    if (!has('memory_recall')) return []
    const cx = ctx.settings.contextFor(agent)
    try {
      const m = ctx.slots.get('memory', { agent })
      const last = async (scope: MemoryScope, n: number) => (n > 0 ? (await m.list(scope === 'owner' ? { scope } : { agentId: agent.id, scope })).slice(-Math.min(n, 8)) : []).map((l) => injected('memory', 'memory', l.id, l.text))
      return [...(await last('owner', cx.sharedWakeLines)), ...(await last('bot', cx.ownWakeLines))]
    } catch (e) {
      if (e instanceof SlotError) return []
      throw e
    }
  },
  opened: (_ctx, _agent, tool, i) => (tool === 'memory_recall' ? [opened('memory', 'search', `memory:${String(i.query ?? i.regex)}`, `memory_recall ${String(i.query ?? i.regex)}`)] : []),
  // After a clean owner turn, a cheap model proposes shared facts. The next turn's wake shows them.
  turnEnd: async (ctx, t, turn, info) => { await captureTurn(ctx, t, turn, info) },
  // Boot: capture turns a failure or restart cost. Off the boot path, after the server has settled; never in offline (e2e) runs.
  booted: (ctx) => { if (!offline()) setTimeout(() => void catchUpAll(ctx), CATCHUP_DELAY_MS).unref() },
  // Once: this plugin used to be part of the always-on core. Existing installs (legacy import already done) are left as the owner set them.
  migrate: (ctx) => {
    for (const a of ctx.agents.list()) if (a.plugins?.includes('profile')) ctx.agents.update(a.id, { plugins: a.plugins.filter((p) => p !== 'profile') })
    if (kvGet(ctx.db, 'memory.plugin_given')) return
    if (!kvGet(ctx.db, 'memory.migrated')) for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins && !a.plugins.includes('memory')) ctx.agents.update(a.id, { plugins: [...a.plugins, 'memory'] })
    kvSet(ctx.db, 'memory.plugin_given', '1')
  },
  search: async (ctx, q) => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)
    const lines = (await ctx.slots.get('memory').list({})).filter((l) => words.every((w) => l.text.toLowerCase().includes(w))).slice(0, 8)
    return lines.map((l) => ({ kind: 'memory' as const, id: l.id, title: snippet(l.text, words[0]!), detail: l.scope === 'owner' ? 'Shared memory' : ctx.agents.get(l.agentId)?.name ?? 'Memory', agentId: l.scope === 'owner' ? undefined : l.agentId }))
  },
  onAgentDelete: (ctx, id) => viaProvider(ctx, 'onAgentDelete', undefined, (m) => m.onAgentDelete(id)),
  purgeSource: (ctx, src) => viaProvider(ctx, 'purgeSource', 0, (m) => m.purgeSource(src)),
  routes: (app, ctx) => {
    const scopeQ = (v: string | undefined) => scopeOf(v)
    const provider = (agentId?: string) => ctx.slots.get('memory', { agent: agentId ? ctx.agents.get(agentId) : undefined })
    app.get('/api/memories', async (c) => {
      const agentId = c.req.query('agentId') || undefined, scope = scopeQ(c.req.query('scope'))
      return c.json(await provider(agentId).list({ ...(agentId ? { agentId } : {}), ...(scope ? { scope } : {}) }))
    })
    // The summaries over a scope's lines (what the Summaries panel shows). Owner-only: the same bar as edit and delete.
    app.get('/api/memories/tree', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const agentId = c.req.query('agentId') || undefined, scope = scopeQ(c.req.query('scope'))
      const m = provider(agentId)
      return c.json({ tree: m.tree ? await m.tree({ ...(agentId ? { agentId } : {}), ...(scope ? { scope } : {}) }) : [] })
    })
    // Owner-written note: same one-line/280-byte validation as memory_note, no model turn. `shared` writes the shared owner memory.
    app.post('/api/memories', async (c) => {
      const { agentId, text, shared } = z.object({ agentId: z.string(), text: z.string(), shared: z.boolean().optional() }).parse(await c.req.json())
      const agent = ctx.agents.get(agentId)
      if (!agent) throw new HttpError(404, 'No such Bot')
      // Same path as memory_note: secret check, duplicate/contradiction decision, and the search index updated now (not at the hourly sweep).
      try { await rememberLine(ctx, agent, text, { scope: shared ? 'owner' : 'bot', ...(shared ? { writer: 'owner' } : {}), source: (c.get('principal' as never) as { kind?: string } | undefined)?.kind === 'owner' ? 'owner' : 'device' } /* a paired device's note is labelled unverified to Bots, not the owner's words */) } catch (e) { throw new HttpError(400, errMsg(e)) }
      return c.json({ ok: true }, 201)
    })
    // The index is what auto-recall injects, so it follows an owner delete or edit at once instead of at the hourly sweep.
    const unindex = (id: string) => { try { ctx.slots.get('retrieval').remove(`memory:${id}`) } catch (e) { if (!(e instanceof SlotError)) throw e } }
    // The deleted line stays here (source and all) for Undo: the client gets a one-time token, never a payload to re-send.
    const undone = new Tombstones<{ agentId: string; scope: MemoryScope; text: string; createdAt: number; source?: string }>()
    app.delete('/api/memories/:id', async (c) => {
      const no = denyNonOwner(c); if (no) return no // same bar as restore and edit: a deletion changes what every Bot remembers
      const id = c.req.param('id')
      const was = (await provider().list()).find((x) => x.id === id)
      if (!(await provider().remove(id))) throw new HttpError(404, 'No such memory')
      unindex(id)
      return c.json({ ok: true, ...(was ? { undo: undone.put({ agentId: was.agentId, scope: was.scope, text: was.text, createdAt: was.createdAt, ...(was.source ? { source: was.source } : {}) }) } : {}) })
    })
    app.post('/api/memories/restore', async (c) => {
      const no = denyNonOwner(c); if (no) return no // the line comes back with its original source, so only the owner may trigger it
      const { token } = z.object({ token: z.string() }).parse(await c.req.json())
      const l = undone.take(token)
      if (!l) throw new HttpError(404, 'Nothing to restore')
      try {
        const result = await provider(l.scope === 'bot' ? l.agentId : undefined).note(l.agentId, l.text, { scope: l.scope, ...(l.source ? { source: l.source } : {}), at: l.createdAt })
        publish(ctx, l.agentId, l.scope, l.text, result, l.source) // searchable at once, like a new note
      } catch (e) { throw new HttpError(400, errMsg(e)) }
      return c.json({ ok: true }, 201)
    })
    app.patch('/api/memories/:id', async (c) => {
      const no = denyNonOwner(c); if (no) return no // an edit would keep the owner's source on a device's words
      const { text } = z.object({ text: z.string() }).parse(await c.req.json())
      const m = provider()
      if (!m.edit) throw new HttpError(400, 'Not available yet')
      try {
        refuseSecret(ctx, text)
        if (!(await m.edit(c.req.param('id'), text))) throw new HttpError(404, 'No such memory')
      } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, errMsg(e)) }
      const id = c.req.param('id'), l = (await m.list()).find((x) => x.id === id)
      if (l) try { ctx.slots.get('retrieval').upsert({ id: `memory:${id}`, owner: l.scope === 'owner' ? 'owner' : l.agentId, kind: 'memory', ref: id, title: 'memory', text: l.text, updatedAt: Date.now(), ...(l.source ? { source: l.source } : {}) }) } catch (e) { if (!(e instanceof SlotError)) throw e }
      return c.json({ ok: true })
    })
    // JSON lines {scope, agentId, text, createdAt, source?}: the owner-driven way to move memory between providers.
    app.get('/api/memories/export', async (c) => {
      const agentId = c.req.query('agentId') || undefined, scope = scopeQ(c.req.query('scope'))
      const lines = await provider(agentId).list({ ...(agentId ? { agentId } : {}), ...(scope ? { scope } : {}) })
      const body = lines.map((l) => JSON.stringify({ scope: l.scope, agentId: l.agentId, text: l.text, createdAt: l.createdAt, ...(l.source ? { source: l.source } : {}) })).join('\n')
      return c.body(body, 200, { 'content-type': 'text/plain; charset=utf-8' })
    })
    // Text another assistant wrote, split into lines for the owner to tick. Nothing is stored here: the ticked lines go to POST /api/memories/import.
    app.post('/api/memories/import/preview', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const { agentId, text, shared, from } = z.object({ agentId: z.string(), text: z.string(), shared: z.boolean().optional(), from: z.number().int().min(0).optional() }).parse(await c.req.json())
      const agent = ctx.agents.get(agentId)
      if (!agent) throw new HttpError(404, 'No such Bot')
      if (text.length > IMPORT_TEXT_MAX) throw new HttpError(413, `That is over ${IMPORT_TEXT_MAX.toLocaleString('en-US')} characters. Paste it in parts.`)
      return c.json(await previewImport(ctx, agent, text, !!shared, from))
    })
    app.post('/api/memories/import', async (c) => {
      const no = denyNonOwner(c); if (no) return no // lines carry their own `source`
      const raw = await c.req.text()
      if (raw.length > IMPORT_MAX) throw new HttpError(413, 'Import is over 5 MB')
      const norm = (x: string) => x.toLowerCase().replace(/\s+/g, ' ').trim()
      const m = provider()
      // Every row is checked before anything is written: one bad line refuses the whole file, named by its line in the file.
      const rows: (z.infer<typeof line> & { at: number })[] = []
      raw.split('\n').forEach((l, n) => {
        if (!l.trim()) return
        let r: z.infer<typeof line>
        try { r = line.parse(JSON.parse(l)) } catch { throw new HttpError(400, `Line ${n + 1} is not a memory line`) }
        try {
          refuseSecret(ctx, r.text)
          m.check?.(r.text) // one line, 280 bytes
          if (r.scope === 'bot' && !ctx.agents.get(r.agentId)) throw new Error('No such Bot')
        } catch (e) { throw new HttpError(400, `Line ${n + 1}: ${errMsg(e)}`) }
        rows.push({ ...r, at: n })
      })
      rows.sort((a, b) => a.createdAt - b.createdAt || a.at - b.at) // the log is ordered by index: import oldest first
      // The same text from the owner, from a labelled source and from a source prompts hide are different memories: the key says which one it is.
      const keyOf = (scope: string, agentId: string, text: string, source?: string | null) => `${hiddenSource(source) ? 'hidden' : untrustedLabel(source) ? 'labelled' : 'clean'}|${scope}|${scope === 'owner' ? '' : agentId}|${norm(text)}`
      const have = new Set((await m.list({})).map((l) => keyOf(l.scope, l.agentId, l.text, l.source)))
      let imported = 0, skipped = 0
      for (const r of rows) {
        const k = keyOf(r.scope, r.agentId, r.text, r.source)
        if (have.has(k)) { skipped++; continue }
        try {
          const result = await m.note(r.agentId, r.text, { scope: r.scope, ...(r.source ? { source: r.source } : {}), at: r.createdAt })
          publish(ctx, r.agentId, r.scope, r.text, result, r.source) // searchable at once, like POST /api/memories
        } catch (e) { throw new HttpError(400, `Line ${r.at + 1}: ${errMsg(e)}`) }
        have.add(k); imported++
      }
      return c.json({ imported, skipped })
    })
  },
}
export default memory
