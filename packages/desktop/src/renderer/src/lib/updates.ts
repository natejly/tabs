import type { DesktopUpdateStatus, ProviderUpdateRow, ProviderUpdateState } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { localeTag } from '../../../shared/i18n'

/** One line for the About page under "Check for updates". */
export function updateLine(s: DesktopUpdateStatus | null): string {
  if (!s) return 'Updates are handled by the Tabs app.'
  switch (s.phase) {
    case 'checking': return 'Checking…'
    case 'up-to-date': return 'Tabs is up to date.'
    case 'available': return `Tabs ${s.next ?? 'update'} is available.`
    case 'downloading': return `Downloading ${s.next ?? 'the update'}${s.percent !== undefined ? `, ${Math.round(s.percent)}%` : ''}…`
    case 'ready': return `Tabs ${s.next ?? 'update'} is ready. Restart to install it.`
    case 'manual': return s.manual === 'unpackaged' ? 'This is a development build; it does not update itself.' : s.manual === 'track' ? 'This prerelease build has nothing newer on the Stable track yet.' : 'No update feed is set up for this copy. Get new builds from the releases page.'
    case 'error': return `Could not check: ${s.error ?? 'unknown error'}`
    default: return s.checkedAt ? `Last checked ${new Date(s.checkedAt).toLocaleTimeString(localeTag())}.` : 'Not checked yet.'
  }
}

export interface Summary { show: boolean; app: boolean; /** CLIs Tabs can update. */ updatable: ProviderUpdateRow[]; /** Outdated CLIs Tabs does not own: a command to copy. */ skipped: ProviderUpdateRow[] }
/** What the sidebar Update button offers: the app's own update (available, downloading or ready) and the outdated coding CLIs. Shows when either has something. */
export function summarize(app: DesktopUpdateStatus | null, p: ProviderUpdateState | null): Summary {
  const a = !!app && (app.phase === 'available' || app.phase === 'downloading' || app.phase === 'ready')
  const out = (p?.rows ?? []).filter((r) => r.installed && r.outdated)
  const updatable = out.filter((r) => !r.manual), skipped = out.filter((r) => r.manual)
  return { show: a || updatable.length > 0, app: a, updatable, skipped }
}

export function useDesktopUpdate(): DesktopUpdateStatus | null {
  const [s, setS] = useState<DesktopUpdateStatus | null>(null)
  useEffect(() => {
    const u = window.desktop?.updates
    if (!u) return
    void u.status().then(setS).catch(() => {})
    return u.onStatus(setS)
  }, [])
  return s
}

/** The coding CLI state, refreshed on mount and every second while an install or update runs. `reload(true)` looks again at the registry. */
export function useProviderUpdates(enabled = true): { state: ProviderUpdateState | null; reload(force?: boolean): Promise<void>; set(s: ProviderUpdateState): void; error: string | null } {
  const [state, set] = useState<ProviderUpdateState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(async (force = false) => { try { set(await api.providerUpdates(force)); setError(null) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } }, [])
  useEffect(() => { if (enabled) void reload() }, [enabled, reload])
  const running = !!state?.job && !state.job.done
  useEffect(() => { if (!running) return; const t = setInterval(() => void reload(), 1000); return () => clearInterval(t) }, [running, reload])
  return { state, reload, set, error }
}
