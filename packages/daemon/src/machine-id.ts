import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readPrivateText, writePrivateText } from './state.js'

/** This computer's id: env override, else <root>/machine-id (created once). Shared by the daemon and `boathouse-daemon join` so both name the same computer. */
export function machineId(root: string): string {
  if (process.env.BOATHOUSE_MACHINE_ID) return process.env.BOATHOUSE_MACHINE_ID
  const f = join(root, 'machine-id')
  try { return readPrivateText(f) || mint() } catch { return mint() }
  function mint() { const id = randomUUID(); writePrivateText(f, id); return id }
}
