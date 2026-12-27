import { SETTINGS_PATHS } from '@boathouse/protocol'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { redact } from '../../redact.js'
import { errMsg, HttpError } from '../../util.js'
import { localBackups, snapshotNeeds } from '../backup/index.js'
import { snapshots } from '../backup/engine.js'
import { CloudError, type Item } from './client.js'
import { getRow, live, note, putRow, queue, setNote, signedOut, type Live } from './state.js'

/**
 * The Backups plugin's local repo, already encrypted, copied up file for file.
 * The cloud copy outlives the local one: a file is removed up there only when this computer saw it in this very repo (`SEEN`, kept inside the repo so a
 * fresh or replaced one remembers nothing) and pruned it since, while the newest snapshot is whole and already in the cloud.
 */
const SPACE = 'backup'
const SEEN = '.cloud-mirror.json'
const REPO = /^[\w-]{1,64}$/
/** Every key this plugin will turn into a file name; anything else is refused. */
const KEY = /^([\w-]{1,64}):(?:(repo)|o:([0-9a-f]{64})|s:(\d{4}-\d\d-\d\dT[\d-]{8}\.\d{3}Z))$/

const lock = queue()
export const mirroring = (ctx: Ctx): boolean => lock.busy(ctx)
export const settle = (ctx: Ctx): Promise<unknown> => lock(ctx, async () => {})

/** Why backups cannot be copied, or undefined. */
export function notReady(ctx: Ctx): string | undefined {
  const b = localBackups(ctx)
  if (!b.enabled) return `Turn on backups in ${SETTINGS_PATHS.backups} first.`
  if (b.mode !== 'passphrase') return `Copies to Tabs Cloud need backups that use a passphrase: a keychain key cannot open them on another computer. Change it in ${SETTINGS_PATHS.backups}.`
}

const fileOf = (repo: string, key: string): string | undefined => {
  const m = KEY.exec(key)
  if (!m) return
  return m[2] ? path.join(repo, 'repo.json') : m[3] ? path.join(repo, 'objects', m[3].slice(0, 2), `${m[3]}.bin`) : path.join(repo, 'snapshots', `${m[4]}.bin`)
}
const sizeOf = (f: string): number | undefined => { try { return fs.statSync(f).size } catch { return undefined } }
const readJson = <T>(f: string): T | undefined => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) as T } catch { return undefined } }

/** This repo's files as cloud keys, in upload order: repo.json, objects, then the snapshots that need them. */
function localKeys(repo: string, id: string): string[] {
  const out = [`${id}:repo`]
  const dir = path.join(repo, 'objects')
  for (const h of fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []) for (const f of fs.readdirSync(path.join(dir, h)).sort()) if (/^[0-9a-f]{64}\.bin$/.test(f)) out.push(`${id}:o:${f.slice(0, -4)}`)
  for (const s of snapshots(repo).reverse()) if (KEY.test(`${id}:s:${s}`)) out.push(`${id}:s:${s}`)
  return out
}

