import type { BackendStatus, BackendView } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../api'
import { askConfirm } from '../ui'

// The backends (servers) this computer is paired to, as the switcher shows them. Tokens never get here: main sends id, name, url, kind and flags.

export type Status = 'online' | 'offline' | 'checking'
export const statusOf = (s: BackendStatus | null, id: string): Status => (s ? (s[id] ?? 'offline') : 'checking')
export const statusLabel = (s: Status): string => (s === 'online' ? 'Online' : s === 'offline' ? 'Not answering' : 'Checking…')
export const hostOf = (url: string): string => { try { return new URL(url).host } catch { return url } }
/** The one the app is connected to now (differs from `active` in the local fallback). */
export const runningOf = (list: readonly BackendView[]): BackendView | undefined => list.find((b) => b.running) ?? list.find((b) => b.active)

/** The list, plus each one's health (probed in main with a short timeout, so a dead server never stalls this). `refresh` re-probes. */
export function useBackends(): { list: BackendView[]; status: BackendStatus | null; refresh(): void; reload(): void } {
  const [list, setList] = useState<BackendView[]>([])
  const [status, setStatus] = useState<BackendStatus | null>(null)
  const reload = useCallback(() => { window.desktop.listBackends?.().then(setList).catch(() => {}) }, [])
  const refresh = useCallback(() => { setStatus(null); window.desktop.backendStatus?.().then(setStatus).catch(() => setStatus({})) }, [])
  useEffect(() => { reload(); refresh() }, [reload, refresh])
  return { list, status, refresh, reload }
}

/** Confirm, then main makes it active and relaunches. Resolves an error text, or undefined (cancelled, or the app is relaunching). */
export async function switchTo(b: BackendView, status: Status): Promise<string | undefined> {
  const ok = await askConfirm({
    title: `Switch to ${b.name}?`,
    body: `Tabs restarts and connects to ${b.kind === 'local' ? 'this computer’s own server' : hostOf(b.url)}. You will see that backend's chats, files and settings.${status === 'offline' ? ' It is not answering right now; Tabs will offer other choices if it stays down.' : ''}`,
    confirmLabel: 'Switch and restart',
  })
  if (!ok) return undefined
  try {
    const r = await window.desktop.switchBackend!(b.id)
    return r.ok ? undefined : errText(r.error ?? 'Could not switch')
  } catch (e) { return errText(e) }
}

/** Remove (confirmed). Removing the active backend switches to this computer's local server first, which restarts the app. */
export async function removeConfirmed(b: BackendView): Promise<string | undefined> {
  const ok = await askConfirm({
    title: `Remove ${b.name}?`,
    body: b.active ? `This computer stops using it and switches to its own local server (Tabs restarts). Nothing on ${hostOf(b.url)} is deleted; you can pair with it again.` : `This computer forgets its sign-in for ${hostOf(b.url)}. Nothing on that server is deleted; you can pair with it again.`,
    confirmLabel: 'Remove', danger: true,
  })
  if (!ok) return undefined
  try {
    const r = await window.desktop.removeBackend!(b.id)
    return r.ok ? undefined : errText(r.error ?? 'Could not remove')
  } catch (e) { return errText(e) }
}
