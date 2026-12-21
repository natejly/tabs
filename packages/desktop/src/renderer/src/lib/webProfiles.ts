import { useSyncExternalStore } from 'react'
import { DEFAULT_PROFILE, EMPTY_PROFILES, liveProfile, PRIVATE_PROFILE, profileLabel, type WebProfiles } from '../../../shared/webProfiles'
import { POP_APP } from './popScope'
import { stageGet } from './stage'

/**
 * Browser profiles in the renderer. The list lives in main (main/webProfiles.ts) and is mirrored here; which profile a tab uses is kept per tab ref in this small
 * local store, shared by the app's windows, and never changes for the tab's life. A tab with no entry is on Default.
 */
let profiles: WebProfiles = EMPTY_PROFILES
const subs = new Set<() => void>()
const set = (p: WebProfiles) => { profiles = p; for (const f of subs) f() }
let started = false
function start(): void {
  if (started) return
  const api = typeof window !== 'undefined' ? window.desktop?.webProfiles : undefined
  if (!api) return
  started = true
  void api.list().then(set).catch(() => { started = false })
  api.onChange(set)
}
export const profilesNow = (): WebProfiles => { start(); return profiles }
export function useWebProfiles(): WebProfiles {
  start()
  return useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => profiles)
}

const KEY = 'boathouse.web.profile'
const read = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {} } catch { return {} } }
/** The profile a tab (or New tab) was opened in; a removed profile reads as Default. */
export const profileOfTab = (ref: string): string => liveProfile(profiles, read()[ref])
/** Stored as opened, so a profile that is momentarily unknown (list still loading) is not lost. */
export function setTabProfile(ref: string, id: string): void {
  const m = read()
  if (id === DEFAULT_PROFILE) delete m[ref]; else m[ref] = id
  const keys = Object.keys(m)
  for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete m[k]
  try { localStorage.setItem(KEY, JSON.stringify(m)) } catch { /* private mode */ }
}
export function forgetTabProfile(ref: string): void { const m = read(); if (ref in m) { delete m[ref]; try { localStorage.setItem(KEY, JSON.stringify(m)) } catch { /* private mode */ } } }
/** The profile of the Browser tab in front (Default when none): site info and import act on its session. */
export function frontProfile(): string {
  const s = stageGet(), it = s.items.find((i) => i.id === s.current)
  return it?.kind === 'web' ? profileOfTab(it.ref) : DEFAULT_PROFILE
}

/** A private window (opened by "New private window") keeps every new tab private. */
const PW = 'boathouse.web.privateWindow' // sessionStorage: per window, so it survives the first tab closing
export function inPrivateWindow(): boolean {
  if (!POP_APP || POP_APP.type !== 'web') return false
  try { if (sessionStorage.getItem(PW)) return true } catch { return false }
  if (read()[POP_APP.id] !== PRIVATE_PROFILE) return false
  try { sessionStorage.setItem(PW, '1') } catch { /* private mode */ }
  return true
}
void inPrivateWindow() // marks the window at load, while its first tab's mapping still exists
/** The profile a plain new tab opens in. */
export const newTabProfile = (): string => (inPrivateWindow() ? PRIVATE_PROFILE : liveProfile(profilesNow(), profilesNow().def))
export const tabProfileLabel = (id: string): string => profileLabel(profiles, id)

/** Why a tab in another profile cannot be handed to a Bot: Bots browse as Default, and a hand-off takes over the Default session's tab. */
export const handRefusal = (id: string): string => `This tab is in the ${id === PRIVATE_PROFILE ? 'Private' : tabProfileLabel(id)} profile. Bots only work with tabs in the Default profile, so open the page there to hand it over.`
