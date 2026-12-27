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
  const [own, bots] = opened(found, key)
  const shut = unopened(found, key)
  // The key is looked up by the folder's path, so a renamed folder finds none, or a new one that opens only what was saved since. Said now, while the right key may still be on this Mac.
  if (shut) {
    const again = shut.own ? 'enter them again in the vault' : "sign those Bots out of the sites in Settings > Browser or in the Bot's Details, then give them the logins again"
    // Moving the folder back closes what the key it has now opens. It comes first when that is nothing, second and with its price when it is something, and not at all when it would shut the vault for a Bot's login.
    const moved = 'If the data folder was renamed or moved, '
    note(`${shut.what} can't be opened on this computer, so this backup can't open them either: ${
      !deps.enabled() ? `their key is in a Mac's Keychain. To fix it, ${again}${shut.own ? ', or make the backup on that Mac' : ''}.`
      : `the Keychain has no key that fits them. ${
        !own && (shut.own || !bots) ? `${moved}move it back, then back up again. If not, ${again}.`
        : `To fix it, ${again}.${shut.own || !own ? ` ${moved}moving it back opens them too, but what was saved since then stops opening.` : ''}`}`}`)
  }
  if (found.unread) note('Part of the saved data could not be read, so some passwords, cards and keys may not open from this backup. The database may be damaged: keep a copy of an older backup.')
  // A key that opens nothing is the wrong one, unless what it opens may be in the part that could not be read.
  return key && (own + bots || !shut || found.unread) ? { key: key.toString('base64') } : undefined
}

const opens = (k: Buffer | undefined, s: string): boolean => { try { return !!k && (openWith(k, s), true) } catch { return false } }
/** How many of the vault's own entries and of the Bots' values `k` opens. */
const opened = (f: Found, k: Buffer | undefined): [number, number] => [f.own.filter((v) => opens(k, v)).length, f.bots.filter((b) => opens(k, b.v)).length]

export async function restoreSecrets(ctx: Ctx, targetRoot: string, values?: Record<string, string>): Promise<string | undefined> {
  const found = await prepare(ctx, targetRoot)
  const given = Buffer.from(values?.key ?? '', 'base64')
  let key: Buffer | undefined = given.length === 32 ? given : undefined
  // This computer's own key instead, when it opens more: the backup may be from before it held the key, or was made here after its folder was renamed and holds a newer one.
  // The vault's entries count first: a Bot can be given a login again.
  if (!key || unopened(found, key)) try {
    const mine = savedKey(ctx), [own, bots] = opened(found, key), [own2, bots2] = opened(found, mine)
    if (own2 > own || (own2 === own && bots2 > bots)) key = mine
  } catch { /* locked: said below */ }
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
interface Found { own: string[]; bots: { v: string; bot: string | null }[]; /** Vault entries sealed with the key file, which is in the data folder and so in the backup. */ byFile: number; /** Bots' names by id. */ names: Map<string, string>; /** A table could not be read. */ unread: boolean }

/** Which of them `k` leaves shut, as the start of a line for the owner. Bots' logins are named once the vault's own entries open: what brings those back often brings back both. */
function unopened(f: Found, k: Buffer | undefined): { own: boolean; what: string } | undefined {
  const n = f.own.filter((v) => !opens(k, v)).length
  if (n) return { own: true, what: `${n < f.own.length + f.byFile ? 'Some of the' : 'The'} vault's saved passwords, cards and keys` }
  const bots = f.bots.filter((b) => !opens(k, b.v))
  if (!bots.length) return undefined
  const who = [...new Set(bots.flatMap((b) => f.names.get(b.bot ?? '') ?? []))]
  return { own: false, what: `Some logins saved for Bots${who.length ? ` (${who.slice(0, 5).join(', ')}${who.length > 5 ? ` and ${who.length - 5} more` : ''})` : ''}` }
}

const OWN = 'vault_secrets'
/** Looks through every plugin's tables (any plugin may use `sealV`), one at a time. One that cannot be read never hides the rest. */
async function scan(ctx: Ctx, db: Database.Database): Promise<Found> {
  const f: Found = { own: [], bots: [], byFile: 0, names: new Map(), unread: false }
  const have = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[])
  for (const t of ctx.plugins.list().flatMap((p) => p.collections ?? []).filter((x) => have.has(x))) {
    await new Promise((r) => setImmediate(r))
    try {
      for (const r of db.prepare(`SELECT agent_id bot, data FROM ${t} WHERE data LIKE '%"k1:%'`).iterate() as Iterable<{ bot: string | null; data: string }>)
        for (const m of r.data.matchAll(/"(k1:[A-Za-z0-9+/]{38,}={0,2})"/g)) t === OWN ? f.own.push(m[1]!) : f.bots.push({ v: m[1]!, bot: r.bot })
      if (t === OWN) f.byFile = db.prepare(`SELECT count(*) FROM ${t} WHERE data LIKE '%"sealed":"v1:%'`).pluck().get() as number
    } catch { f.unread = true }
  }
  try {
    const name = db.prepare("SELECT json_extract(data, '$.name') FROM agents WHERE id = ?").pluck()
    for (const id of new Set(f.bots.map((b) => b.bot))) { const n = name.get(id); if (typeof n === 'string') f.names.set(id!, n) }
  } catch { /* the line then has no names */ }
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
    // A table that cannot be changed is said like one that cannot be read. It must not keep the key out of the restored folder.
    try { if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vault_meta'").get()) db.prepare("DELETE FROM vault_meta WHERE id = 'touchid'").run() } catch { found.unread = true }
    return found
  } finally {
    db.close()
    fs.rmSync(path.join(root, 'touchid.key'), { force: true })
  }
}
