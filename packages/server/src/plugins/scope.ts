import { CORE_PLUGIN, OWNER_AGENT_TRUST_FIELDS, OWNER_ASSISTANT_KEYS, OWNER_LOOP_KEYS, OWNER_SETTINGS_KEYS } from '@boathouse/protocol'
import type { Ctx } from '../ctx.js'
import { CtxWeakMap, RAW_CTX, rawCtx } from '../rawctx.js'
import type { PluginManifest } from './types.js'

/**
 * Scoped Ctx for a plugin (docs/research/plugin-architecture-refactor-1102.md §4.3). ENFORCED: a violation throws `PluginScopeError` (tests inject a handler to observe instead). Wired via the registry's per-manifest view (registry.ts) and the tool run sites.
 *
 * Per-ctx state is keyed via `CtxWeakMap`/`CtxWeakSet` (rawctx.ts), so a proxy shares it with the kernel's raw ctx. Members are read live on every get
 * (createCtx assigns some after boot); only the derived bound fn / guard is cached, keyed by the raw value's identity, so `s.store === s.store`.
 *
 * A manifest without `capabilities` declares none. Safety-key, approvals and capability rules apply to every plugin but `core`. `ctx.approvals` is kernel-only; plugins reach the gate through `ctx.gate` (gatectx.ts), which needs the 'gate' capability.
 */
export type Warn = (plugin: string, key: string, msg: string) => void

export class PluginScopeError extends Error {
  constructor(readonly plugin: string, readonly key: string, msg: string) { super(msg); this.name = 'PluginScopeError' }
}

/** Derived from the lists the HTTP layer refuses a paired device (protocol/ownerKeys.ts), so the two cannot drift. `capabilities` is stripped by the settings route itself. Nested owner keys (loop.*, assistant.danger/decide) are checked by `settingsHits`. */
export const SETTINGS_SAFETY: string[] = [...OWNER_SETTINGS_KEYS, 'capabilities']
export const AGENT_SAFETY: string[] = [...OWNER_AGENT_TRUST_FIELDS]

/** Every Settings write that can set a safety key: `put` takes a patch (the only patch, reset, import and restore path), `setHalted` lifts or sets Stop all. */
const SETTINGS_WRITES: Writes = { put: { at: 0 }, setHalted: { fixed: ['halted'] } }
/** Every Agents write that can set a safety key: update/create take a patch; setMode writes approvalModes and grantTool writes allowTools. (resetModes only restores the owner's own values, so it is not guarded.) */
const AGENT_WRITES: Writes = { update: { at: 1 }, create: { at: 0 }, setMode: { fixed: ['approvalModes'] }, grantTool: { fixed: ['allowTools'] } }
/** Kernel hooks on the Settings object: assigning them would unlock or mute the kernel's own checks. */
const KERNEL_SLOTS = ['lockedOn', 'onChange']

const has = (o: object, k: string): boolean => k in o
const nested = (patch: Record<string, unknown>, key: string, keys: readonly string[]): string[] => {
  const v = patch[key]
  return v && typeof v === 'object' ? keys.filter((k) => has(v, k)).map((k) => `${key}.${k}`) : []
}
const settingsHits = (p: Record<string, unknown>): string[] => [...SETTINGS_SAFETY.filter((k) => has(p, k)), ...nested(p, 'loop', OWNER_LOOP_KEYS), ...nested(p, 'assistant', OWNER_ASSISTANT_KEYS)]
const agentHits = (p: Record<string, unknown>): string[] => AGENT_SAFETY.filter((k) => has(p, k))

const defaultWarn: Warn = (plugin, key, msg) => { throw new PluginScopeError(plugin, key, msg) }

const cache = new CtxWeakMap<Map<string, Ctx>>()
export { rawCtx }

export type Memo = Map<string | symbol, { src: unknown; out: unknown }>
/** Derived value for `src`, rebuilt only when the live source identity changes. */
export const memo = (m: Memo, k: string | symbol, src: unknown, make: () => unknown): unknown => {
  const e = m.get(k)
  if (e && e.src === src) return e.out
  const out = make()
  m.set(k, { src, out })
  return out
}
/** Methods run against the real target, so class instances using `this` / private fields keep working. */
const bind = (m: Memo, t: object, k: string | symbol, v: unknown): unknown => (typeof v === 'function' ? memo(m, k, v, () => (v as (...a: unknown[]) => unknown).bind(t)) : v)

