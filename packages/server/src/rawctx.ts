import type { Ctx } from './ctx.js'

/** Scoped (plugin) ctx proxies answer this symbol with the real ctx. */
export const RAW_CTX = Symbol('boathouse.rawCtx')

/** The real ctx behind a scoped one; identity for a raw ctx. */
export const rawCtx = (c: Ctx): Ctx => (c as unknown as Record<symbol, Ctx | undefined>)?.[RAW_CTX] ?? c

// Per-ctx state must key on the raw ctx so a proxied plugin ctx shares kernel state instead of getting an empty copy.
export class CtxWeakMap<V> extends WeakMap<Ctx, V> {
  override get(k: Ctx) { return super.get(rawCtx(k)) }
  override set(k: Ctx, v: V) { return super.set(rawCtx(k), v) }
  override has(k: Ctx) { return super.has(rawCtx(k)) }
  override delete(k: Ctx) { return super.delete(rawCtx(k)) }
}

export class CtxWeakSet extends WeakSet<Ctx> {
  override add(k: Ctx) { return super.add(rawCtx(k)) }
  override has(k: Ctx) { return super.has(rawCtx(k)) }
  override delete(k: Ctx) { return super.delete(rawCtx(k)) }
}
