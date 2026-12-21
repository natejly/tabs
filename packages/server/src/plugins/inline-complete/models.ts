import type { ProviderInfo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { isCliChat, splitModel } from '../../providers/models.js'
import { customProvider } from '../../providers/registry.js'

export type Where = 'this computer' | 'your server' | 'hosted'
export type Speed = 'fast' | 'slow' | 'unsupported'
/** A stable id for the reason, so the desktop can translate it; `reason` is the short English line. */
export type ReasonKey = 'plan-cli' | 'attended-only' | 'no-client' | 'not-running' | 'unavailable'

export interface ModelRow {
  id: string
  label: string
  provider: string
  where: Where
  speed: Speed
  reason?: string
  reasonKey?: ReasonKey
  auto?: true
}

const REASONS: Record<Exclude<ReasonKey, 'unavailable'>, string> = {
  'plan-cli': 'A command-line program is started for every call, which is too slow for completions.',
  'attended-only': 'That app allows only attended use, so it cannot answer completions in the background.',
  'no-client': 'This model cannot be used for completions here.',
  'not-running': 'This computer is not running that model right now.',
}

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1\]?$|.*\.local$|.*\.lan$|.*\.ts\.net$|.*\.internal$)/i
/** Where the model runs, by where the Tabs server finds it. */
export function whereOf(p: Pick<ProviderInfo, 'id' | 'baseUrl' | 'custom'>, modelId: string): Where {
  if (splitModel(modelId).provider === 'local') return 'this computer'
  const base = p.baseUrl ?? customProvider(p.id)?.baseUrl
  if (p.custom || base) {
    try { return PRIVATE_HOST.test(new URL(base ?? '').hostname) ? 'your server' : 'hosted' } catch { return 'hosted' }
  }
  return 'hosted'
}

/** The rows of the model list, in registry order. Needs only `ctx.claude.canComplete`: a client without it cannot complete. */
export function buildRows(ctx: Ctx, providers: ProviderInfo[]): ModelRow[] {
  const can = (m: string): 'fast' | 'slow' | 'no' => ctx.claude.canComplete?.(m) ?? 'no'
  const out: ModelRow[] = []
  for (const p of providers) {
    for (const m of p.models) {
      if (!(p.connected || m.pays === 'plan')) continue
      const c = can(m.id)
      const base = { id: m.id, label: m.label, provider: p.name, where: whereOf(p, m.id) }
      if (c !== 'no') { out.push({ ...base, speed: c }); continue }
      const local = splitModel(m.id).provider === 'local'
      const reasonKey: ReasonKey = local ? 'not-running' : m.pays === 'plan' ? 'plan-cli' : isCliChat(splitModel(m.id).provider) ? 'attended-only' : 'no-client'
      out.push({ ...base, speed: 'unsupported', reason: REASONS[reasonKey as Exclude<ReasonKey, 'unavailable'>], reasonKey })
    }
    for (const m of p.unavailable ?? []) {
      const attended = isCliChat(splitModel(m.id).provider)
      out.push({ id: m.id, label: m.label, provider: p.name, where: whereOf(p, m.id), speed: 'unsupported', reasonKey: attended ? 'attended-only' : 'unavailable', reason: attended ? REASONS['attended-only'] : (m.unavailable ?? REASONS['no-client']) })
    }
  }
  return out
}

/** Auto: the first model that runs on this computer and answers fast. Never a slow model and never a hosted one. */
export const autoModel = (rows: ModelRow[]): ModelRow | undefined => rows.find((r) => r.where === 'this computer' && r.speed === 'fast')

/** The one-click offer: the first connected model that answers fast and is not local. Never used by a request on its own. */
export const suggestModel = (rows: ModelRow[]): ModelRow | undefined => rows.find((r) => r.speed === 'fast' && r.where !== 'this computer')

export interface Chosen { model?: string; auto: boolean; row?: ModelRow }
/** The owner's pick when it is in the list, else Auto. A picked model the clients cannot complete on gives nothing (it is not swapped for Auto). */
export function chooseModel(rows: ModelRow[], setting: unknown): Chosen {
  const want = typeof setting === 'string' ? setting.trim() : ''
  const picked = want ? rows.find((r) => r.id === want) : undefined
  if (picked) return picked.speed === 'unsupported' ? { auto: false, row: picked } : { model: picked.id, auto: false, row: picked }
  const a = autoModel(rows)
  return a ? { model: a.id, auto: true, row: a } : { auto: true }
}
