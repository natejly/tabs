import { ExtractError, runEntry } from '../../uploads/extract.js'
import { PasswordError } from './unlock.js'
import type { Job, Out } from './inspectrun.js'

export type { Job }

/** From the server: the result of `job`, a PasswordError when it needs or did not get a password, or an Error that says why it could not be read (a timeout reads as "took too long"). The inspectors run in the plugin's own worker entry (inspect.worker.ts; a bundled app gets it as inspect.worker.mjs, see scripts/package.mjs). */
export async function inspectIn<T>(job: Job, bytes: Buffer, ms = 20_000): Promise<T> {
  let out: Out
  try { out = await runEntry<Out>(new URL('./inspect.worker.ts', import.meta.url), 'inspect.worker', { job, bytes: new Uint8Array(bytes) }, ms) } catch (e) { throw e instanceof ExtractError ? new Error(e.message) : e }
  if ('pw' in out) throw new PasswordError(out.pw === 'wrong')
  if ('error' in out) throw new Error(out.error)
  return out.v as T
}
