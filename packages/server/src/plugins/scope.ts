import { CORE_PLUGIN, type Capability } from '@boathouse/protocol'
import type { Ctx } from '../ctx.js'
import { log } from '../log.js'
import type { PluginManifest } from './types.js'

/**
 * Scoped Ctx for a plugin (docs/research/plugin-architecture-refactor-1102.md §4.3). WARN-ONLY and NOT WIRED into any live call path.
 *
 * Why not wired: ~30 modules key per-ctx state in `WeakMap<Ctx, ...>` (retrieval.ts, auth.ts, plugins/core/ctxindex.ts,
 * claude-code term/runner/merge, cursor/run.ts, codex/run.ts, ...; grep `WeakMap<Ctx`) and the kernel holds the raw ctx. A plugin handed a
 * different object identity would get a second, empty copy of that state (Stop all would miss live Claude Code / Cursor sessions).
 * Wiring needs each of those sites to key by `rawCtx(ctx)` first (follow-up); `rawCtx` is exported so that change is mechanical.
 *
 * Undeclared manifests (no `capabilities`) are not capability-scoped until Phase 6; safety-key and approvals warnings apply to all but `core`.
 */
export type Warn = (plugin: string, key: string, msg: string) => void

export const SETTINGS_SAFETY = ['halted', 'autonomy', 'autonomyOverride', 'approvalModes', 'toolPolicy', 'trustedDomains', 'autoReview', 'disabledPlugins', 'capabilities']
const AGENT_SAFETY = ['skipPermissions', 'allowTools', 'approvalModes']
/** Ctx member -> capability a plugin must declare to touch it. Kept tiny on purpose. */
const NEEDS: Record<string, Capability> = { bridge: 'host_shell', vault: 'vault:resolve' }

const seen = new Set<string>()
const defaultWarn: Warn = (plugin, key, msg) => {
  if (seen.has(`${plugin}\0${key}`)) return
  seen.add(`${plugin}\0${key}`)
  log.warn('scope', msg, { plugin, key })
}

const raw = new WeakMap<object, Ctx>() // scoped proxy -> real ctx
const cache = new WeakMap<Ctx, Map<string, Ctx>>()

/** The real ctx behind a scoped one; identity for a raw ctx. */
export const rawCtx = (c: Ctx): Ctx => raw.get(c) ?? c

/** Methods run against the real target, so class instances using `this` / private fields keep working. */
const bind = (t: object, k: string | symbol, v: unknown): unknown => (typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v)

/** Proxy `t` so that calling `method` with a patch touching one of `keys` warns, then calls straight through. */
function guard<T extends object>(t: T, method: string, keys: string[], onHit: (hit: string[]) => void): T {
  return new Proxy(t, {
    get(_, k) {
      const v = Reflect.get(t, k, t)
      if (k !== method || typeof v !== 'function') return bind(t, k, v)
      return (...a: unknown[]) => {
        const patch = method === 'put' ? a[0] : a[1]
        if (patch && typeof patch === 'object') {
          const hit = keys.filter((x) => x in patch)
          if (hit.length) onHit(hit)
        }
        return (v as (...x: unknown[]) => unknown).apply(t, a)
      }
    },
  })
}

export function scopeCtx(ctx: Ctx, m: PluginManifest, warn: Warn = defaultWarn): Ctx {
  if (m.id === CORE_PLUGIN) return ctx // kernel
  const real = rawCtx(ctx)
  let per = cache.get(real)
  if (!per) cache.set(real, (per = new Map()))
  const hit = per.get(m.id)
  if (hit) return hit
  const w = (key: string, msg: string) => warn(m.id, key, `plugin ${m.id}: ${msg}`)
  const members = new Map<string, unknown>()
  const member = (k: string): unknown => {
    if (members.has(k)) return members.get(k)
    const v = (real as unknown as Record<string, unknown>)[k]
    let out: unknown = v
    if (k === 'settings' && v) out = guard(v as object, 'put', SETTINGS_SAFETY, (h) => w(`settings.${h.join(',')}`, `settings.put touches safety key(s) ${h.join(', ')} (owner-only)`))
    else if (k === 'agents' && v) out = guard(v as object, 'update', AGENT_SAFETY, (h) => w(`agents.${h.join(',')}`, `agents.update touches safety key(s) ${h.join(', ')} (owner-only)`))
    members.set(k, out)
    return out
  }
  const p: Ctx = new Proxy(real, {
    get(_, k) {
      if (typeof k === 'symbol') return Reflect.get(real, k, real)
      if (k === 'approvals') w('approvals', 'ctx.approvals is kernel-only and will not be exposed to plugins')
      const need = NEEDS[k]
      if (need && m.capabilities && !m.capabilities.includes(need)) w(`cap.${k}`, `ctx.${k} needs the ${need} capability, which the manifest does not declare`)
      const v = member(k)
      return k === 'settings' || k === 'agents' ? v : bind(real, k, v)
    },
  })
  raw.set(p, real)
  per.set(m.id, p)
  return p
}
