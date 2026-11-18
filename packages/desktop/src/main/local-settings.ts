import { PERMISSION_ORDER, type DictationPrefs, type LocalSettings, type PermissionLevel, type OverlaySettings, type OverlayShortcutKey, type VoiceSettings, type CommandPrefs, type SitePermissions } from '@boathouse/protocol'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { dataFile } from './paths'
import { type RemoteServer } from './remote'
import { commandPrefs } from './commands'
import { notchPrefs, type NotchPrefs } from '../renderer/src/lib/notch'
import { overlayWithDefaults, validateOverlayPatch } from './overlayLogic'
import { validateVoicePatch, voiceWithDefaults } from './voice'
import { cleanSitePerms } from './sitePerms'
import { dictationPrefs, shortcutClash, validateDictationPatch } from './dictationLogic'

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

/** Always complete: stored values override the defaults, bad stored values fall back per key. */
export const getVoice = (): VoiceSettings => voiceWithDefaults(read().voice)

/** Validates, applies the shortcut change (when given) and only then persists, so a rejected shortcut changes nothing. */
export function setVoice(patch: unknown, applyShortcut: (accel: string) => { ok: boolean; error?: string } = () => ({ ok: true })): { ok: true; settings: VoiceSettings } | { ok: false; error: string } {
  const v = validateVoicePatch(patch)
  if ('error' in v) return { ok: false, error: v.error }
  if (v.patch.shortcut) {
    const r = applyShortcut(v.patch.shortcut)
    if (!r.ok) return { ok: false, error: r.error === 'in use' ? 'That shortcut is in use' : (r.error ?? 'Shortcut unavailable') }
  }
  // Persist only what was explicitly chosen, so a changed default still reaches users who never picked that key.
  const stored = read().voice
  write({ ...read(), voice: { ...(stored && typeof stored === 'object' ? stored : {}), ...v.patch } })
  return { ok: true, settings: { ...getVoice() } }
}

export const getOverlay = (): OverlaySettings => overlayWithDefaults(read().overlay)

/** Like setVoice: apply each changed shortcut, persist only if all registered (earlier ones are rolled back on a later failure). */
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

export const getCommands = (): CommandPrefs => commandPrefs((read() as { commands?: unknown }).commands)

export function setCommands(next: CommandPrefs): void {
  write({ ...read(), commands: commandPrefs(next) })
}

export const getNotch = (): NotchPrefs => notchPrefs((read() as { notch?: unknown }).notch)

export function setNotch(patch: unknown): NotchPrefs {
  const settings = notchPrefs({ ...getNotch(), ...(patch && typeof patch === 'object' ? patch : {}) })
  write({ ...read(), notch: settings })
  return settings
}

export const getDictation = (): DictationPrefs => dictationPrefs((read() as { dictation?: unknown }).dictation)

/** Like setVoice: the shortcut must not collide with another Boathouse one, and a registration failure changes nothing. */
export function setDictation(patch: unknown, apply: (next: DictationPrefs) => { ok: boolean; error?: string }): { ok: true; settings: DictationPrefs } | { ok: false; error: string } {
  const v = validateDictationPatch(patch)
  if ('error' in v) return { ok: false, error: v.error }
  const next = { ...getDictation(), ...v.patch }
  const voice = getVoice()
  if (next.on && shortcutClash(next.shortcut, [voice.shortcut, voice.pttShortcut, ...Object.values(getOverlay()).filter((x): x is string => typeof x === 'string')])) return { ok: false, error: 'That shortcut is already used by another Boathouse action' }
  const r = apply(next)
  if (!r.ok) return { ok: false, error: r.error === 'in use' ? 'That shortcut is in use' : (r.error ?? 'Shortcut unavailable') }
  write({ ...read(), dictation: next })
  return { ok: true, settings: next }
}

/** What the owner allowed or blocked per site in the Browser tab. Always validated: only secure origins, known permissions, allow/block. */
export const getSitePermissions = (): SitePermissions => cleanSitePerms(read().sitePermissions)
export function setSitePermissions(next: SitePermissions): SitePermissions {
  const clean = cleanSitePerms(next)
  write({ ...read(), sitePermissions: clean })
  return clean
}
