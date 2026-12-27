import crypto from 'node:crypto'
import os from 'node:os'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { rememberSecret } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { client, CloudError, type Cloud } from './client.js'

/** The plugin's one collection: the connection, the switches, and what has been sent or seen. */
export const COLL = 'cloudsync'
export type Row = { id: string } & Record<string, unknown>
export const rows = (ctx: Ctx) => ctx.store<Row>(COLL)
export const getRow = <T>(ctx: Ctx, id: string): T | undefined => rows(ctx).get(id) as T | undefined
export const putRow = (ctx: Ctx, id: string, v: object): void => void rows(ctx).put({ ...v, id })
export const rowsOf = <T>(ctx: Ctx, prefix: string): (T & { id: string })[] => rows(ctx).list().filter((r) => r.id.startsWith(prefix)) as unknown as (T & { id: string })[]

/** Stays through a disconnect, so this computer keeps knowing which cloud items are its own. */
export function device(ctx: Ctx): { id: string; name: string } {
  let id = getRow<{ device: string }>(ctx, 'device')?.device
  if (!id) putRow(ctx, 'device', { device: (id = crypto.randomBytes(12).toString('hex')) })
  return { id, name: os.hostname().replace(/\.local$/, '').slice(0, 80) || 'Computer' }
}

export interface Conn { url: string; email: string; token: string; key: string }
export const conn = (ctx: Ctx): Conn | undefined => getRow<Conn>(ctx, 'conn')
export const saveConn = (ctx: Ctx, url: string, email: string, token: string, key: Buffer): void => {
  const hex = key.toString('hex')
  rememberSecret(token); rememberSecret(hex)
  putRow(ctx, 'conn', { url, email, token: seal(ctx.cfg.dataRoot, token), key: seal(ctx.cfg.dataRoot, hex) })
}

export interface Note { lastAt?: number; error?: string }
export const note = (ctx: Ctx, part: 'sessions' | 'backup'): Note => getRow<Note>(ctx, `status:${part}`) ?? {}
export const setNote = (ctx: Ctx, part: 'sessions' | 'backup', n: Note): void => putRow(ctx, `status:${part}`, n)

/** Bumped by disconnect, erase and Stop all: work already under way sees it and stops before its next write. */
const gens = new CtxWeakMap<number>()
export const genOf = (ctx: Ctx): number => gens.get(ctx) ?? 0
export const stopWork = (ctx: Ctx): void => void gens.set(ctx, genOf(ctx) + 1)

export interface Live { cloud: Cloud; key: Buffer; url: string; gen: number; /** False once disconnected or stopped. */ ok(): boolean }
/** The open connection, or undefined. A saved secret that will not open (secrets.key replaced) reads as signed out. */
export function live(ctx: Ctx): Live | undefined {
  const c = conn(ctx)
  if (!c) return undefined
  let token: string, hex: string
  try { token = open(ctx.cfg.dataRoot, c.token); hex = open(ctx.cfg.dataRoot, c.key) } catch { return undefined }
  rememberSecret(token); rememberSecret(hex)
  const gen = genOf(ctx)
  return { cloud: client(c.url, token), key: Buffer.from(hex, 'hex'), url: c.url, gen, ok: () => genOf(ctx) === gen && conn(ctx)?.token === c.token }
}

/** A revoked computer drops its token, keeping the reason on screen. */
export function signedOut(ctx: Ctx, l: Live, e: unknown): void {
  if (!(e instanceof CloudError && e.upstream === 401) || !l.ok()) return
  rows(ctx).del('conn')
  setNote(ctx, 'sessions', { ...note(ctx, 'sessions'), error: e.message })
  stopWork(ctx)
}

/** One at a time per server: the next waits for the one before, whether it failed or not. */
export function queue(): { <T>(ctx: Ctx, f: () => Promise<T>): Promise<T>; busy(ctx: Ctx): boolean } {
  const tail = new CtxWeakMap<Promise<unknown>>()
  const n = new CtxWeakMap<number>()
  return Object.assign(<T>(ctx: Ctx, f: () => Promise<T>): Promise<T> => {
    n.set(ctx, (n.get(ctx) ?? 0) + 1)
    const p = (tail.get(ctx) ?? Promise.resolve()).then(f).finally(() => n.set(ctx, n.get(ctx)! - 1))
    tail.set(ctx, p.catch(() => {}))
    return p
  }, { busy: (ctx: Ctx) => !!n.get(ctx) })
}
