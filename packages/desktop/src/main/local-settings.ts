import { PERMISSION_ORDER, type LocalSettings, type PermissionLevel } from '@grokbot/protocol'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dataFile } from './paths'
import { type RemoteServer } from './remote'

export const isPermission = (p: unknown): p is PermissionLevel => typeof p === 'string' && p in PERMISSION_ORDER

function read(): Partial<LocalSettings> {
  const f = dataFile('settings.json')
  if (!existsSync(f)) return {}
  try {
    return JSON.parse(readFileSync(f, 'utf8'))
  } catch {
    return {}
  }
}

/** settings.json can hold the remote token: always 0600 (mode alone only applies on creation). */
function write(obj: object): void {
  const f = dataFile('settings.json')
  writeFileSync(f, JSON.stringify(obj, null, 2), { mode: 0o600 })
  chmodSync(f, 0o600)
}

export const getLocalToolPermission = (): PermissionLevel => {
  const p = read().localToolPermission
  return isPermission(p) ? p : 'ask'
}

export const getShowAvatars = (): boolean => read().showAvatars !== false

export function setShowAvatars(showAvatars: boolean): void {
  write({ ...read(), showAvatars })
}

export const getAdvancedMode = (): boolean => read().advancedMode === true

export function setAdvancedMode(advancedMode: boolean): void {
  write({ ...read(), advancedMode })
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
