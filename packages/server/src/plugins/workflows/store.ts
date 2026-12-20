import type { WorkflowStoreRow } from '@boathouse/protocol'
import type { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'

// The durable key-value store every workflow shares (P83). One row per key in `workflow_store`; values are JSON.
export type Opt<T> = { _tag: 'Some'; value: T } | { _tag: 'None' }
export const some = <T>(value: T): Opt<T> => ({ _tag: 'Some', value })
export const none: Opt<never> = { _tag: 'None' }

interface Row { id: string; value: unknown; at: number }
export const storeLimits = { maxKeys: 5000, maxBytes: 100_000 }
const KEY = /^[^\n\r]{1,200}$/

export interface StoreEntry<T = unknown> {
  get(): Opt<T>
  set(value: T): void
  delete(): boolean
  /** Atomic read-modify-write; returning `undefined` deletes the key. */
  update(fn: (current: Opt<T>) => T | undefined): Opt<T>
}
export interface WorkflowStore {
  get(key: string): Opt<unknown>
  set(key: string, value: unknown): void
  delete(key: string): boolean
  update(key: string, fn: (current: Opt<unknown>) => unknown): Opt<unknown>
  /** Every row whose key starts with `prefix`, in key order. With a schema, a row that does not fit it fails the call. */
  entries<T = unknown>(prefix?: string, schema?: z.ZodType<T>): Array<{ key: string; value: T }>
  /** Runs `fn` as one unit: if it throws, none of its writes stay. `fn` must be synchronous. */
  transaction<T>(fn: (tx: WorkflowStore) => T): T
  entry<T = unknown>(key: string, schema?: z.ZodType<T>): StoreEntry<T>
}

const cleanKey = (k: unknown): string => {
  if (typeof k !== 'string' || !KEY.test(k)) throw new HttpError(400, 'A store key is 1 to 200 characters with no line breaks.')
  return k
}

/** `check` runs before every call: the workflow API uses it to refuse store calls outside a step. */
export function makeStore(ctx: Ctx, check: () => void = () => {}): WorkflowStore {
  const rows = () => ctx.store<Row>('workflow_store')
  const read = (key: string): Opt<unknown> => { const r = rows().get(key); return r ? some(r.value) : none }
  const write = (key: string, value: unknown): void => {
    const body = JSON.stringify(value === undefined ? null : value)
    if (body.length > storeLimits.maxBytes) throw new HttpError(400, `A store value is at most ${storeLimits.maxBytes} bytes of JSON.`)
    if (!rows().get(key) && (ctx.db.prepare('SELECT COUNT(*) AS n FROM workflow_store').get() as { n: number }).n >= storeLimits.maxKeys) throw new HttpError(409, `The store holds at most ${storeLimits.maxKeys} keys.`)
    rows().put({ id: key, value: JSON.parse(body), at: Date.now() })
  }
  const self: WorkflowStore = {
    get: (k) => { check(); return read(cleanKey(k)) },
    set: (k, v) => { check(); write(cleanKey(k), v) },
    delete: (k) => { check(); return rows().del(cleanKey(k)) },
    update(k, fn) {
      check()
      const key = cleanKey(k)
      return ctx.db.transaction(() => {
        const next = fn(read(key))
        if ((next as unknown) instanceof Promise) throw new Error('store.update takes a synchronous function.')
        if (next === undefined) { rows().del(key); return none }
        write(key, next)
        return some(JSON.parse(JSON.stringify(next)) as unknown)
      })()
    },
    entries(prefix = '', schema) {
      check()
      const rs = ctx.db.prepare('SELECT data FROM workflow_store WHERE substr(id,1,?)=? ORDER BY id').all(prefix.length, prefix) as { data: string }[]
      return rs.map((r) => {
        const row = JSON.parse(r.data) as Row
        if (!schema) return { key: row.id, value: row.value as never }
        const p = schema.safeParse(row.value)
        if (!p.success) throw new Error(`Store key "${row.id}" does not fit the schema: ${p.error.issues[0]?.message ?? 'invalid'}`)
        return { key: row.id, value: p.data }
      })
    },
    transaction(fn) {
      check()
      return ctx.db.transaction(() => {
        const r = fn(self)
        if ((r as unknown) instanceof Promise) throw new Error('store.transaction takes a synchronous function.')
        return r
      })()
    },
    entry<T>(k: string, schema?: z.ZodType<T>): StoreEntry<T> {
      const key = cleanKey(k)
      const fit = (v: unknown): T => { if (!schema) return v as T; const p = schema.safeParse(v); if (!p.success) throw new Error(`Store key "${key}" does not fit the schema: ${p.error.issues[0]?.message ?? 'invalid'}`); return p.data }
      return {
        get: () => { const r = self.get(key); return r._tag === 'Some' ? some(fit(r.value)) : none },
        set: (v) => self.set(key, fit(v)),
        delete: () => self.delete(key),
        update: (fn) => self.update(key, (cur) => { const next = fn(cur._tag === 'Some' ? some(fit(cur.value)) : none); return next === undefined ? undefined : fit(next) }) as Opt<T>,
      }
    },
  }
  return self
}

/** What the owner API and the Bot tool show. */
export const rowsOf = (ctx: Ctx, prefix = ''): WorkflowStoreRow[] => makeStore(ctx).entries(prefix).map((e) => ({ key: e.key, value: e.value, at: (ctx.store<Row>('workflow_store').get(e.key)?.at ?? 0) }))