async function copyUp(ctx: Ctx, l: Live, force: boolean): Promise<void> {
  const b = localBackups(ctx)
  if (b.running) return // the next pass sees a finished repo
  const id = b.repoId
  const repo = id && REPO.test(id) ? path.join(b.dir, id) : undefined
  const head = repo ? readJson<{ mode?: string; check?: string }>(path.join(repo, 'repo.json')) : undefined
  if (!id || !repo || !head?.check) throw new Error(`No local backup to copy yet. Run one in ${SETTINGS_PATHS.backups}.`)
  if (head.mode !== 'passphrase') throw new Error('This backup was made with a keychain key, which cannot open it on another computer, so it is not copied.')
  const snaps = snapshots(repo)
  const newest = snaps[0]
  if (!newest) throw new Error(`No local snapshot to copy yet. Run a backup in ${SETTINGS_PATHS.backups}.`) // and nothing is ever removed for an empty repo
  const sig = crypto.createHash('sha256').update(JSON.stringify([head.check, snaps])).digest('hex')
  // Listing the whole copy each minute would spend the free daily reads: an unchanged repo is left alone, and a failed pass waits an hour.
  const last = getRow<{ sig: string; at: number; done?: boolean }>(ctx, 'mirror')
  if (!force && last?.sig === sig && (last.done || Date.now() - last.at < 3600_000)) return
  putRow(ctx, 'mirror', { sig, at: Date.now() })

  const cloud = new Map((await l.cloud.list(SPACE)).filter((i) => !i.gone && i.key.startsWith(`${id}:`)).map((i) => [i.key, i]))
  const theirs = cloud.get(`${id}:repo`)
  if (theirs) {
    let check: unknown
    try { check = (JSON.parse((await l.cloud.get(SPACE, theirs.key, theirs)).toString('utf8')) as { check?: unknown }).check } catch (e) { if (e instanceof CloudError) throw e }
    if (check !== head.check) throw new Error('Tabs Cloud holds a backup under this name made with another passphrase, so it was left alone.')
  }
  const { bytes, max } = await l.cloud.me()
  let free = max - bytes
  const keys = localKeys(repo, id)
  const sent = new Set<string>()
  for (const key of keys) {
    if (!l.ok()) return
    const file = fileOf(repo, key)!
    let data: Buffer
    try {
      if (cloud.get(key)?.size === sizeOf(file)) { sent.add(key); continue }
      const size = fs.statSync(file).size
      if (size > free) throw new CloudError(507, 'Your Tabs Cloud is full. Keep fewer backups, or turn off one of the copies.')
      data = fs.readFileSync(file)
    } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue; throw e } // pruned while we worked
    await l.cloud.put(SPACE, key, data)
    free -= data.length - (cloud.get(key)?.size ?? 0)
    sent.add(key)
  }
  if (!l.ok()) return

  const seen = new Set(readJson<{ url?: string; keys?: string[] }>(path.join(repo, SEEN))?.url === l.url ? readJson<{ keys: string[] }>(path.join(repo, SEEN))!.keys : [])
  const needs = await snapshotNeeds(ctx, id, newest)
  const whole = sent.has(`${id}:s:${newest}`) && needs.every((n) => sent.has(`${id}:o:${n.object}`) && sizeOf(fileOf(repo, `${id}:o:${n.object}`)!) === n.bytes)
  if (!whole) throw new Error(`The newest local backup is incomplete, so nothing old was removed from Tabs Cloud. Check it in ${SETTINGS_PATHS.backups}.`)
  const gone = [...cloud.keys()].filter((k) => seen.has(k) && KEY.test(k) && !k.endsWith(':repo') && !fs.existsSync(fileOf(repo, k)!))
  gone.sort((a, z) => Number(z.includes(':s:')) - Number(a.includes(':s:'))) // snapshots first: none may be left pointing at a removed object
  for (const k of gone) {
    if (!l.ok()) return
    await l.cloud.remove(SPACE, k, true)
  }
  const removed = new Set(gone)
  fs.writeFileSync(path.join(repo, SEEN), JSON.stringify({ url: l.url, keys: [...new Set([...seen, ...sent])].filter((k) => !removed.has(k)) }), { mode: 0o600 })
  putRow(ctx, 'mirror', { sig, at: Date.now(), done: true })
  setNote(ctx, 'backup', { lastAt: Date.now() })
}

export function mirror(ctx: Ctx, force = false): Promise<void> {
  return lock(ctx, async () => {
    const l = live(ctx)
    if (!l || !getRow<{ backup: boolean }>(ctx, 'settings')?.backup) return
    try {
      const why = notReady(ctx)
      if (why) throw new Error(why)
      await copyUp(ctx, l, force)
    } catch (e) {
      signedOut(ctx, l, e)
      if (l.ok()) setNote(ctx, 'backup', { ...note(ctx, 'backup'), error: redact(errMsg(e)) })
    }
  })
}

