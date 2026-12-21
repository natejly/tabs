import { app, BrowserWindow, session, type Session } from 'electron'
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { dataFile } from './paths'
import type { IpcHandle } from './ipc'
import { addProfile, cleanProfiles, DEFAULT_PROFILE, PRIVATE_PROFILE, partitionOfProfile, removeProfile, renameProfile, setDefaultProfile, type ProfileResult, type WebProfiles } from '../shared/webProfiles'

/** Browser profiles: the list lives in one file under the data root; each named profile is its own persistent session, Private an in-memory one (main/web.ts guards and locks them all). */
const FILE = 'browser-profiles.json'
let cache: WebProfiles | null = null
export const getProfiles = (): WebProfiles => (cache ??= cleanProfiles(readJsonObject<WebProfiles>(dataFile(FILE))))
const put = (s: WebProfiles): void => { cache = s; writeFileAtomic(dataFile(FILE), JSON.stringify(s)); for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('webProfiles:changed', s) }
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

/** A removed profile's folder is deleted at the next launch, before any session could open it (Chromium holds it while the app runs). */
function sweepRemoved(): void {
  const dir = join(app.getPath('userData'), 'Partitions')
  if (!existsSync(dir)) return
  const keep = new Set(getProfiles().list.map((p) => `boathouse-web-p-${p.id}`))
  for (const n of readdirSync(dir)) if (/^boathouse-web-p-/.test(n) && !keep.has(n)) { try { rmSync(join(dir, n), { recursive: true, force: true }) } catch { /* in use: next launch */ } }
}

export function registerWebProfiles(handle: IpcHandle): void {
  sweepRemoved()
  const apply = (r: ProfileResult) => { if (r.ok) put(r.profiles); return r }
  handle('webProfiles:list', () => getProfiles())
  handle('webProfiles:add', (name) => apply(addProfile(getProfiles(), name, randomBytes(5).toString('hex'))))
  handle('webProfiles:rename', (id, name) => apply(renameProfile(getProfiles(), String(id), name)))
  handle('webProfiles:setDefault', (id) => apply(setDefaultProfile(getProfiles(), String(id))))
  handle('webProfiles:remove', async (id) => {
    const r = removeProfile(getProfiles(), String(id))
    if (r.ok) { await clearData(String(id)).catch(() => {}); put(r.profiles) }
    return r
  })
  handle('webProfiles:clear', async (id) => { const k = String(id); if (!profileKnown(k)) return { ok: false, error: 'That profile no longer exists.' }; await clearData(k); return { ok: true } })
}
