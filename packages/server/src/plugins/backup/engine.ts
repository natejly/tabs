import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { checkOf, deriveKey, hmac, seal, secretsKey, sha256, unseal, type Kdf, type KeyStore } from './crypto.js'
import crypto from 'node:crypto'
import { LOCK_FILE, LOCK_NOTE } from '@boathouse/protocol/datalock'

export type Mode = 'keychain' | 'passphrase'
export interface RepoJson { v: 1; mode: Mode; kdf?: Kdf; check: string }
export interface Entry { path: string; size: number; mode: number; mtime: number; sha256: string; object: string }
export const REPO_DIR = 'Boathouse Backups'

/** What plugins keep outside the data folder: plugin id -> its named values. */
export type Secrets = Record<string, Record<string, string>>
/**
 * The entry that holds `Secrets`. It is an ordinary entry with an ordinary object, so an older Tabs verifies, copies and restores the snapshot as before; that one writes it
 * out as a file, so the bytes are sealed under a key of their own first (`secretsKey`). This version never writes it to a folder and never reads it from one.
 */
export const SECRETS_ENTRY = 'backup-secrets.sealed'
const SecretsJson = z.object({ v: z.literal(1), plugins: z.record(z.record(z.string())) })

const SEAL_OVERHEAD = 28 // iv(12) + tag(16): an object file is exactly this much longer than its plaintext
const syncDir = (dir: string) => {
  try { const fd = fs.openSync(dir, 'r'); try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) } } catch { /* some filesystems refuse to sync a folder */ }
}
/** Durable before visible: the bytes are fsynced, then renamed, then the folder entry is fsynced, so a power cut never leaves a truncated file under the final name. */
const writeAtomic = (file: string, data: Buffer) => {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  const fd = fs.openSync(tmp, 'w', 0o600)
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  fs.renameSync(tmp, file)
  syncDir(dir)
}
const yieldLoop = () => new Promise<void>((r) => setImmediate(r))
const objPath = (repo: string, name: string) => path.join(repo, 'objects', name.slice(0, 2), `${name}.bin`)
const snapDir = (repo: string) => path.join(repo, 'snapshots')

/**
 * Find (or, with `create`, make) the repo and return its key. A passphrase that opens it is cached in the keychain
 * so scheduled runs work; the passphrase itself is never kept.
 */
export async function openRepo(repo: string, o: { create: boolean; mode: Mode; kdf?: Kdf; passphrase?: string; keys: KeyStore; account: string; foreign?: boolean }): Promise<Buffer> {
  const file = path.join(repo, 'repo.json')
  const existing: RepoJson | undefined = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined
  if (!existing && !o.create) throw new Error('No backup found here')
  const mode = existing?.mode ?? o.mode
  const kdf = existing?.kdf ?? (mode === 'passphrase' ? o.kdf : undefined)
  // One keychain item per mode, so switching modes never overwrites a key an existing repo still needs.
  const acct = mode === 'passphrase' ? `${o.account}.passphrase` : o.account
  let key: Buffer | undefined
  if (mode === 'passphrase') {
    if (o.passphrase) key = deriveKey(o.passphrase, kdf!)
    else key = await o.keys.get(acct)
    if (!key) throw new Error('Enter the backup passphrase')
  } else {
    key = await o.keys.get(acct)
    if (!key && !existing) { key = crypto.randomBytes(32); await o.keys.set(acct, key) }
    if (!key) throw new Error('The backup key is not stored on this computer, so this backup cannot be opened here')
  }
  if (existing) {
    if (existing.check !== checkOf(key)) throw new Error(mode === 'passphrase' ? 'Wrong passphrase' : 'The saved key does not match this backup')
  } else {
    writeAtomic(file, Buffer.from(JSON.stringify({ v: 1, mode, ...(kdf ? { kdf } : {}), check: checkOf(key) } satisfies RepoJson, null, 1)))
  }
  if (mode === 'passphrase' && o.passphrase && !o.foreign) await o.keys.set(acct, key) // a foreign repo's key is never cached
  return key
}

/** Every file to back up, as paths relative to the data root. server.db is handled separately (online copy). */
export function listFiles(root: string, skip: string[]): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    let ents: fs.Dirent[]
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch (e) { if (dir === root) throw e; return void out.push(path.relative(root, dir) + path.sep) } // not fatal: `backup` finds out whether it vanished or cannot be read
    for (const e of ents) {
      if (dir === root && (e.name === LOCK_FILE || e.name === LOCK_NOTE)) continue // reading the lock file here would free the lock (datalock.ts)
      const abs = path.join(dir, e.name)
      const rel = path.relative(root, abs)
      if (e.isSymbolicLink() || skip.some((s) => abs === s || abs.startsWith(s + path.sep))) continue
      if (dir === root && ['server.db', 'server.db-wal', 'server.db-shm', 'logs', 'backups', 'whisper', 'models', 'mcp-scratch', SECRETS_ENTRY].includes(e.name)) continue // models and speech weights are re-downloadable and huge; mcp-scratch is a local MCP server's throwaway HOME and package caches
      if (e.name.endsWith('.part') || e.name.startsWith('backup-tmp-') || (e.name.endsWith('.log') && path.dirname(rel) === 'jobs')) continue
      if (e.isDirectory()) walk(abs)
      else if (e.isFile()) out.push(rel)
    }
  }
  walk(root)
  return out
}

