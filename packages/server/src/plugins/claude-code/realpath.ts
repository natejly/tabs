import fs from 'node:fs'
import path from 'node:path'

/** realpath, resolving only the part that exists (a file about to be created still lives under its real parent). */
export const real = (p: string): string => {
  if (fs.existsSync(p)) try { return fs.realpathSync(p) } catch { /* unreadable: by its parent */ } // asked first: most of the secret folders are not here, and a thrown ENOENT for each made every check slow
  const d = path.dirname(p)
  return d === p ? p : path.join(real(d), path.basename(p))
}
