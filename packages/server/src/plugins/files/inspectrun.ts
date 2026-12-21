import { epubChapter, listArchive, readEntry, sqlitePage } from './inspect.js'
import { decryptOffice, PasswordError, unlockOdf } from './unlock.js'

/**
 * The inspectors read bytes a stranger made (an upload, an email attachment), so they run in a worker thread (inspect.worker.ts): a file that loops, inflates or queries forever
 * stalls that thread until the timeout kills it, never the server. The worker answers with one of these, and `inspectIn` (inspectjob.ts) turns it back into a value or the same errors the inspectors throw.
 */
export type Job =
  | { fn: 'list'; name: string; password?: string }
  | { fn: 'entry'; name: string; entry: string; password?: string }
  | { fn: 'sqlite'; table?: string; page?: number }
  | { fn: 'epub'; chapter?: number }
  | { fn: 'office'; password?: string }
  | { fn: 'odf'; password?: string }
export type Out = { v: unknown } | { pw: 'needed' | 'wrong' } | { error: string }

/** Runs inside the worker. */
export async function runInspect(job: Record<string, unknown>, bytes: Buffer): Promise<Out> {
  const j = job as Job
  try {
    if (j.fn === 'list') return { v: await listArchive(bytes, j.name, j.password) }
    if (j.fn === 'entry') return { v: await readEntry(bytes, j.name, j.entry, j.password) }
    if (j.fn === 'sqlite') return { v: sqlitePage(bytes, j.table, j.page) }
    if (j.fn === 'epub') return { v: await epubChapter(bytes, j.chapter) }
    if (j.fn === 'office') return { v: decryptOffice(bytes, j.password) } // up to a million key-stretch rounds: never on the server's own thread
    if (j.fn === 'odf') return { v: await unlockOdf(bytes, j.password) }
    return { error: 'Unknown inspector' }
  } catch (e) { return e instanceof PasswordError ? { pw: e.incorrect ? 'wrong' : 'needed' } : { error: (e as Error).message } }
}