/** A file that is not in the snapshot, and why: over what one read can hold (2 GB), or not readable. A folder that could not be read ends in a slash. */
export interface LeftOut { path: string; why: 'large' | 'read' }
export interface BackupResult { snapshot: string; files: number; newObjects: number; added: string[]; skipped: LeftOut[] }

/**
 * One snapshot: `db` is a consistent copy of server.db (path), `files` are data-root-relative. A file whose size and mtime match the newest
 * snapshot is not read again (when its object is still there at the right size). Yields between files so the server stays responsive.
 * Pruning is separate: only a snapshot that verified may push older ones out.
 */
export async function backup(repo: string, key: Buffer, root: string, dbCopy: string, files: string[], secrets: Secrets = {}): Promise<BackupResult> {
  const entries: Entry[] = []
  const added: string[] = []
  const skipped: LeftOut[] = []
  const prev = new Map<string, Entry>()
  const last = snapshots(repo)[0]
  if (last) try { for (const e of readSnapshot(repo, key, last)) prev.set(e.path, e) } catch { /* unreadable: read everything */ }
  const intact = (object: string, size: number) => { try { return fs.statSync(objPath(repo, object)).size === size + SEAL_OVERHEAD } catch { return false } }
  const put = (p: string, buf: Buffer, mode: number, mtime: number) => {
    const sum = sha256(buf)
    const object = hmac(key, sum)
    if (!intact(object, buf.length)) { writeAtomic(objPath(repo, object), seal(key, buf)); added.push(object) } // missing or the wrong size (truncated): written again
    entries.push({ path: p, size: buf.length, mode, mtime, sha256: sum, object })
  }
  const add = async (rel: string, abs: string, reuse: boolean) => {
    const p = rel.split(path.sep).join('/')
    const st = fs.statSync(abs)
    const old = prev.get(p)
    if (reuse && old && old.size === st.size && old.mtime === st.mtimeMs && intact(old.object, old.size)) return void entries.push({ ...old, mode: st.mode & 0o777 })
    await yieldLoop()
    put(p, fs.readFileSync(abs), st.mode & 0o777, st.mtimeMs)
  }
  await add('server.db', dbCopy, false)
  for (const f of files) {
    try { await add(f, path.join(root, f), true) } catch (e) {
      const { code, path: at } = e as NodeJS.ErrnoException
      if (at?.startsWith(repo + path.sep)) throw e // the backup folder's own trouble, not this file's
      if (code === 'ENOENT') continue // deleted since the list was made: nothing is missing
      const large = code === 'ERR_FS_FILE_TOO_LARGE' || code === 'ERR_OUT_OF_RANGE'
      const folder = f.endsWith(path.sep) // could not be listed: whatever the reason (a dead mount gives EIO or ENOTCONN), the rest is still backed up
      if (large || folder || code === 'EACCES' || code === 'EPERM' || code === 'EISDIR') skipped.push({ path: f.split(path.sep).join('/'), why: large ? 'large' : 'read' }) // one bad file never fails the whole snapshot
      else throw e
    }
  }
  const count = entries.length
  if (Object.keys(secrets).length) put(SECRETS_ENTRY, seal(secretsKey(key), Buffer.from(JSON.stringify({ v: 1, plugins: secrets } satisfies z.infer<typeof SecretsJson>))), 0o600, Date.now())
  const snapshot = new Date().toISOString().replace(/:/g, '-')
  writeAtomic(path.join(snapDir(repo), `${snapshot}.bin`), seal(key, Buffer.from(JSON.stringify(entries))))
  return { snapshot, files: count, newObjects: added.length, added, skipped }
}

/** Newest first. One dated over a day ahead was made while the clock was wrong: it comes last, as with the daily database copies, so it cannot pass for the newest or push a new one out. */
export const snapshots = (repo: string): string[] => {
  if (!fs.existsSync(snapDir(repo))) return []
  const all = fs.readdirSync(snapDir(repo)).filter((f) => f.endsWith('.bin')).map((f) => f.slice(0, -4)).sort().reverse()
  const ahead = new Date(Date.now() + 24 * 3600_000).toISOString().replace(/:/g, '-')
  return [...all.filter((id) => id <= ahead), ...all.filter((id) => id > ahead)]
}

