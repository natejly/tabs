export type DriverId = 'claude' | 'codex' | 'cursor' | 'grok' | 'antigravity'
export type Level = 'ok' | 'limited' | 'unsupported' | 'incompatible'
export interface DriverRule { name: string; min: string; testedThrough: string; broken: { from: string; to: string; note?: string }[] }
export interface ModelRule { driver: DriverId; match: string; minCli: string }
export interface Manifest { version: 1; updated: string; drivers: Partial<Record<DriverId, DriverRule>>; models: ModelRule[] }
export interface Advisory { level: Level; message?: string }

/** Numbers of a version ("codex-cli 0.164.0", "2.1.5 (Claude Code)", "2026.01.01-abc"): the first dotted run. */
export const parseVersion = (s: string | undefined): number[] | undefined => {
  const m = /\d+(?:\.\d+)+/.exec(s ?? '')
  return m ? m[0].split('.').map(Number) : undefined
}
/** -1, 0 or 1; a missing part counts as 0. */
export function cmp(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d < 0 ? -1 : 1 }
  return 0
}
const v = (s: string): number[] => parseVersion(s) ?? [0]

/** What the installed CLI means for a driver: Unsupported below the minimum, Incompatible inside a known-broken range, Limited above what was tested. */
export function advisory(m: Manifest, driver: DriverId, installed: string | undefined): Advisory {
  const rule = m.drivers[driver], cur = parseVersion(installed)
  if (!rule || !cur) return { level: 'ok' }
  if (cmp(cur, v(rule.min)) < 0) return { level: 'unsupported', message: `${rule.name} ${rule.min} or newer is needed. Update it.` }
  const bad = rule.broken.find((r) => cmp(cur, v(r.from)) >= 0 && cmp(cur, v(r.to)) <= 0)
  if (bad) return { level: 'incompatible', message: bad.note ?? `${rule.name} ${bad.from} to ${bad.to} does not work with Tabs. Update or roll back.` }
  if (cmp(cur, v(rule.testedThrough)) > 0) return { level: 'limited', message: `This ${rule.name} is newer than the versions Tabs was tested with. Most things should work.` }
  return { level: 'ok' }
}

/** Models whose entry needs a newer CLI than the installed one, with the version they need. */
export function updateRequired(m: Manifest, driver: DriverId, installed: string | undefined): { match: string; minCli: string }[] {
  const cur = parseVersion(installed)
  if (!cur) return []
  return m.models.filter((r) => r.driver === driver && cmp(cur, v(r.minCli)) < 0).map((r) => ({ match: r.match, minCli: r.minCli }))
}

/** Checks the shape of a manifest read from disk or the network; anything else is dropped so a bad refresh never replaces the bundled one. */
export function asManifest(x: unknown): Manifest | undefined {
  const o = x as Partial<Manifest> | null
  if (!o || o.version !== 1 || typeof o.drivers !== 'object' || !o.drivers || !Array.isArray(o.models)) return undefined
  const vs = (s: unknown): s is string => typeof s === 'string' && !!parseVersion(s)
  const drivers: Manifest['drivers'] = {}
  for (const [id, r] of Object.entries(o.drivers)) {
    if (!['claude', 'codex', 'cursor', 'grok'].includes(id)) continue
    const d = r as Partial<DriverRule>
    if (!vs(d.min) || !vs(d.testedThrough) || !Array.isArray(d.broken) || !d.broken.every((b) => vs(b?.from) && vs(b?.to))) return undefined
    drivers[id as DriverId] = { name: String(d.name ?? id).slice(0, 40), min: d.min, testedThrough: d.testedThrough, broken: d.broken }
  }
  const models = o.models.filter((r): r is ModelRule => !!r && ['claude', 'codex', 'cursor', 'grok'].includes(r.driver) && typeof r.match === 'string' && vs(r.minCli))
  return { version: 1, updated: String(o.updated ?? ''), drivers, models }
}