/** Proxy `t` so that calling a method in `writes` with a patch touching a safety key (per `hits`) warns, then calls straight through. The patch is read once into a copy and the call gets the copy, so a getter cannot show a clean key to the check and a safety key to the write. */
type Writes = Record<string, { at?: number; fixed?: string[] }>
const snapshot = (o: Record<string, unknown>): Record<string, unknown> => {
  const c = { ...o }
  for (const k of ['loop', 'assistant']) if (c[k] && typeof c[k] === 'object') c[k] = { ...(c[k] as object) }
  return c
}
function guard<T extends object>(t: T, writes: Writes, hits: (p: Record<string, unknown>) => string[], onHit: (hit: string[]) => void, slots: string[] = []): T {
  const m: Memo = new Map()
  return new Proxy(t, {
    get(_, k) {
      const v = Reflect.get(t, k, t)
      if (typeof k !== 'string' || !(k in writes) || typeof v !== 'function') return bind(m, t, k, v)
      return memo(m, k, v, () => (...a: unknown[]) => {
        const w = writes[k]
        let args = a
        if (w.fixed) onHit(w.fixed)
        else if (w.at !== undefined) {
          const raw = a[w.at]
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            const snap = snapshot(raw as Record<string, unknown>)
            const hit = hits(snap)
            if (hit.length) onHit(hit)
            args = a.slice(); args[w.at] = snap
          }
        }
        return (v as (...x: unknown[]) => unknown).apply(t, args)
      })
    },
    set(_, k, v) {
      if (typeof k === 'string' && slots.includes(k)) onHit([k])
      return Reflect.set(t, k, v, t)
    },
  })
}

/** Ctx for a tool owned by plugin `id`; raw when the owner is unknown (kernel tools). */
export const ownerCtx = (ctx: Ctx, id: string | undefined): Ctx => {
  const m = id ? ctx.plugins.get(id) : undefined
  return m ? scopeCtx(ctx, m) : ctx
}

export function scopeCtx(ctx: Ctx, m: PluginManifest, warn: Warn = defaultWarn): Ctx {
  if (m.id === CORE_PLUGIN) return ctx // kernel
  const real = rawCtx(ctx)
  let per = cache.get(real)
  if (!per) cache.set(real, (per = new Map()))
  const hit = per.get(m.id)
  if (hit) return hit
  const w = (key: string, msg: string) => warn(m.id, key, `plugin ${m.id}: ${msg}`)
  const derived: Memo = new Map()
  const member = (k: string): unknown => {
    const v = (real as unknown as Record<string, unknown>)[k]
    if (k === 'settings' && v) return memo(derived, k, v, () => guard(v as object, SETTINGS_WRITES, settingsHits, (h) => w(`settings.${h.join(',')}`, `settings write touches safety key(s) ${h.join(', ')} (owner-only)`), KERNEL_SLOTS))
    if (k === 'agents' && v) return memo(derived, k, v, () => guard(v as object, AGENT_WRITES, agentHits, (h) => w(`agents.${h.join(',')}`, `agents.write touches safety key(s) ${h.join(', ')} (owner-only)`)))
    // Without vault:resolve a plugin may only redact (scrubAll only ever adds safety); anything else on the hooks is the vault's.
    if (k === 'vault' && v && !m.capabilities?.includes('vault:resolve')) return memo(derived, k, v, () => new Proxy(v as object, {
      get(t, n) {
        if (n !== 'scrubAll') w(`cap.vault.${String(n)}`, `ctx.vault.${String(n)} needs the vault:resolve capability, which the manifest does not declare`)
        return bind(derived, t, `vault.${String(n)}`, Reflect.get(t, n, t))
      },
    }))
    return bind(derived, real, k, v)
  }
  const p: Ctx = new Proxy(real, {
    get(_, k) {
      if (k === RAW_CTX) return real
      if (typeof k === 'symbol') return Reflect.get(real, k, real)
      if (k === 'approvals') w('approvals', 'ctx.approvals is kernel-only')
      if (k === 'gate' && !m.capabilities?.includes('gate')) w('cap.gate', 'ctx.gate needs the gate capability, which the manifest does not declare')
      if (k === 'bridge' && !m.capabilities?.includes('host_shell')) w('cap.bridge', 'ctx.bridge needs the host_shell capability, which the manifest does not declare')
      return member(k)
    },
  })
  per.set(m.id, p)
  return p
}
