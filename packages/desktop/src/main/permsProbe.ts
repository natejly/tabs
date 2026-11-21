import { accessSync, constants } from 'node:fs'
import { join } from 'node:path'
import type { PermState } from '@boathouse/protocol'

/** Electron's media status string -> our three states ('not-determined' means the prompt has not run yet). */
export const micState = (platform: string, raw: string): PermState =>
  platform !== 'darwin' || raw === 'granted' ? 'granted' : raw === 'not-determined' ? 'unknown' : 'denied'

/** Full Disk Access has no query API; the TCC database is unreadable without it, so a successful read means granted. */
export function filesState(platform: string, home: string, access: (p: string, mode: number) => void = accessSync): PermState {
  if (platform !== 'darwin') return 'granted'
  try { access(join(home, 'Library/Application Support/com.apple.TCC/TCC.db'), constants.R_OK); return 'granted' } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'unknown' : 'denied'
  }
}

/** Electron cannot read the notification grant. Unsupported = denied; otherwise unknown until the test notification was shown once this run. */
export const notifState = (supported: boolean, asked: boolean): PermState => (!supported ? 'denied' : asked ? 'granted' : 'unknown')
