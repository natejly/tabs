import { DEFAULT_APPLE_SPEECH, DEFAULT_QUICK_SHORTCUT, PERMISSION_ORDER, type AppleSpeechPrefs, type CommandPrefs, type DictationPrefs, type Backend, type PairGrant, type LocalSettings, type PermissionLevel, type OverlaySettings, type OverlayShortcutKey, type SnapShotSettings, type SitePermissions } from '@tabs/protocol'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { dataFile } from './paths'
import { hostname } from 'node:os'
import { LOCAL_URL, type RemoteServer } from './remote'
import { activeRemote, afterRevoked, LOCAL_ID, readBackends, keepOut, removeBackend as dropBackend, removedAfter, renameBackend as nameBackend, setPinned, setRoutes, upsertRemote, type Entry, type KeepOut } from './backends'
import type { Access } from '@tabs/protocol/access'
import { overlayWithDefaults, validateOverlayPatch } from './overlayLogic'
import { validateAccelerator } from './shortcuts'
import { commandPrefs } from './commands'
import { dictationPrefs, shortcutClash, validateDictationPatch } from './dictationLogic'
import { snapShotWithDefaults, validateSnapShotPatch } from './snapShotLogic'
import { cleanSitePerms } from './sitePerms'
import { cleanTheme } from './windowLifecycleLogic'

export const isPermission = (p: unknown): p is PermissionLevel => typeof p === 'string' && p in PERMISSION_ORDER

const read = (): Partial<LocalSettings> => readJsonObject<LocalSettings>(dataFile('settings.json'))

/** settings.json can hold the remote token: always 0600. */
const write = (obj: object): void => {
  const { notch: _gone, ...keep } = obj as Record<string, unknown> // the removed menu bar pill's prefs: nothing reads them, so the next write drops them
  writeFileAtomic(dataFile('settings.json'), JSON.stringify(keep, null, 2))
}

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

/** The app theme main last heard ('system' or a built-in id): the next launch paints its window background from it before the page loads (NM-019). */
export const getSavedTheme = (): string => cleanTheme(read().theme)
export function setSavedTheme(theme: string): void {
  if (read().theme !== theme) write({ ...read(), theme })
}

/** Thin client: with a remote active, this run never starts or falls back to the local server. Takes effect at next launch. */
export const getRemoteOnly = (): boolean => read().remoteOnly === true
export const setRemoteOnly = (remoteOnly: boolean): void => write({ ...read(), remoteOnly })

export const getHalted = (): boolean => read().halted === true

/** Written first by Stop all so the daemon halts even when the server is unreachable. */
export function setHalted(halted: boolean): void {
  write({ ...read(), halted })
}

/** Keeps other keys (ceiling, localRoot) intact. */
export function setLocalToolPermission(p: PermissionLevel): void {
  write({ ...read(), localToolPermission: p })
}

const localInfo = () => ({ url: LOCAL_URL, name: `${hostname().replace(/\.local$/, '')} (local)` })

/** The backends list and the active id. An old single `remoteServer` is migrated into it on first read (and written back). */
export function getBackendState(): { backends: Entry[]; activeId: string } {
  const raw = read()
  const r = readBackends(raw, localInfo())
  if (r.migrated) saveBackends(raw, r.backends, r.activeId)
  return { backends: r.backends, activeId: r.activeId }
}

/** One atomic write. `remoteServer` stays mirrored to the active remote so an older build still follows the same server. */
function saveBackends(raw: Partial<LocalSettings>, backends: Backend[], activeId: string, before = backends): void {
  const removedComputers = removedAfter(raw.removedComputers, before, backends)
  write({ ...raw, backends, activeBackendId: activeId, remoteServer: activeRemote(backends, activeId), ...(raw.removedComputers || removedComputers.length ? { removedComputers } : {}) })
}
const mutate = (f: (s: { backends: Entry[]; activeId: string }) => { backends: Entry[]; activeId: string } | null): boolean => {
  const now = getBackendState(), next = f(now)
  if (next) saveBackends(read(), next.backends, next.activeId, now.backends)
  return !!next
}

