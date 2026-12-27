import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import type { Ctx } from '../../ctx.js'
import { deps, keepKey, openWith, savedKey } from './secure.js'

/** The vault key's way from one Mac to the next: `backupSecrets` hands it to a backup, `restoreSecrets` puts it in the Keychain for the restored folder. */
export async function backupSecrets(ctx: Ctx, note: (line: string) => void): Promise<Record<string, string> | undefined> {
  const sealed: string[] = []
  for (const vals of sealedIn(ctx, ctx.db)) { sealed.push(...vals); await new Promise((r) => setImmediate(r)) }
  let key: Buffer | undefined
  try { key = savedKey(ctx) } catch { throw new Error('The vault key could not be read from the Keychain, so this backup cannot open saved passwords, cards and keys on another computer. Unlock the Keychain, then back up again.') }
  // The key is looked up by the folder's path, so a renamed folder finds none, or a new one that opens nothing. Said now, while the right key may still be on this Mac.
  const open = key ? sealed.filter(opens(key)).length : 0
  if (open < sealed.length) note(open
    ? "Some of the vault's saved passwords, cards and keys can't be opened with this computer's vault key, so this backup can't open them either. Add those again in the vault, then back up again."
    : `The vault's saved passwords, cards and keys can't be opened on this computer, so this backup can't open them either: ${deps.enabled()
      ? 'the Keychain has no key that fits them. If the data folder was renamed or moved, move it back, then back up again.'
      : "their key is in a Mac's Keychain. Make the backup on that Mac."}`)
  return key && (open || !sealed.length) ? { key: key.toString('base64') } : undefined
}

const opens = (k: Buffer) => (s: string): boolean => { try { openWith(k, s); return true } catch { return false } }
const CLOSED = "The vault's saved passwords, cards and keys can't be opened in the restored folder"

export function restoreSecrets(ctx: Ctx, targetRoot: string, values?: Record<string, string>): string | undefined {
  const sealed = prepare(ctx, targetRoot)
  const given = Buffer.from(values?.key ?? '', 'base64')
  let key: Buffer | undefined = given.length === 32 ? given : undefined
  // A backup from before it held the key: this computer's own key still fits when the backup was made here.
  if (!key) try { const own = savedKey(ctx); if (own && sealed.some(opens(own))) key = own } catch { /* locked: said below */ }
  let kept = false
  if (key && deps.enabled()) try { keepKey(targetRoot, key); kept = true } catch { /* said below */ }
  if (!sealed.length) return undefined
  if (!key) return `${CLOSED}: this backup does not hold their key. Restore a newer backup, or add them again there.`
  if (!deps.enabled()) return `${CLOSED}: their key belongs in a Mac's Keychain, and this computer has none. Restore on a Mac to use them.`
  if (!kept) return `${CLOSED}: the Keychain did not take their key. Unlock the Keychain, then restore again into a new folder.`
  return sealed.every(opens(key)) ? undefined : "Some of the vault's saved passwords, cards and keys can't be opened in the restored folder: they were saved with another key. Add those again there."
}

/** Every value in `db` that needs the Keychain key (any plugin may use `sealV`), one table at a time. */
function* sealedIn(ctx: Ctx, db: Database.Database): Generator<string[]> {
  const have = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[])
  for (const t of ctx.plugins.list().flatMap((p) => p.collections ?? []).filter((x) => have.has(x))) {
    const out: string[] = []
    for (const d of db.prepare(`SELECT data FROM ${t} WHERE data LIKE '%"k1:%'`).pluck().iterate() as Iterable<string>) for (const m of d.matchAll(/"(k1:[A-Za-z0-9+/]{38,}={0,2})"/g)) out.push(m[1]!)
    yield out
  }
}

/**
 * Returns the restored database's sealed values, and lets that folder set up Touch ID again: the old Mac's device key cannot be read on another one, and without a new one no
 * card there could ever be shown or used.
 */
function prepare(ctx: Ctx, root: string): string[] {
  const db = new Database(path.join(root, 'server.db'), { fileMustExist: true }) // not read-only: that leaves -wal and -shm files behind
  try {
    const out = [...sealedIn(ctx, db)].flat()
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vault_meta'").get()) db.prepare("DELETE FROM vault_meta WHERE id = 'touchid'").run()
    return out
  } finally {
    db.close()
    fs.rmSync(path.join(root, 'touchid.key'), { force: true })
  }
}
