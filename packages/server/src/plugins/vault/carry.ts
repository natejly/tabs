import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import type { Ctx } from '../../ctx.js'
import { deps, keepKey, openWith, savedKey } from './secure.js'

/** The vault key's way from one Mac to the next: `backupSecrets` hands it to a backup, `restoreSecrets` puts it in the Keychain for the restored folder. */
export async function backupSecrets(ctx: Ctx, note: (line: string) => void): Promise<Record<string, string> | undefined> {
  const found = await scan(ctx, ctx.db) // before the key: one made meanwhile is then never missing for a value that was seen
  let key: Buffer | undefined
  try { key = savedKey(ctx) } catch { throw new Error('The vault key could not be read from the Keychain, so this backup cannot open saved passwords, cards and keys on another computer. Unlock the Keychain, then back up again.') }
  const sealed = [...found.own, ...found.bots]
  const fits = !!key && sealed.some(opens(key))
  const shut = unopened(found, key)
  // The key is looked up by the folder's path, so a renamed folder finds none, or a new one that opens only what was saved since. Said now, while the right key may still be on this Mac.
  if (shut) {
    const again = shut.own ? 'enter them again in the vault' : "sign those Bots out of the sites in Settings > Browser or in the Bot's Details, then give them the logins again"
    note(`${shut.what} can't be opened on this computer, so this backup can't open them either: ${!deps.enabled()
      ? `their key is in a Mac's Keychain. To fix it, ${again}${shut.own ? ', or make the backup on that Mac' : ''}.`
      // Moving the folder back is no help for Bots' logins alone once other values use the new key: it would close those instead.
      : `the Keychain has no key that fits them. ${shut.own || !fits ? 'If the data folder was renamed or moved, move it back, then back up again. If not' : 'To fix it'}, ${again}.`}`)
  }
  if (found.unread) note('Part of the saved data could not be read, so some passwords, cards and keys may not open from this backup. The database may be damaged: keep a copy of an older backup.')
  // A key that opens nothing is the wrong one, unless what it opens may be in the part that could not be read.
  return key && (fits || !sealed.length || found.unread) ? { key: key.toString('base64') } : undefined
}

const opens = (k: Buffer) => (s: string): boolean => { try { openWith(k, s); return true } catch { return false } }

export async function restoreSecrets(ctx: Ctx, targetRoot: string, values?: Record<string, string>): Promise<string | undefined> {
  const found = await prepare(ctx, targetRoot)
  const sealed = [...found.own, ...found.bots]
  const given = Buffer.from(values?.key ?? '', 'base64')
  let key: Buffer | undefined = given.length === 32 ? given : undefined
  // A backup from before it held the key, or one that could not tell which key fits: this computer's own key still does when the backup was made here.
  if (!key || !sealed.some(opens(key))) try { const own = savedKey(ctx); if (own && sealed.some(opens(own))) key = own } catch { /* locked: said below */ }
  let kept = false
  if (key && deps.enabled()) try { keepKey(targetRoot, key); kept = true } catch { /* said below */ }
  const shut = unopened(found, kept ? key : undefined)
  const lines: string[] = []
  if (shut) lines.push(`${shut.what} can't be opened in the restored folder: ${
    !key ? 'this backup does not hold their key. Restore a newer backup, or add them again there.'
    : !deps.enabled() ? "their key belongs in a Mac's Keychain, and this computer has none. Restore on a Mac to use them."
    : !kept ? 'the Keychain did not take their key. Unlock the Keychain, then restore again into a new folder.'
    : 'they were saved with another key. Add those again there.'}`)
  if (found.unread) lines.push('Part of the restored data could not be read, so some passwords, cards and keys may not open there. The database may be damaged: try an older backup.')
  return lines.join(' ') || undefined
}

/** The values in a database that need the Keychain key. `own`: the vault's entries. `bots`: every other table; today those are the logins and cookies saved for Bots. */
interface Found { own: string[]; bots: string[]; /** Vault entries sealed with the key file, which is in the data folder and so in the backup. */ byFile: number; /** A table could not be read. */ unread: boolean }

/** Which of them `k` leaves shut, as the start of a line for the owner. Bots' logins are named once the vault's own entries open: what brings those back often brings back both. */
function unopened(f: Found, k: Buffer | undefined): { own: boolean; what: string } | undefined {
  const shut = (vals: string[]) => (k ? vals.filter((v) => !opens(k)(v)) : vals).length
  const n = shut(f.own)
  if (n) return { own: true, what: `${n < f.own.length + f.byFile ? 'Some of the' : 'The'} vault's saved passwords, cards and keys` }
  return shut(f.bots) ? { own: false, what: 'Some logins saved for Bots' } : undefined
}

const OWN = 'vault_secrets'
/** Looks through every plugin's tables (any plugin may use `sealV`), one at a time. One that cannot be read never hides the rest. */
async function scan(ctx: Ctx, db: Database.Database): Promise<Found> {
  const f: Found = { own: [], bots: [], byFile: 0, unread: false }
  const have = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[])
  for (const t of ctx.plugins.list().flatMap((p) => p.collections ?? []).filter((x) => have.has(x))) {
    await new Promise((r) => setImmediate(r))
    const out = t === OWN ? f.own : f.bots
    try {
      for (const d of db.prepare(`SELECT data FROM ${t} WHERE data LIKE '%"k1:%'`).pluck().iterate() as Iterable<string>) for (const m of d.matchAll(/"(k1:[A-Za-z0-9+/]{38,}={0,2})"/g)) out.push(m[1]!)
      if (t === OWN) f.byFile = db.prepare(`SELECT count(*) FROM ${t} WHERE data LIKE '%"sealed":"v1:%'`).pluck().get() as number
    } catch { f.unread = true }
  }
  return f
}

/**
 * Returns what the restored database holds, and lets that folder set up Touch ID again: the old Mac's device key cannot be read on another one, and without a new one no
 * card there could ever be shown or used.
 */
async function prepare(ctx: Ctx, root: string): Promise<Found> {
  const db = new Database(path.join(root, 'server.db'), { fileMustExist: true }) // not read-only: that leaves -wal and -shm files behind
  try {
    const found = await scan(ctx, db)
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vault_meta'").get()) db.prepare("DELETE FROM vault_meta WHERE id = 'touchid'").run()
    return found
  } finally {
    db.close()
    fs.rmSync(path.join(root, 'touchid.key'), { force: true })
  }
}