/** The computers nothing pairs with by itself, each by its names (backends.ts namesOf). */
export const getRemovedComputers = (): string[][] => removedAfter(read().removedComputers, [], [])
/** That computer removed this one: not to be asked again, also after a restart. */
export function addRemovedComputer(names: string[]): void { const raw = read(); write({ ...raw, removedComputers: removedAfter([...removedAfter(raw.removedComputers, [], []), names], [], getBackendState().backends) }) }
/** Servers taken off the list whose computer's access here is still to end, as this computer's own server did not answer then. */
type EndLater = NonNullable<LocalSettings['endLater']>
export const getEndLater = (): EndLater => (read().endLater ?? []).filter((b) => typeof b?.url === 'string')
export function setEndLater(l: EndLater): void {
  const { endLater: _was, ...rest } = read()
  write({ ...rest, ...(l.length ? { endLater: l.slice(-20).map((b) => ({ url: b.url, ...(b.routes ? { routes: b.routes } : {}), ...(b.machineId ? { machineId: b.machineId } : {}), ...(b.name ? { name: b.name } : {}), ...(b.among ? { among: b.among } : {}) })) } : {}) }) // no token
}
/** What this computer's server is to keep out, given what it has; what only it still knows comes back into the settings. */
export function keepOutLists(there: KeepOut): KeepOut {
  const { backends } = getBackendState(), raw = read(), had = removedAfter(raw.removedComputers, [], []), l = keepOut(backends, had, there)
  if (JSON.stringify(l.removed) !== JSON.stringify(had)) write({ ...raw, removedComputers: l.removed })
  return l
}

/** Its server may run nothing here once the owner ended its access here (backends.ts afterRevoked). The tokens of those that just lost that; null when nothing changed. */
export function dropRevoked(here: Access): string[] | null {
  let lost: string[] = []
  return mutate((s) => { const backends = afterRevoked(s.backends, here); if (backends) lost = backends.filter((b, i) => b.noServe && !s.backends[i]!.noServe).map((b) => b.token); return backends && { ...s, backends } }) ? lost : null
}
/** The owner said yes to this one by hand: its server may run things here (again). */
export const letServe = (id: string): boolean => mutate((s) => (s.backends.some((b) => b.id === id) ? { ...s, backends: s.backends.map((b) => { if (b.id !== id) return b; const { noServe: _no, ended: _e, ...rest } = b; return { ...rest, letIn: Date.now() } }) } : null))
export const setBackendOneWay = (id: string, on: boolean): boolean => mutate((s) => (s.backends.some((b) => b.id === id && !!b.oneWay !== on) ? { ...s, backends: s.backends.map((b) => { if (b.id !== id) return b; const { oneWay: _was, ...rest } = b; return { ...rest, ...(on && { oneWay: true as const }) } }) } : null))

/** The remote the active backend points at, or null when the local server is active. */
export function getRemoteServer(): RemoteServer | null {
  const { backends, activeId } = getBackendState()
  return activeRemote(backends, activeId)
}

/** Pairing: adds the backend (or updates the token of the same URL). Does not switch to it. */
export function addBackend(p: Parameters<typeof upsertRemote>[1]): string {
  let id = ''
  mutate((s) => { const r = upsertRemote(s.backends, p); id = r.id; return { backends: r.backends, activeId: s.activeId } })
  return id
}
export const setActiveBackend = (id: string): boolean => mutate((s) => (s.backends.some((b) => b.id === id) ? { ...s, activeId: id, backends: s.backends.map((b) => (b.id === id ? { ...b, lastUsedAt: Date.now() } : b)) } : null))
export const renameBackend = (id: string, name: string): boolean => mutate((s) => { const b = nameBackend(s.backends, id, name); return b && { ...s, backends: b } })
export const setBackendRoutes = (id: string, routes: unknown[]): boolean => mutate((s) => { const b = setRoutes(s.backends, id, routes); return b && { ...s, backends: b } })
export const setBackendMachine = (id: string, machineId: string): boolean => mutate((s) => (s.backends.some((b) => b.id === id && b.machineId !== machineId) ? { ...s, backends: s.backends.map((b) => (b.id === id ? { ...b, machineId } : b)) } : null))
export const setBackendPinned = (id: string, pinned: boolean): boolean => mutate((s) => { const b = setPinned(s.backends, id, pinned); return b && { ...s, backends: b } })
/** Removing the active backend makes local active. */
export const removeBackend = (id: string): boolean => mutate((s) => dropBackend(s.backends, s.activeId, id))
/** This run connected to `id`: remember when. */
export const touchBackend = (id: string): void => { mutate((s) => (s.backends.some((b) => b.id === id) ? { ...s, backends: s.backends.map((b) => (b.id === id ? { ...b, lastUsedAt: Date.now() } : b)) } : null)) }
export { LOCAL_ID }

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

