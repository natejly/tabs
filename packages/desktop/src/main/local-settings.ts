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

/** Keeps other keys (ceiling, localRoot) intact. */
export function setLocalToolPermission(p: PermissionLevel): void {
  writeFileSync(dataFile('settings.json'), JSON.stringify({ ...read(), localToolPermission: p }, null, 2), { mode: 0o600 })
}
