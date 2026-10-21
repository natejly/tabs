import { PERMISSION_ORDER, type LocalSettings, type PermissionLevel } from '@grokbot/protocol'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dataFile } from './paths'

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

export const getLocalToolPermission = (): PermissionLevel => {
  const p = read().localToolPermission
  return isPermission(p) ? p : 'ask'
}

export const getShowAvatars = (): boolean => read().showAvatars !== false

export function setShowAvatars(showAvatars: boolean): void {
  writeFileSync(dataFile('settings.json'), JSON.stringify({ ...read(), showAvatars }, null, 2), { mode: 0o600 })
}

export const getHalted = (): boolean => read().halted === true

/** Written first by Stop all so the daemon halts even when the server is unreachable. */
export function setHalted(halted: boolean): void {
  writeFileSync(dataFile('settings.json'), JSON.stringify({ ...read(), halted }, null, 2), { mode: 0o600 })
}

/** Keeps other keys (ceiling, localRoot) intact. */
export function setLocalToolPermission(p: PermissionLevel): void {
  writeFileSync(dataFile('settings.json'), JSON.stringify({ ...read(), localToolPermission: p }, null, 2), { mode: 0o600 })
}