export const getSnapShot = (): SnapShotSettings => snapShotWithDefaults(read().snapShot)

/** Validates, lets `apply` (re)bind the shortcut, and persists only when that worked. */
export function setSnapShot(patch: unknown, apply: (next: SnapShotSettings) => { ok: boolean; error?: string }): { ok: true; settings: SnapShotSettings } | { ok: false; error: string } {
  const v = validateSnapShotPatch(patch)
  if ('error' in v) return { ok: false, error: v.error }
  const settings = { ...getSnapShot(), ...v.patch }
  const r = apply(settings)
  if (!r.ok) return { ok: false, error: r.error === 'in use' ? 'That shortcut is in use' : (r.error ?? 'Shortcut unavailable') }
  write({ ...read(), snapShot: settings })
  return { ok: true, settings }
}

/** What the owner allowed or blocked per site in the Browser tab. Always validated: only secure origins, known permissions, allow/block. */
export const getSitePermissions = (): SitePermissions => cleanSitePerms(read().sitePermissions)
export function setSitePermissions(next: SitePermissions): SitePermissions {
  const clean = cleanSitePerms(next)
  write({ ...read(), sitePermissions: clean })
  return clean
}

// ---- Dictate anywhere, instant commands, Apple speech (all off by default) ----
export const getCommands = (): CommandPrefs => commandPrefs(read().commands)
export function setCommands(next: CommandPrefs): void { write({ ...read(), commands: commandPrefs(next) }) }

export const getDictation = (): DictationPrefs => dictationPrefs(read().dictation)

/** The shortcut must not collide with another Tabs one, and a registration failure changes nothing. */
export function setDictation(patch: unknown, apply: (next: DictationPrefs) => { ok: boolean; error?: string }): { ok: true; settings: DictationPrefs } | { ok: false; error: string } {
  const v = validateDictationPatch(patch)
  if ('error' in v) return { ok: false, error: v.error }
  const next = { ...getDictation(), ...v.patch }
  const others = [getQuickShortcut(), ...Object.values(getOverlay()).filter((x): x is string => typeof x === 'string')]
  if (next.on && shortcutClash(next.shortcut, others)) return { ok: false, error: 'That shortcut is already used by another Tabs action' }
  const r = apply(next)
  if (!r.ok) return { ok: false, error: r.error === 'in use' ? 'That shortcut is in use' : (r.error ?? 'Shortcut unavailable') }
  write({ ...read(), dictation: next })
  return { ok: true, settings: next }
}

/** A BCP-47 tag ("en-US", "zh-Hans-CN") or '' to follow the Voice language. */
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/
export function appleSpeechPrefs(raw: unknown): AppleSpeechPrefs {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  return { on: o.on === true, locale: typeof o.locale === 'string' && LOCALE.test(o.locale) ? o.locale : DEFAULT_APPLE_SPEECH.locale }
}
export const getAppleSpeech = (): AppleSpeechPrefs => appleSpeechPrefs(read().appleSpeech)
export function setAppleSpeech(patch: unknown): AppleSpeechPrefs {
  const next = appleSpeechPrefs({ ...getAppleSpeech(), ...(patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}) })
  write({ ...read(), appleSpeech: next })
  return next
}