// ---- what the cloud holds, and bringing it back ----
const need = (ctx: Ctx): Live => { const l = live(ctx); if (!l) throw new HttpError(409, 'Connect Tabs Cloud first'); return l }
const at = (id: string): number => Date.parse(id.replace(/T(\d\d)-(\d\d)-(\d\d)/, 'T$1:$2:$3'))

export interface CloudRepo { repo: string; mine: boolean; bytes: number; snapshots: { id: string; at: number }[] }
export async function cloudRepos(ctx: Ctx): Promise<CloudRepo[]> {
  const l = need(ctx)
  const items = await l.cloud.list(SPACE).catch((e) => { signedOut(ctx, l, e); throw e })
  const own = localBackups(ctx).repoId
  const out = new Map<string, CloudRepo>()
  for (const i of items) {
    const m = !i.gone && KEY.exec(i.key)
    if (!m) continue
    const r = out.get(m[1]!) ?? { repo: m[1]!, mine: m[1] === own, bytes: 0, snapshots: [] }
    out.set(r.repo, r)
    r.bytes += i.size
    if (m[4]) r.snapshots.push({ id: m[4], at: at(m[4]) || 0 })
  }
  for (const r of out.values()) r.snapshots.sort((a, b) => b.at - a.at)
  return [...out.values()].sort((a, b) => (b.snapshots[0]?.at ?? 0) - (a.snapshots[0]?.at ?? 0))
}

/** Whole before visible, and never over a file already there. */
function placeNew(file: string, data: Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`
  const fd = fs.openSync(tmp, 'wx', 0o600)
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
  try {
    try { fs.linkSync(tmp, file) } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw e
      fs.copyFileSync(tmp, file, fs.constants.COPYFILE_EXCL) // a drive with no hard links
    }
  } finally { fs.rmSync(tmp, { force: true }) }
}

/** Writes a cloud repo into the local backups folder, where Settings > Backup & storage > Backups lists and restores it. */
export function download(ctx: Ctx, id: string): Promise<{ files: number }> {
  return lock(ctx, async () => {
    const l = need(ctx)
    if (!REPO.test(id)) throw new HttpError(400, 'Bad backup name')
    let items: Item[]
    try { items = (await l.cloud.list(SPACE)).filter((i) => !i.gone && i.key.startsWith(`${id}:`)) } catch (e) { signedOut(ctx, l, e); throw e }
    const main = items.find((i) => i.key === `${id}:repo`)
    if (!main) throw new HttpError(404, 'Tabs Cloud has no such backup')
    const repo = path.join(localBackups(ctx).dir, id)
    if (items.some((i) => !fileOf(repo, i.key))) throw new HttpError(409, 'That backup has a file name Tabs does not use, so nothing was written.')
    const head = await l.cloud.get(SPACE, main.key, main)
    const file = path.join(repo, 'repo.json')
    if (fs.existsSync(file) && !fs.readFileSync(file).equals(head)) throw new HttpError(409, 'A different backup is already here under that name, so nothing was written over it.')
    let files = 0
    if (!fs.existsSync(file)) { placeNew(file, head); files++ }
    // Objects before the snapshots that need them, so a download cut short never shows a snapshot that cannot be restored.
    for (const i of items.filter((x) => x !== main).sort((a, b) => Number(a.key.includes(':s:')) - Number(b.key.includes(':s:')))) {
      const f = fileOf(repo, i.key)!
      if (fs.existsSync(f)) continue
      if (!l.ok()) throw new HttpError(409, 'Stopped')
      placeNew(f, await l.cloud.get(SPACE, i.key, i))
      files++
    }
    ctx.audit.log('cloudsync_backup_download', undefined, { repo: id, files })
    return { files }
  })
}
