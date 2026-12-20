// Browser profiles (T3 "Default, Private and named profiles"): pure rules shared by main (sessions, IPC) and the renderer (picker, badge, Settings). Electron-free: tests load it directly.
import { WEB_PARTITION } from './webUrl'

export const DEFAULT_PROFILE = 'default'
/** The built-in Private profile: an in-memory session (no `persist:` prefix), gone when the app quits. */
export const PRIVATE_PROFILE = 'private'
export const MAX_PROFILES = 24
export const PRIVATE_PARTITION = 'boathouse-web-private'
const NAMED = 'persist:boathouse-web-p-'
const ID = /^[a-z0-9]{6,16}$/

export interface WebProfile { id: string; name: string }
/** `list`: the named profiles; `def`: the profile a new tab opens in (`default` or a named id). */
export interface WebProfiles { list: WebProfile[]; def: string }
export const EMPTY_PROFILES: WebProfiles = { list: [], def: DEFAULT_PROFILE }

/** The session partition a profile's tabs use. A removed or malformed id falls back to Default. */
export const partitionOfProfile = (id?: string | null): string =>
  id === PRIVATE_PROFILE ? PRIVATE_PARTITION : isNamedProfileId(id) ? `${NAMED}${id}` : WEB_PARTITION
/** The profile a partition belongs to; null when it is not an owner profile partition. */
export function profileOfPartition(p?: string): string | null {
  if (p === WEB_PARTITION) return DEFAULT_PROFILE
  if (p === PRIVATE_PARTITION) return PRIVATE_PROFILE
  const id = p?.startsWith(NAMED) ? p.slice(NAMED.length) : ''
  return isNamedProfileId(id) ? id : null
}
export const isNamedProfileId = (id: unknown): id is string => typeof id === 'string' && ID.test(id) && id !== DEFAULT_PROFILE && id !== PRIVATE_PROFILE
/** True for a partition main may attach to an owner tab (Default, Private or a named profile's shape). */
export const isOwnerPartition = (p?: string): boolean => profileOfPartition(p) !== null

export const cleanName = (raw: unknown): string => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
const taken = (s: WebProfiles, name: string, except?: string): boolean =>
  /^(default|private|incognito)$/i.test(name) || s.list.some((p) => p.id !== except && p.name.toLowerCase() === name.toLowerCase())

/** Reads the stored file defensively: bad entries, duplicates and an unknown default are dropped. */
export function cleanProfiles(raw: unknown): WebProfiles {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out: WebProfiles = { list: [], def: DEFAULT_PROFILE }
  for (const p of Array.isArray(r.list) ? r.list : []) {
    const id = (p as WebProfile)?.id, name = cleanName((p as WebProfile)?.name)
    if (isNamedProfileId(id) && name && !out.list.some((x) => x.id === id) && !taken(out, name)) out.list.push({ id, name })
    if (out.list.length >= MAX_PROFILES) break
  }
  if (typeof r.def === 'string' && out.list.some((p) => p.id === r.def)) out.def = r.def
  return out
}

export type ProfileResult = { ok: true; profiles: WebProfiles; id?: string } | { ok: false; error: string }
const bad = (error: string): ProfileResult => ({ ok: false, error })

export function addProfile(s: WebProfiles, rawName: unknown, id: string): ProfileResult {
  const name = cleanName(rawName)
  if (!name) return bad('Give the profile a name.')
  if (s.list.length >= MAX_PROFILES) return bad(`Tabs keeps up to ${MAX_PROFILES} profiles.`)
  if (taken(s, name)) return bad('A profile with that name already exists.')
  return { ok: true, id, profiles: { ...s, list: [...s.list, { id, name }] } }
}
export function renameProfile(s: WebProfiles, id: string, rawName: unknown): ProfileResult {
  const name = cleanName(rawName)
  if (!s.list.some((p) => p.id === id)) return bad('That profile no longer exists.')
  if (!name) return bad('Give the profile a name.')
  if (taken(s, name, id)) return bad('A profile with that name already exists.')
  return { ok: true, profiles: { ...s, list: s.list.map((p) => (p.id === id ? { id, name } : p)) } }
}
export function removeProfile(s: WebProfiles, id: string): ProfileResult {
  if (!s.list.some((p) => p.id === id)) return bad('That profile no longer exists.')
  return { ok: true, profiles: { list: s.list.filter((p) => p.id !== id), def: s.def === id ? DEFAULT_PROFILE : s.def } }
}
export function setDefaultProfile(s: WebProfiles, id: string): ProfileResult {
  if (id !== DEFAULT_PROFILE && !s.list.some((p) => p.id === id)) return bad('That profile no longer exists.')
  return { ok: true, profiles: { ...s, def: id } }
}

/** What a profile is called in the UI. */
export const profileLabel = (s: WebProfiles, id?: string | null): string => (id === PRIVATE_PROFILE ? 'Private' : s.list.find((p) => p.id === id)?.name ?? 'Default')
/** The profile a stored tab mapping resolves to: a removed profile reads as Default. */
export const liveProfile = (s: WebProfiles, id?: string | null): string => (id === PRIVATE_PROFILE || s.list.some((p) => p.id === id) ? id! : DEFAULT_PROFILE)
