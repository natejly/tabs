import type { DesktopUpdateStatus, ProviderUpdateRow, ProviderUpdateState } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, req } from '../api'
import { outdated, type SshEnvView } from '../plugins/sshenv/ssh'
import { localeTag, t } from '../../../shared/i18n'
import { clock } from './timeFormat'

/** One line for the About page under "Check for updates". */
export function updateLine(s: DesktopUpdateStatus | null): string {
  if (!s) return t('Updates are handled by the Tabs app.')
  switch (s.phase) {
    case 'checking': return t('Checking…')
    case 'up-to-date': return t('Tabs is up to date.')
    case 'available': return t('Tabs {version} is available.', { version: s.next ?? t('update') })
    case 'downloading': return s.percent !== undefined ? t('Downloading {version}, {percent}%…', { version: s.next ?? t('the update'), percent: Math.round(s.percent) }) : t('Downloading {version}…', { version: s.next ?? t('the update') })
    case 'ready': return t('Tabs {version} is ready. Restart to install it.', { version: s.next ?? t('update') })
    case 'manual': return s.manual === 'linux' ? (s.next ? t('A newer build is available. To get it, run this in a terminal: {how}', { how: s.how ?? '' }) : t('This copy updates from its source folder: run {how} in a terminal.', { how: s.how ?? '' })) : s.manual === 'unpackaged' ? t('This is a development build; it does not update itself.') : s.manual === 'track' ? t('This prerelease build has nothing newer on the Stable track yet.') : t('No update feed is set up for this copy. Get new builds from the releases page.')
    case 'error': return t('Could not check: {error}', { error: s.error ?? t('unknown error') })
    default: return s.checkedAt ? t('Last checked {time}.', { time: clock(s.checkedAt, { hour: 'numeric', minute: '2-digit', second: '2-digit' }) }) : t('Not checked yet.')
  }
}

/** What the Update dialog says when nothing is offered. "Everything is up to date." is only true once the check finished and found nothing newer; while checking, after a failed check, for a copy that cannot update itself, or before any check, the dialog says what is really the case. */
export function nothingToUpdateLine(app: DesktopUpdateStatus | null): string {
  if (!app) return t('Not checked yet.')
  if (app.phase === 'up-to-date') return t('Everything is up to date.')
  if (app.phase === 'checking') return t('Checking for updates…')
  return updateLine(app)
}

export interface Summary { show: boolean; app: boolean; /** Remote servers (SSH environments) running an older runtime than this Mac builds. */ remote: SshEnvView[]; /** CLIs Tabs can update. */ updatable: ProviderUpdateRow[]; /** Outdated CLIs Tabs does not own: a command to copy. */ skipped: ProviderUpdateRow[] }
/** What the sidebar Update button offers: the app's own update (available, downloading or ready), the outdated coding CLIs and the remote servers behind this Mac's runtime. Shows when any has something. */
export function summarize(app: DesktopUpdateStatus | null, p: ProviderUpdateState | null, remote: SshEnvView[] = []): Summary {
  const a = !!app && (app.phase === 'available' || app.phase === 'downloading' || app.phase === 'ready')
  const out = (p?.rows ?? []).filter((r) => r.installed && r.outdated)
  const updatable = out.filter((r) => !r.manual), skipped = out.filter((r) => r.manual)
  return { show: a || updatable.length > 0 || remote.length > 0, app: a, remote, updatable, skipped }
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

export interface RemoteState { envs: SshEnvView[]; latest?: string }
/** SSH environments that run an older runtime than this Mac builds and are idle (a busy or failed-to-add one is left alone). */
export const remoteBehind = (s: RemoteState | null): SshEnvView[] => (s?.envs ?? []).filter((e) => !e.busy && e.stage !== 'error' && outdated(e, s?.latest))

/** The remote servers (SSH environments), read once when `enabled` (Settings > Connections switch on) and again on `reload`; every second while `poll` is true. A failed read is "none": the Update button then simply has no remote rows. */
export function useRemoteServers(enabled: boolean, poll = false): { state: RemoteState | null; reload(): Promise<void> } {
  const [state, set] = useState<RemoteState | null>(null)
  const reload = useCallback(async () => { try { const r = await req<RemoteState & { enabled?: boolean }>('GET', '/api/ssh/state'); set(r.enabled === false ? null : r) } catch { set(null) } }, [])
  useEffect(() => { if (enabled) void reload() }, [enabled, reload])
  useEffect(() => { if (!enabled || !poll) return; const t = setInterval(() => void reload(), 1000); return () => clearInterval(t) }, [enabled, poll, reload])
  return { state, reload }
}
