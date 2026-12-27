// Node-only (subpath export): what reading another browser's profile needs on Linux. The system keyring through libsecret's `secret-tool`, and SQLite without a /usr/bin/sqlite3.
import { execFile } from 'node:child_process'

/** `no-tool`: secret-tool is not installed. `missing`: the keyring holds no key for that browser. `unavailable`: locked, its prompt closed, or no keyring service. */
export type SecretLookup = { state: 'found'; secret: string } | { state: 'missing' | 'no-tool' | 'unavailable' }

/** The browser's "Safe Storage" item (attribute `application`). A locked keyring shows the system's unlock prompt, so the wait is long. */
export const lookupSecret = (application: string, tool = 'secret-tool'): Promise<SecretLookup> => new Promise((done) => {
  execFile(tool, ['lookup', 'application', application], { timeout: 120_000 }, (e, out, err) => {
    if (!e && out) return done({ state: 'found', secret: out.replace(/\n$/, '') })
    if ((e as NodeJS.ErrnoException | null)?.code === 'ENOENT') return done({ state: 'no-tool' })
    done({ state: e && (String(err).trim() || e.killed) ? 'unavailable' : 'missing' }) // not found is a silent exit 1
  })
})

/** Why `count` keyring-protected values of `name` were left behind, in the owner's words. */
export function keyringNote(state: SecretLookup['state'], count: number, name: string): string {
  const what = `${count} saved item${count === 1 ? ' is' : 's are'} locked with your system keyring`
  if (state === 'no-tool') return `${what}, and reading it needs the secret-tool program, which is not installed. Install it (on Ubuntu: sudo apt install libsecret-tools), then import again.`
  if (state === 'missing') return `${what}, but the keyring has no key for ${name}. Open ${name} once on this computer, then import again.`
  return `${what}, and it could not be opened (locked, or its prompt was closed). Unlock it, then import again.`
}

/** True for a hex() value that only the keyring's key opens. */
export const needsKeyring = (hex: unknown): boolean => String(hex ?? '').startsWith('763131') // "v11"

/** One SELECT on a private copy of a database, with Node's own SQLite. */
export async function sqliteRows(db: string, sql: string): Promise<Record<string, unknown>[]> {
  const { DatabaseSync } = await import('node:sqlite')
  const d = new DatabaseSync(db)
  try {
    const q = d.prepare(sql)
    q.setReadBigInts(true) // Chrome's microsecond times are past 2^53
    return q.all().map((r) => Object.fromEntries(Object.entries(r as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])))
  } finally { d.close() }
}