const SNAP = /^[\w.-]+$/
export function readSnapshot(repo: string, key: Buffer, id: string): Entry[] {
  if (!SNAP.test(id)) throw new Error('Bad snapshot id')
  const f = path.join(snapDir(repo), `${id}.bin`)
  if (!fs.existsSync(f)) throw new Error('No such snapshot')
  try { return JSON.parse(unseal(key, fs.readFileSync(f)).toString('utf8')) } catch { throw new Error('The snapshot is damaged or the key is wrong') }
}

/** A snapshot that failed verification stops counting as one (so it can never push a good one out) and its damaged objects go, so the next run writes them again. */
export function quarantine(repo: string, id: string, errors: { object?: string }[]): void {
  for (const e of errors) if (e.object) fs.rmSync(objPath(repo, e.object), { force: true })
  try { fs.renameSync(path.join(snapDir(repo), `${id}.bin`), path.join(snapDir(repo), `${id}.bad`)) } catch { /* already gone */ }
}

/** Keeps the newest `keep` verified snapshots (quarantined ones never count), then removes objects nothing references. Returns how many snapshots went. */
export function prune(repo: string, key: Buffer, keep: number): number {
  const all = snapshots(repo)
  const drop = all.slice(Math.max(1, keep))
  if (fs.existsSync(snapDir(repo))) for (const f of fs.readdirSync(snapDir(repo))) if (f.endsWith('.bad')) fs.rmSync(path.join(snapDir(repo), f), { force: true })
  for (const id of drop) fs.rmSync(path.join(snapDir(repo), `${id}.bin`), { force: true })
  const live = new Set<string>()
  for (const id of all.slice(0, Math.max(1, keep))) {
    try { for (const e of readSnapshot(repo, key, id)) live.add(e.object) } catch { quarantine(repo, id, []) } // one damaged snapshot must not block collection; it stops counting and goes at the next prune
  }
  const dir = path.join(repo, 'objects')
  if (fs.existsSync(dir)) for (const h of fs.readdirSync(dir)) for (const f of fs.readdirSync(path.join(dir, h))) if (!live.has(f.replace(/\.bin$/, ''))) fs.rmSync(path.join(dir, h, f), { force: true })
  return drop.length
}

function readObject(repo: string, key: Buffer, e: Entry): Buffer {
  const plain = unseal(key, fs.readFileSync(objPath(repo, e.object)))
  if (sha256(plain) !== e.sha256) throw new Error('content does not match its hash')
  return plain
}

/** Decrypts and hash-checks the objects of a snapshot (only `only`, when given). Never throws for a bad object: it lists it. */
export async function verify(repo: string, key: Buffer, id: string, only?: Set<string>): Promise<{ snapshot: string; ok: boolean; checked: number; errors: { path: string; error: string; object: string }[] }> {
  const errors: { path: string; error: string; object: string }[] = []
  let checked = 0
  for (const e of readSnapshot(repo, key, id)) {
    if (only && !only.has(e.object)) continue
    checked++
    await yieldLoop()
    try { readObject(repo, key, e) } catch (err) { errors.push({ path: e.path, error: err instanceof Error && /ENOENT/.test(err.message) ? 'missing' : 'damaged', object: e.object }) }
  }
  return { snapshot: id, ok: errors.length === 0, checked, errors }
}

/** Undefined when it cannot be read: that must not cost the owner the rest of the restore. The reason is dropped, since a JSON error quotes the text it read. */
function readSecrets(repo: string, key: Buffer, e: Entry): Secrets | undefined {
  try { return SecretsJson.parse(JSON.parse(unseal(secretsKey(key), readObject(repo, key, e)).toString('utf8'))).plugins } catch { return undefined }
}

/** `dest` must already be checked (absolute, new or empty, outside the live data root). `secrets` are for their plugins' `restoreSecrets` and are not written anywhere here. */
export function restore(repo: string, key: Buffer, id: string, dest: string): { files: number; secrets?: Secrets } {
  const entries = readSnapshot(repo, key, id)
  const target = (p: string) => {
    const abs = path.resolve(dest, p)
    if (path.isAbsolute(p) || p.split(/[\\/]/).includes('..') || !abs.startsWith(path.resolve(dest) + path.sep)) throw new Error('The snapshot has a path outside the restore folder; refusing')
    return abs
  }
  const held = entries.find((e) => e.path === SECRETS_ENTRY)
  const plan = entries.filter((e) => e.path !== SECRETS_ENTRY).map((e) => ({ e, abs: target(e.path) })) // all paths checked before anything is written
  for (const { e, abs } of plan) {
    writeAtomic(abs, readObject(repo, key, e))
    fs.chmodSync(abs, e.mode)
    fs.utimesSync(abs, new Date(), new Date(e.mtime))
  }
  return { files: plan.length, ...(held && { secrets: readSecrets(repo, key, held) }) }
}
