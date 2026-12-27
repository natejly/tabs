import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../ctx.js'
import type { Coll } from '../db.js'
import { redactSecrets } from '../redact.js'
import { str } from '../tools/types.js'
import { linePatch } from './packages/diff.js'
import { HttpError } from '../util.js'

export const MAX_OPS = 50, KEEP_VERSIONS = 50, MAX_TITLE = 200
/** A title that may come from a tainted turn, made safe to show the model: no angle brackets or line breaks, capped. Always present it as data. */
export const dataTitle = (t: string, max = 80) => t.replace(/[<>\u0000-\u001f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
export type Op = Record<string, unknown> & { op: string }
export interface VItem { id: string; agentId: string; version: number; createdAt: number; updatedAt: number; source?: string }
export interface VSpec {
  noun: string // 'canvas' | 'file' (error text)
  items: string; vers: string // collections
  body: string; title: string; titleOp: string // field names and the op that sets the title
  idKey: string // version row's back-reference
  maxBody: number
  readTool: string
  /** Further item fields each version also keeps, and a restore brings back with the body (genui: its `data`). */
  extra?: string[]
  /** Recomputes fields that depend on the body, for a restored item (genui: the plain-text fallback). `from`: the version it is restored to, when it is one. */
  derive?(item: any, from?: Record<string, unknown>): Record<string, unknown>
  /** Extra fields for the one-version GET (canvas: its format and compiled js). */
  versionOut?(v: Record<string, unknown>): Record<string, unknown>
  /** What `DELETE <base>/:id` does instead of removing for good (canvas: move to the Trash). False = no such item. */
  trash?(ctx: Ctx, id: string): boolean
  /** After an item is deleted (e.g. sweep what it referenced). */
  onRemove?(ctx: Ctx, id: string): void
  /** Runs before a restore writes (files: an uncommitted owner draft becomes its own version first). `version`: the one being restored, if a whole one is. Throw to refuse. */
  beforeRestore?(ctx: Ctx, id: string, version?: number): void
  /** Keep the items and their versions somewhere other than the Coll tables (files: folders on disk). */
  stores?: { items(ctx: Ctx): CollLike<any>; versions(ctx: Ctx): CollLike<any> }
}
/** What versioned needs of a store: the Coll surface. */
export type CollLike<T> = Pick<Coll<T & object>, 'get' | 'list' | 'put' | 'del' | 'delByAgent'>

export const DIFF_MAX_LINES = 400
export interface Hunk { t: ' ' | '+' | '-' | '...'; text: string }
/** Line diff a→b as hunks (2 lines of context, '...' between), capped at DIFF_MAX_LINES. Callers redact first. */
export function diffHunks(a: string, b: string): { hunks: Hunk[]; truncated: boolean } {
  const all = linePatch(a, b).split('\n').map((l): Hunk => (l === '...' ? { t: '...', text: '' } : /^[ +-]/.test(l) ? { t: l[0] as Hunk['t'], text: l.slice(1) } : { t: ' ', text: l }))
  return { hunks: all.slice(0, DIFF_MAX_LINES), truncated: all.length > DIFF_MAX_LINES }
}

/** Undoes the change prev→ver on top of `cur`, keeping later edits. Each changed region's "after" lines (anchored by their context) must appear exactly once in cur; null = cannot apply cleanly. */
export function revertChange(prev: string, ver: string, cur: string): string | null {
  if (cur === ver) return prev
  const out = linePatch(prev, ver).split('\n')
  if (out.some((l) => l !== '...' && !/^[ +-]/.test(l))) return null // too large to compare line by line
  const regions: { ctxB: string[]; add: string[]; del: string[]; ctxA: string[] }[] = []
  for (let i = 0; i < out.length;) {
    if (out[i]![0] === ' ' || out[i] === '...') { i++; continue }
    let j = i
    const r = { ctxB: [] as string[], add: [] as string[], del: [] as string[], ctxA: [] as string[] }
    for (let k = i - 1; k >= 0 && out[k]![0] === ' ' && r.ctxB.length < 2; k--) r.ctxB.unshift(out[k]!.slice(1))
    for (; j < out.length && (out[j]![0] === '+' || out[j]![0] === '-'); j++) (out[j]![0] === '+' ? r.add : r.del).push(out[j]!.slice(1))
    for (let k = j; k < out.length && out[k]![0] === ' ' && r.ctxA.length < 2; k++) r.ctxA.push(out[k]!.slice(1))
    regions.push(r)
    i = j
  }
  let lines = cur.split('\n')
  for (const r of regions) {
    const pat = [...r.ctxB, ...r.add, ...r.ctxA]
    if (!pat.length) return null
    const at: number[] = []
    for (let i = 0; i + pat.length <= lines.length; i++) if (pat.every((l, k) => lines[i + k] === l)) at.push(i)
    if (at.length !== 1) return null
    const s = at[0]! + r.ctxB.length
    lines = [...lines.slice(0, s), ...r.del, ...lines.slice(s + r.add.length)]
  }
  return lines.join('\n')
}

/** Whole-line match of `old` ignoring leading/trailing whitespace per line. Unique hit: `body` with `repl` swapped in (re-indented, CRLF kept). No hit: `line` of old's first line, if it occurs. */
function looseMatch(body: string, old: string, repl: string): { body?: string; line?: number } {
  const lines = body.split('\n')
  const ol = old.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
  const at: number[] = []
  for (let i = 0; i + ol.length <= lines.length; i++) if (ol.every((l, k) => l.trim() === lines[i + k]!.trim())) at.push(i)
  if (at.length !== 1) {
    const first = ol[0]!.trim()
    const j = first ? lines.findIndex((l) => l.trim() === first) : -1
    return at.length ? {} : { line: j < 0 ? undefined : j + 1 }
  }
  const i = at[0]!
  const lead = (l: string) => /^[ \t]*/.exec(l)![0]
  const want = lead(lines[i]!), had = lead(ol[0]!)
  const cr = lines[i]!.endsWith('\r') ? '\r' : ''
  const nl = repl.replace(/\r\n/g, '\n').replace(old.endsWith('\n') ? /\n$/ : /$^/, '').split('\n')
    .map((l) => (l.trim() && l.startsWith(had) ? want + l.slice(had.length) : l) + cr)
  lines.splice(i, ol.length, ...nl)
  return { body: lines.join('\n') }
}

/** Shared by canvas and files: versions, restore, atomic str_replace ops, stale-base handling, title cap. Both publish on the 'canvas' SSE channel (panel tabs match by id). */
export function versioned<T extends VItem>(s: VSpec) {
  type Row = { id: string; agentId: string; version: number; createdAt: number; author: 'agent' | 'owner'; [k: string]: unknown }
  const items = (ctx: Ctx): CollLike<T> => (s.stores ? s.stores.items(ctx) : ctx.store<T>(s.items))
  const versions = (ctx: Ctx): CollLike<Row> => (s.stores ? s.stores.versions(ctx) : ctx.store<Row>(s.vers))
  const N = s.noun[0]!.toUpperCase() + s.noun.slice(1)
  const rec = (x: T) => x as unknown as Record<string, string>

  const title200 = (t: unknown) => {
    const v = str(t, s.title)
    if (v.length > MAX_TITLE) throw new Error(`${s.title} is too long (max ${MAX_TITLE} chars)`)
    return v
  }
  const big = (b: string) => {
    if (Buffer.byteLength(b) > s.maxBody) throw new Error(`${s.body} is too large (max ${s.maxBody} bytes)`)
    return b
  }

  const validOps = ['str_replace', s.titleOp, 'replace_all']
  /** The `ops` tool param: a real item schema so the model sees the shape (no `required` beyond `op`, extra fields per tool). */
  // Open string-valued extras (old/new/title/body vary per tool) keep the tool non-strict; the model still sees `op` + its enum.
  const opsParam = () => ({
    type: 'array',
    items: { type: 'object', properties: { op: { type: 'string' } }, required: ['op'], additionalProperties: { type: 'string' } },
  })
  /** Common wrong shapes made right: `type` for `op`, nested {str_replace:{old,new}} / {replace_all:{text}|"text"}, and op inferred from the keys. */
  const normOp = (o: Op): Op => {
    if (!o || typeof o !== 'object' || Array.isArray(o) || typeof o.op === 'string') return o
    if (typeof o.type === 'string') { const { type, ...r } = o; return { ...r, op: type } }
    for (const k of validOps) {
      const v = o[k]
      if (v && typeof v === 'object' && !Array.isArray(v)) return { ...(v as object), op: k }
      if (typeof v === 'string' && k === 'replace_all') return { op: k, [s.body]: v }
    }
    const text = o.text ?? o.content
    if (o.old !== undefined && o.new !== undefined) return { ...o, op: 'str_replace' }
    if (o[s.body] !== undefined || text !== undefined) return { ...o, op: 'replace_all', [s.body]: o[s.body] ?? text }
    if (o[s.title] !== undefined) return { ...o, op: s.titleOp }
    return o
  }

  /** Atomic: returns the new state or throws, never a partial edit. */
  function applyOps(body: string, title: string, ops: Op[]): { body: string; title: string } {
    if (!Array.isArray(ops) || !ops.length) throw new Error('"ops" must be a non-empty array')
    if (ops.length > MAX_OPS) throw new Error(`At most ${MAX_OPS} ops per call (got ${ops.length})`)
    ops = ops.map(normOp)
    ops.forEach((o, i) => {
      if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error(`Op ${i + 1}: must be an object like {"op":"str_replace","old":"..","new":".."}`)
      if (o.op === 'str_replace') {
        const old = str(o.old, 'old')
        const n = old ? body.split(old).length - 1 : 0
        if (n === 0 && old) { // models drop indentation / CRLF: accept a line-trimmed match only when it is unique
          const hit = looseMatch(body, old, str(o.new, 'new'))
          if (hit.body !== undefined) { body = hit.body; return }
          if (hit.line) throw new Error(`Op ${i + 1}: "old" not found; its first line appears at line ${hit.line} but the lines after it differ. Re-read the ${s.noun}.`)
        }
        if (n !== 1) throw new Error(`Op ${i + 1}: "old" ${n ? `matches ${n} times` : 'not found'}; it must match exactly once. Add surrounding context or re-read the ${s.noun}.`)
        body = body.replace(old, () => str(o.new, 'new'))
      } else if (o.op === s.titleOp) title = title200(o[s.title])
      else if (o.op === 'replace_all') body = str(o[s.body], s.body)
      else throw new Error(`Op ${i + 1}: ${o.op === undefined ? 'missing "op"' : `unknown op "${o.op}"`}. Valid ops: ${validOps.join(', ')}. Shape: {"op":"str_replace","old":"..","new":".."}, {"op":"${s.titleOp}","${s.title}":".."}, {"op":"replace_all","${s.body}":".."}`)
    })
    return { body: big(body), title }
  }

  /** Bumps the version, stores the version row (id `${id}:${version}`, agentId = id), prunes, announces. */
  function write(ctx: Ctx, item: T, author: 'agent' | 'owner', label?: string): T {
    const now = Date.now()
    const r = rec(item)
    const next = ctx.db.transaction(() => {
      const n = items(ctx).put({ ...item, [s.title]: title200(r[s.title]), [s.body]: big(r[s.body]!), version: item.version + 1, updatedAt: now })
      const rn = rec(n)
      versions(ctx).put({ id: `${n.id}:${n.version}`, agentId: n.id, [s.idKey]: n.id, version: n.version, [s.body]: rn[s.body], [s.title]: rn[s.title], ...Object.fromEntries((s.extra ?? []).filter((k) => k in rn).map((k) => [k, (rn as Record<string, unknown>)[k]])), createdAt: now, author, ...(label ? { label } : {}) })
      for (const v of versions(ctx).list(n.id).slice(0, -KEEP_VERSIONS)) versions(ctx).del(v.id)
      return n
    })()
    ctx.hub.publish('canvas', { type: 'updated', id: next.id, version: next.version, by: author })
    return next
  }

  function restore(ctx: Ctx, id: string, version: number): T {
    s.beforeRestore?.(ctx, id, version)
    const c = items(ctx).get(id)
    if (!c) throw new Error(`No such ${s.noun}`)
    const v = versions(ctx).get(`${id}:${version}`)
    if (!v) throw new Error(`No such version ${version}`)
    const back = { ...c, [s.body]: v[s.body], [s.title]: v[s.title] } as Record<string, unknown>
    for (const k of s.extra ?? []) if (k in v) back[k] = v[k]; else delete back[k] // an older version without it had none
    return write(ctx, { ...(back as unknown as T), ...s.derive?.(back, v) }, 'owner', 'restore')
  }

  function remove(ctx: Ctx, id: string): boolean {
    if (!items(ctx).del(id)) return false
    versions(ctx).delByAgent(id)
    s.onRemove?.(ctx, id)
    ctx.hub.publish('canvas', { type: 'deleted', id })
    return true
  }

  /** Agent edit with the stale-base rule: a stale base only rebases pure unique str_replace ops. */
  function edit(cur: T, base: unknown, ops: Op[]): { body: string; title: string } {
    const r = rec(cur)
    if (typeof base !== 'number' || !Number.isInteger(base) || base < 1) throw new Error(`"baseVersion" must be a positive integer (the version from ${s.readTool})`)
    if (!Array.isArray(ops) || !ops.length) throw new Error('"ops" must be a non-empty array')
    ops = ops.map(normOp)
    const stale = `${N} is at version ${cur.version} (you sent ${base}). Call ${s.readTool} for the current ${s.body}, then retry.`
    if (base !== cur.version && !ops.every((o) => o?.op === 'str_replace')) throw new Error(stale)
    try {
      return applyOps(r[s.body]!, r[s.title]!, ops)
    } catch (e) {
      throw base !== cur.version ? new Error(stale) : e
    }
  }

  /** `<base>` = '/api/canvases' etc: versions, one version, restore, delete. */
  function routes(app: Hono, ctx: Ctx, base: string) {
    const get = (id: string) => items(ctx).get(id) ?? (() => { throw new HttpError(404, `No such ${s.noun}`) })()
    /** The agent's display name for an item's agent revisions (looked up now, so a rename shows). */
    const by = (it: T) => ctx.agents.get(it.agentId)?.name
    app.get(`${base}/:id/versions`, (c) => {
      const it = get(c.req.param('id'))
      return c.json(versions(ctx).list(it.id).map((v) => ({ version: v.version, createdAt: v.createdAt, author: v.author, ...(v.author === 'agent' && by(it) ? { by: by(it) } : {}), ...(v.label ? { label: v.label } : {}), [s.title]: v[s.title] })).reverse())
    })
    app.get(`${base}/:id/versions/:v/diff`, (c) => {
      const it = get(c.req.param('id'))
      const n = Number(c.req.param('v'))
      const v = versions(ctx).get(`${it.id}:${n}`)
      if (!v) throw new HttpError(404, 'No such version')
      const prev = n > 1 ? versions(ctx).get(`${it.id}:${n - 1}`) : undefined
      const { hunks, truncated } = diffHunks(redactSecrets(String(prev?.[s.body] ?? '')), redactSecrets(String(v[s.body] ?? ''))) // redact before diffing: a secret never reaches the response
      return c.json({ version: n, prev: n - 1, author: v.author, ...(v.author === 'agent' && by(it) ? { by: by(it) } : {}), createdAt: v.createdAt, ...(n > 1 && !prev ? { prevMissing: true } : {}), hunks, truncated })
    })
    app.get(`${base}/:id/versions/:v`, (c) => {
      const v = versions(ctx).get(`${get(c.req.param('id')).id}:${c.req.param('v')}`)
      if (!v) throw new HttpError(404, 'No such version')
      return c.json({ version: v.version, [s.body]: v[s.body], [s.title]: v[s.title], ...s.versionOut?.(v) })
    })
    app.post(`${base}/:id/restore`, async (c) => {
      const { version } = z.object({ version: z.number() }).parse(await c.req.json())
      const id = get(c.req.param('id')).id
      if (!versions(ctx).get(`${id}:${version}`)) throw new HttpError(404, 'No such version')
      return c.json(restore(ctx, id, version))
    })
    app.post(`${base}/:id/revert`, async (c) => {
      const { version } = z.object({ version: z.number().int().min(1) }).parse(await c.req.json())
      const id = get(c.req.param('id')).id
      s.beforeRestore?.(ctx, id)
      const cur = items(ctx).get(id)!
      const v = versions(ctx).get(`${id}:${version}`)
      if (!v) throw new HttpError(404, 'No such version')
      if (v.author !== 'agent') throw new HttpError(400, 'Only an agent change can be reverted')
      const prev = version > 1 ? versions(ctx).get(`${id}:${version - 1}`) : undefined
      if (version > 1 && !prev) throw new HttpError(409, 'The version before that change is no longer kept')
      const body = revertChange(String(prev?.[s.body] ?? ''), String(v[s.body]), rec(cur)[s.body]!) // raw bodies, never the redacted ones
      if (body === null) throw new HttpError(409, 'Later edits changed the same lines; restore a whole version instead')
      const back = { ...cur, [s.body]: body } as Record<string, unknown>
      return c.json(write(ctx, { ...(back as unknown as T), ...s.derive?.(back) }, 'owner', `revert v${version}`))
    })
    app.delete(`${base}/:id`, (c) => {
      if (!(s.trash ?? remove)(ctx, c.req.param('id'))) throw new HttpError(404, `No such ${s.noun}`)
      return c.json({ ok: true })
    })
  }

  return { items, versions, opsParam, applyOps, write, restore, remove, edit, routes }
}
