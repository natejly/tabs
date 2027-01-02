import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HttpError } from '../../util.js'

/**
 * A file that goes to the agent by path (a binary, a video, a long text). The store sits in the data folder, which no session may read, so the agent gets a copy of its own under the temp folder:
 * one folder per user and session, private, and never a place a planted link can redirect.
 */
const base = (): string => path.join(os.tmpdir(), `tabs-attach-${process.getuid?.() ?? 'u'}`)

/** A plain folder of this user's own, made if missing; anything else at the name is refused. */
export function own(dir: string): string {
  try { fs.mkdirSync(dir, { mode: 0o700 }) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
  const st = fs.lstatSync(dir)
  if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid())) throw new HttpError(409, 'The temporary folder is not safe to use.')
  return dir
}

export function handOut(sid: string, id: string, name: string, bytes: Buffer): string {
  const to = path.join(own(path.join(own(base()), sid)), `${id.slice(0, 8)}-${name.replace(/[\\/"<>\x00-\x1f]/g, '_').slice(-120)}`)
  fs.rmSync(to, { force: true }) // a copy the agent changed is replaced, never written through
  fs.writeFileSync(to, bytes, { mode: 0o600, flag: 'wx' })
  return to
}

export const dropHandOuts = (sid: string): void => fs.rmSync(path.join(base(), sid), { recursive: true, force: true })
