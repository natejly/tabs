import { AGENT_OWNER_FIELDS, CORE_PLUGIN, SETTINGS_OWNER_FIELDS, SETTINGS_OWNER_SUBFIELDS, SETTINGS_PLUGIN_ALLOW } from '@boathouse/protocol'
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

// One list per surface, shared with http.ts (the paired-device refusals) through @boathouse/protocol so the two cannot drift.
export const SETTINGS_SAFETY: string[] = [...SETTINGS_OWNER_FIELDS]
export const AGENT_SAFETY: string[] = [...AGENT_OWNER_FIELDS]

/** Every Agents write that can set a safety key: update/create take a patch; setMode writes approvalModes and grantTool writes allowTools. (resetModes only restores the owner's own values, so it is not guarded.) */
const AGENT_WRITES: PatchOf = { update: (a) => a[1], create: (a) => a[0], setMode: () => ({ approvalModes: 1 }), grantTool: () => ({ allowTools: 1 }) }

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

/** Proxy `t` so that calling a method in `patchOf` with a patch touching one of `keys` warns, then calls straight through. `patchOf` picks the patch out of the call's arguments. */
type PatchOf = Record<string, (a: unknown[]) => unknown>
function guard<T extends object>(t: T, patchOf: PatchOf, keys: string[], onHit: (hit: string[]) => void, subkeys: readonly string[] = [], allow: readonly string[] = []): T {
  const m: Memo = new Map()
  return new Proxy(t, {
    get(_, k) {
      const v = Reflect.get(t, k, t)
      if (typeof k !== 'string' || !(k in patchOf) || typeof v !== 'function') return bind(m, t, k, v)
      return memo(m, k, v, () => (...a: unknown[]) => {
        const patch = patchOf[k](a)
        if (patch && typeof patch === 'object') {
          const p = patch as Record<string, unknown>
          const hit = [...keys.filter((x) => x in p && !allow.includes(x)), ...subkeys.filter((x) => { const [a, b] = x.split('.'); const n = p[a]; return !!n && typeof n === 'object' && b in n })]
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
    if (k === 'settings' && v) return memo(derived, k, v, () => guard(v as object, { put: (a) => a[0] }, SETTINGS_SAFETY, (h) => w(`settings.${h.join(',')}`, `settings.put touches safety key(s) ${h.join(', ')} (owner-only)`), SETTINGS_OWNER_SUBFIELDS, SETTINGS_PLUGIN_ALLOW[m.id] ?? []))
    if (k === 'agents' && v) return memo(derived, k, v, () => guard(v as object, AGENT_WRITES, AGENT_SAFETY, (h) => w(`agents.${h.join(',')}`, `agents.write touches safety key(s) ${h.join(', ')} (owner-only)`)))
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
