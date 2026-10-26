import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../ctx.js'
import type { Coll } from '../db.js'
import { str } from '../tools/types.js'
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
  /** Recomputes fields that depend on the body, for a restored item (genui: the plain-text fallback). */
  derive?(item: any): Record<string, unknown>
  /** Extra fields for the one-version GET (canvas: its format and compiled js). */
  versionOut?(v: Record<string, unknown>): Record<string, unknown>
  /** After an item is deleted (e.g. sweep what it referenced). */
  onRemove?(ctx: Ctx, id: string): void
  /** Keep the items and their versions somewhere other than the Coll tables (files: folders on disk). */
  /** Runs before a restore writes (files: an uncommitted owner draft becomes its own version first). */
  beforeRestore?(ctx: Ctx, id: string): void
  stores?: { items(ctx: Ctx): CollLike<any>; versions(ctx: Ctx): CollLike<any> }
}
/** What versioned needs of a store: the Coll surface. */
export type CollLike<T> = Pick<Coll<T & object>, 'get' | 'list' | 'put' | 'del' | 'delByAgent'>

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

  /** Atomic: returns the new state or throws, never a partial edit. */
  function applyOps(body: string, title: string, ops: Op[]): { body: string; title: string } {
    if (!Array.isArray(ops) || !ops.length) throw new Error('"ops" must be a non-empty array')
    if (ops.length > MAX_OPS) throw new Error(`At most ${MAX_OPS} ops per call (got ${ops.length})`)
    ops.forEach((o, i) => {
      if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error(`Op ${i + 1}: must be an object like {"op":"str_replace","old":"..","new":".."}`)
      if (o.op === 'str_replace') {
        const old = str(o.old, 'old')
        const n = old ? body.split(old).length - 1 : 0
        if (n !== 1) throw new Error(`Op ${i + 1}: "old" ${n ? `matches ${n} times` : 'not found'}; it must match exactly once. Add surrounding context or re-read the ${s.noun}.`)
        body = body.replace(old, () => str(o.new, 'new'))
      } else if (o.op === s.titleOp) title = title200(o[s.title])
      else if (o.op === 'replace_all') body = str(o[s.body], s.body)
      else throw new Error(`Op ${i + 1}: unknown op "${o.op}"`)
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
    ctx.hub.publish('canvas', { type: 'updated', id: next.id, version: next.version })
    return next
  }

  function restore(ctx: Ctx, id: string, version: number): T {
    s.beforeRestore?.(ctx, id)
    const c = items(ctx).get(id)
    if (!c) throw new Error(`No such ${s.noun}`)
    const v = versions(ctx).get(`${id}:${version}`)
    if (!v) throw new Error(`No such version ${version}`)
    const back = { ...c, [s.body]: v[s.body], [s.title]: v[s.title] } as Record<string, unknown>
    for (const k of s.extra ?? []) if (k in v) back[k] = v[k]; else delete back[k] // an older version without it had none
    return write(ctx, { ...(back as unknown as T), ...s.derive?.(back) }, 'owner', 'restore')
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
    app.get(`${base}/:id/versions`, (c) =>
      c.json(versions(ctx).list(get(c.req.param('id')).id).map((v) => ({ version: v.version, createdAt: v.createdAt, author: v.author, ...(v.label ? { label: v.label } : {}), [s.title]: v[s.title] })).reverse()))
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
    app.delete(`${base}/:id`, (c) => {
      if (!remove(ctx, c.req.param('id'))) throw new HttpError(404, `No such ${s.noun}`)
      return c.json({ ok: true })
    })
  }

  return { items, versions, applyOps, write, restore, remove, edit, routes }
}
