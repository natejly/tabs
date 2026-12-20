import type { Settings } from '@boathouse/protocol'

/** Records the server merges one level deep on PUT /api/settings (SettingsStore.put); every other key is replaced. */
const NESTED = ['budget', 'loop', 'context', 'crew', 'activity', 'autoReview', 'approvalModes', 'assistant', 'healthDigest', 'telemetry', 'usageSources', 'usageConfig'] as const

/** The optimistic local view of a patch: same merge as the server, so callers send only the keys they change. */
export function mergeSettingsPatch(cur: Settings, patch: Partial<Settings>): Settings {
  const next: Settings = { ...cur, ...patch }
  for (const k of NESTED) if (patch[k]) Object.assign(next, { [k]: { ...(cur[k] as object), ...(patch[k] as object) } })
  return next
}

/** Keep the current object when a server copy is identical (no re-render, no repaint). */
export const sameSettings = (cur: Settings, n: Settings): Settings => (JSON.stringify(n) === JSON.stringify(cur) ? cur : n)
