import { CORE_PLUGIN, type Capability } from '@boathouse/protocol'
import type { Ctx } from '../ctx.js'
import { log } from '../log.js'
import { CtxWeakMap, RAW_CTX, rawCtx } from '../rawctx.js'
import type { PluginManifest } from './types.js'

/**
 * Scoped Ctx for a plugin (docs/research/plugin-architecture-refactor-1102.md §4.3). WARN-ONLY: wired via the registry's per-manifest view (registry.ts) and the tool run sites.
 *
 * Per-ctx state is keyed via `CtxWeakMap`/`CtxWeakSet` (rawctx.ts), so a proxy shares it with the kernel's raw ctx. Members are read live on every get
 * (createCtx assigns some after boot); only the derived bound fn / guard is cached, keyed by the raw value's identity, so `s.store === s.store`.
 *
 * Undeclared manifests (no `capabilities`) are not capability-scoped until Phase 6; safety-key and approvals warnings apply to all but `core`.
 */
export type Warn = (plugin: string, key: string, msg: string) => void

export const SETTINGS_SAFETY = ['halted', 'autonomy', 'autonomyOverride', 'approvalModes', 'toolPolicy', 'trustedDomains', 'autoReview', 'disabledPlugins', 'capabilities', 'agentBox']
const AGENT_SAFETY = ['skipPermissions', 'allowTools', 'approvalModes', 'agentBox']
/** Ctx member -> capability a plugin must declare to touch it. Kept tiny on purpose. */
const NEEDS: Record<string, Capability> = { bridge: 'host_shell', vault: 'vault:resolve' }

const seen = new Set<string>()
const defaultWarn: Warn = (plugin, key, msg) => {
  if (seen.has(`${plugin}\0${key}`)) return
  seen.add(`${plugin}\0${key}`)
  log.warn('scope', msg, { plugin, key })
}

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

/** Proxy `t` so that calling `method` with a patch touching one of `keys` warns, then calls straight through. */
function guard<T extends object>(t: T, method: string, keys: string[], onHit: (hit: string[]) => void): T {
  const m: Memo = new Map()
  return new Proxy(t, {
    get(_, k) {
      const v = Reflect.get(t, k, t)
      if (k !== method || typeof v !== 'function') return bind(m, t, k, v)
      return memo(m, k, v, () => (...a: unknown[]) => {
        const patch = method === 'put' ? a[0] : a[1]
        if (patch && typeof patch === 'object') {
          const hit = keys.filter((x) => x in patch)
          if (hit.length) onHit(hit)
        }
        return (v as (...x: unknown[]) => unknown).apply(t, a)
      })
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
    if (k === 'settings' && v) return memo(derived, k, v, () => guard(v as object, 'put', SETTINGS_SAFETY, (h) => w(`settings.${h.join(',')}`, `settings.put touches safety key(s) ${h.join(', ')} (owner-only)`)))
    if (k === 'agents' && v) return memo(derived, k, v, () => guard(v as object, 'update', AGENT_SAFETY, (h) => w(`agents.${h.join(',')}`, `agents.update touches safety key(s) ${h.join(', ')} (owner-only)`)))
    return bind(derived, real, k, v)
  }
  const p: Ctx = new Proxy(real, {
    get(_, k) {
      if (k === RAW_CTX) return real
      if (typeof k === 'symbol') return Reflect.get(real, k, real)
      if (k === 'approvals') w('approvals', 'ctx.approvals is kernel-only and will not be exposed to plugins')
      const need = NEEDS[k]
      if (need && m.capabilities && !m.capabilities.includes(need)) w(`cap.${k}`, `ctx.${k} needs the ${need} capability, which the manifest does not declare`)
      return member(k)
    },
  })
  per.set(m.id, p)
  return p
}
