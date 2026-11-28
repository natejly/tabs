import { DEFAULT_QUICK_SHORTCUT, PERMISSION_ORDER, type LocalSettings, type PermissionLevel, type OverlaySettings, type OverlayShortcutKey, type SitePermissions } from '@boathouse/protocol'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { dataFile } from './paths'
import { type RemoteServer } from './remote'
import { notchPrefs, type NotchPrefs } from '../renderer/src/lib/notch'
import { overlayWithDefaults, validateOverlayPatch } from './overlayLogic'
import { validateAccelerator } from './shortcuts'
import { cleanSitePerms } from './sitePerms'

export const isPermission = (p: unknown): p is PermissionLevel => typeof p === 'string' && p in PERMISSION_ORDER

const read = (): Partial<LocalSettings> => readJsonObject<LocalSettings>(dataFile('settings.json'))

/** settings.json can hold the remote token: always 0600. */
const write = (obj: object): void => writeFileAtomic(dataFile('settings.json'), JSON.stringify(obj, null, 2))

export const getLocalToolPermission = (): PermissionLevel => {
  const p = read().localToolPermission
  return isPermission(p) ? p : 'ask'
}

/** `advancedMode` is the pre-rename key: read as a fallback, dropped on the next write. */
export const getDevMode = (): boolean => { const s = read(); return (s.devMode ?? s.advancedMode) === true }

export function setDevMode(devMode: boolean): void {
  const { advancedMode: _legacy, ...rest } = read()
  write({ ...rest, devMode })
}

export const getHalted = (): boolean => read().halted === true

/** Written first by Stop all so the daemon halts even when the server is unreachable. */
export function setHalted(halted: boolean): void {
  write({ ...read(), halted })
}

/** Keeps other keys (ceiling, localRoot) intact. */
export function setLocalToolPermission(p: PermissionLevel): void {
  write({ ...read(), localToolPermission: p })
}

export function getRemoteServer(): RemoteServer | null {
  const r = read().remoteServer
  return r && typeof r.url === 'string' && typeof r.token === 'string' ? r : null
}

export function setRemoteServer(remoteServer: RemoteServer | null): void {
  write({ ...read(), remoteServer })
}

/** The quick-entry shortcut. `voice.shortcut` is where an install from before voice was archived stored it, so it is read as a fallback. */
export function getQuickShortcut(): string {
  const s = read()
  const pick = (v: unknown) => (typeof v === 'string' && validateAccelerator(v).ok ? v : undefined)
  return pick(s.quickShortcut) ?? pick(s.voice?.shortcut) ?? DEFAULT_QUICK_SHORTCUT
}

/** Validates, applies the shortcut (registered globally) and only then persists, so a rejected shortcut changes nothing. */
export function setQuickShortcut(accel: unknown, apply: (accel: string) => { ok: boolean; error?: string } = () => ({ ok: true })): { ok: true; shortcut: string } | { ok: false; error: string } {
  if (typeof accel !== 'string') return { ok: false, error: 'Invalid shortcut' }
  const v = validateAccelerator(accel)
  if (!v.ok) return { ok: false, error: v.error }
  const next = accel.trim()
  if (next !== getQuickShortcut()) {
    const r = apply(next)
    if (!r.ok) return { ok: false, error: r.error === 'in use' ? 'That shortcut is in use' : (r.error ?? 'Shortcut unavailable') }
  }
  write({ ...read(), quickShortcut: next })
  return { ok: true, shortcut: next }
}

export const getOverlay = (): OverlaySettings => overlayWithDefaults(read().overlay)

/** Apply each changed shortcut, persist only if all registered (earlier ones are rolled back on a later failure). */
export function setOverlay(patch: unknown, apply: (key: OverlayShortcutKey, accel: string) => { ok: boolean; error?: string }): { ok: true; settings: OverlaySettings } | { ok: false; error: string } {
  const v = validateOverlayPatch(patch)
  if ('error' in v) return { ok: false, error: v.error }
  const cur = getOverlay()
  const done: OverlayShortcutKey[] = []
  for (const [k, accel] of Object.entries(v.patch) as [OverlayShortcutKey | 'hideFromShare', string | boolean][]) {
    if (k === 'hideFromShare' || typeof accel !== 'string' || accel === cur[k]) continue
    const r = apply(k, accel)
    if (!r.ok) {
      done.forEach((d) => apply(d, cur[d]))
      return { ok: false, error: r.error === 'in use' ? 'That shortcut is in use' : (r.error ?? 'Shortcut unavailable') }
    }
    done.push(k)
  }
  const settings = { ...cur, ...v.patch }
  write({ ...read(), overlay: settings })
  return { ok: true, settings }
}

export const getNotch = (): NotchPrefs => notchPrefs((read() as { notch?: unknown }).notch)

export function setNotch(patch: unknown): NotchPrefs {
  const settings = notchPrefs({ ...getNotch(), ...(patch && typeof patch === 'object' ? patch : {}) })
  write({ ...read(), notch: settings })
  return settings
}

/** What the owner allowed or blocked per site in the Browser tab. Always validated: only secure origins, known permissions, allow/block. */
export const getSitePermissions = (): SitePermissions => cleanSitePerms(read().sitePermissions)
export function setSitePermissions(next: SitePermissions): SitePermissions {
  const clean = cleanSitePerms(next)
  write({ ...read(), sitePermissions: clean })
  return clean
}
