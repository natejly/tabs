import { CORE_PLUGIN } from '@boathouse/protocol'
import type { Ctx } from '../ctx.js'
import { CtxWeakMap, RAW_CTX, rawCtx } from '../rawctx.js'
import type { PluginManifest } from './types.js'

/**
 * Scoped Ctx for a plugin (docs/research/plugin-architecture-refactor-1102.md §4.3). ENFORCED: a violation throws `PluginScopeError` (tests inject a handler to observe instead). Wired via the registry's per-manifest view (registry.ts) and the tool run sites.
 *
 * Per-ctx state is keyed via `CtxWeakMap`/`CtxWeakSet` (rawctx.ts), so a proxy shares it with the kernel's raw ctx. Members are read live on every get
 * (createCtx assigns some after boot); only the derived bound fn / guard is cached, keyed by the raw value's identity, so `s.store === s.store`.
 *
 * A manifest without `capabilities` declares none. Safety-key, approvals and capability rules apply to every plugin but `core`.
 */
export type Warn = (plugin: string, key: string, msg: string) => void

export class PluginScopeError extends Error {
  constructor(readonly plugin: string, readonly key: string, msg: string) { super(msg); this.name = 'PluginScopeError' }
}

/**
 * Built-ins allowed to read `ctx.approvals`. Derived from the plugin import closure (contract.test.ts (e)): the direct users are claude-code,
 * agents (exchange gate), chromectl (decisions-browser gate) and vault; the rest import those modules and run them with their own scoped ctx.
 * A TEMPORARY built-in list: moving off `ctx.approvals` needs a feature refactor, tracked as an open question. `core` is the kernel (raw ctx).
 */
export const APPROVALS_PLUGINS: ReadonlySet<string> = new Set(['claude-code', 'agents', 'chromectl', 'vault', 'mac', 'onboarding', 'crew', 'codex', 'coding', 'health', 'recovery'])

export const SETTINGS_SAFETY = ['halted', 'autonomy', 'autonomyOverride', 'approvalModes', 'toolPolicy', 'trustedDomains', 'autoReview', 'disabledPlugins', 'capabilities', 'agentBox']
export const AGENT_SAFETY = ['skipPermissions', 'allowTools', 'approvalModes', 'agentBox']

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
      if (k === 'approvals' && !APPROVALS_PLUGINS.has(m.id)) w('approvals', 'ctx.approvals is kernel-only')
      if (k === 'bridge' && !m.capabilities?.includes('host_shell')) w('cap.bridge', 'ctx.bridge needs the host_shell capability, which the manifest does not declare')
      return member(k)
    },
  })
  per.set(m.id, p)
  return p
}
