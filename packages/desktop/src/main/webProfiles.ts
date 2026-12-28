import { app, BrowserWindow, session, type Session } from 'electron'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { dataFile } from './paths'
import type { IpcHandle } from './ipc'
import { addProfile, cleanProfiles, DEFAULT_PROFILE, PRIVATE_PROFILE, partitionOfProfile, removeProfile, renameProfile, setDefaultProfile, type ProfileResult, type WebProfiles } from '../shared/webProfiles'

/** Browser profiles: the list lives in one file under the data root; each named profile is its own persistent session, Private an in-memory one (main/web.ts guards and locks them all). */
const FILE = 'browser-profiles.json'
const tell = (s: WebProfiles): void => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('webProfiles:changed', s) }
let cache: { file: string; profiles: WebProfiles } | null = null
/** Read once per data folder: which one is in use can still change while the server starts (a switch to a restored backup, or back). */
export function getProfiles(): WebProfiles {
  const file = dataFile(FILE), last = cache
  if (last?.file === file) return last.profiles
  cache = { file, profiles: cleanProfiles(readJsonObject<WebProfiles>(file)) }
  if (last) tell(cache.profiles) // the windows still have the other folder's list
  return cache.profiles
}
const put = (s: WebProfiles): void => { const file = dataFile(FILE); cache = { file, profiles: s }; writeFileAtomic(file, JSON.stringify(s)); tell(s) }
/** A tab may only attach to Default, Private or a profile that still exists. */
export const profileKnown = (id: string): boolean => id === DEFAULT_PROFILE || id === PRIVATE_PROFILE || getProfiles().list.some((p) => p.id === id)
/** The profile a tab's session belongs to (null for a Bot's or any other session). */
export const profileOfSession = (ses: Session): string | null => [DEFAULT_PROFILE, PRIVATE_PROFILE, ...getProfiles().list.map((p) => p.id)].find((id) => sessionOfProfile(id) === ses) ?? null
export const sessionOfProfile = (id: string): Session => session.fromPartition(partitionOfProfile(id))

/** Cookies, storage and cache of one profile. */
async function clearData(id: string): Promise<void> {
  const s = sessionOfProfile(id)
  await s.clearStorageData()
  await s.clearCache()
}

const partitions = (): string => join(app.getPath('userData'), 'Partitions')
const REMOVED = /^(boathouse-web-p-[a-z0-9]+)\.removed$/
/** Beside the folder of a profile the owner removed: it is deleted at the next launch (Chromium holds it while the app runs). */
function markRemoved(id: string): void {
  try { mkdirSync(partitions(), { recursive: true }); writeFileSync(join(partitions(), `boathouse-web-p-${id}.removed`), '') } catch { /* what it held is cleared already */ }
}
/** Before any session could open one. Only what the owner removed: a folder that is not in the list may be of a profile in other data (a restored backup, or the data used before it), and all data shares these folders. */
function sweepRemoved(): void {
  const dir = partitions()
  let names: string[] = []
  try { names = readdirSync(dir) } catch { /* no profile yet */ }
  for (const n of names) {
    const folder = REMOVED.exec(n)?.[1]
    if (folder) try { rmSync(join(dir, folder), { recursive: true, force: true }); rmSync(join(dir, n)) } catch { /* in use: next launch */ }
  }
}

/** `ready`: the server is up, so the data folder is settled. */
export function registerWebProfiles(handle: IpcHandle, ready: Promise<void>): void {
  sweepRemoved()
  void ready.then(() => { if (cache) getProfiles() }, () => {})
  const apply = (r: ProfileResult) => { if (r.ok) put(r.profiles); return r }
  handle('webProfiles:list', () => getProfiles())
  handle('webProfiles:add', (name) => apply(addProfile(getProfiles(), name, randomBytes(5).toString('hex'))))
  handle('webProfiles:rename', (id, name) => apply(renameProfile(getProfiles(), String(id), name)))
  handle('webProfiles:setDefault', (id) => apply(setDefaultProfile(getProfiles(), String(id))))
  handle('webProfiles:remove', async (id) => {
    const k = String(id), known = removeProfile(getProfiles(), k)
    if (!known.ok) return known
    await clearData(k).catch(() => {})
    const r = apply(removeProfile(getProfiles(), k)) // read again: it may have changed meanwhile
    if (r.ok) markRemoved(k)
    return r
  })
  handle('webProfiles:clear', async (id) => { const k = String(id); if (!profileKnown(k)) return { ok: false, error: 'That profile no longer exists.' }; await clearData(k); return { ok: true } })
}
