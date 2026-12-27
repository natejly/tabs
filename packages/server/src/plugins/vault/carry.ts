import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import type { Ctx } from '../../ctx.js'
import { deps, keepKey, openWith, savedKey } from './secure.js'

/** The vault key's way from one Mac to the next: `backupSecrets` hands it to a backup, `restoreSecrets` puts it in the Keychain for the restored folder. */
export function backupSecrets(ctx: Ctx): Record<string, string> | undefined {
  let key: Buffer | undefined
  try { key = savedKey(ctx) } catch { throw new Error('The vault key could not be read from the Keychain, so this backup cannot open saved passwords, cards and keys on another computer. Unlock the Keychain, then back up again.') }
  return key && { key: key.toString('base64') }
}

const CLOSED = "The vault's saved passwords, cards and keys can't be opened in the restored folder"

export function restoreSecrets(ctx: Ctx, targetRoot: string, values?: Record<string, string>): string | undefined {
  const sealed = prepare(ctx, targetRoot)
  const opens = (k: Buffer) => (s: string) => { try { openWith(k, s); return true } catch { return false } }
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

/**
 * Returns every value in the restored database that needs the Keychain key (any plugin may use `sealV`), and lets that folder set up Touch ID again: the old Mac's device key
 * cannot be read on another one, and without a new one no card there could ever be shown or used.
 */
function prepare(ctx: Ctx, root: string): string[] {
  const db = new Database(path.join(root, 'server.db'), { fileMustExist: true }) // not read-only: that leaves -wal and -shm files behind
  try {
    const have = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[])
    const out: string[] = []
    for (const t of ctx.plugins.list().flatMap((p) => p.collections ?? []).filter((x) => have.has(x))) {
      for (const d of db.prepare(`SELECT data FROM ${t} WHERE data LIKE '%"k1:%'`).pluck().iterate() as Iterable<string>) for (const m of d.matchAll(/"(k1:[A-Za-z0-9+/]{38,}={0,2})"/g)) out.push(m[1]!)
    }
    if (have.has('vault_meta')) db.prepare("DELETE FROM vault_meta WHERE id = 'touchid'").run()
    return out
  } finally {
    db.close()
    fs.rmSync(path.join(root, 'touchid.key'), { force: true })
  }
}
