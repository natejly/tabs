import fs from 'node:fs'
import path from 'node:path'

/** realpath, resolving only the part that exists (a file about to be created still lives under its real parent). */
export const real = (p: string): string => {
  try { return fs.realpathSync(p) } catch { const d = path.dirname(p); return d === p ? p : path.join(real(d), path.basename(p)) }
}
