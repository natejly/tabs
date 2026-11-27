import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { HealthDigestSettings, InboxPublish } from '@boathouse/protocol'

const SURFACE_LABEL: Record<string, string> = { server: 'server', loop: 'chat turns', wake: 'background wakes', send: 'sends', push: 'phone pushes', job: 'jobs', http: 'requests', renderer: 'app window', main: 'app', process: 'crashes', client: 'app' }

/** Pure: the day's digest item, or null when it is off or the failures are below the threshold. The per-day id makes a second run replace the first. */
export function digestItem(s: { bySurface: Record<string, number>; byLevel: Record<string, number> }, cfg: HealthDigestSettings, agentId: string, now = new Date()): InboxPublish | null {
  if (!cfg.enabled) return null
  const n = (s.byLevel.loud ?? 0) + (s.byLevel.soft ?? 0)
  if (n < cfg.threshold) return null
  const parts = Object.entries(s.bySurface).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${SURFACE_LABEL[k] ?? k}`)
  return { id: `health:digest:${now.toISOString().slice(0, 10)}`, pluginId: 'health', agentId, kind: 'info', title: `${n} things went wrong in the last 24 hours`, summary: `${parts.join(', ')}. Details in ${SETTINGS_PATHS.recentErrors}.`, actionable: false, href: 'settings:advanced/server' }
}
