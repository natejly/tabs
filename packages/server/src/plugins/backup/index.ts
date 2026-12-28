import { SETTINGS_PATHS } from '@tabs/protocol'
import { log } from '../../log.js';
import { denyNonOwner } from '../../auth.js'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { corrupt, damageIn } from '../../db.js'
import { redact, rememberSecret } from '../../redact.js'
import { errMsg, HttpError } from '../../util.js'
import { freeBytes } from '../../uploads/blobs.js'
import { DISK_BACKUP_MIN_FREE } from '../../uploads/limits.js'
import type { PluginManifest } from '../types.js'
import { checkOf, deriveKey, keychain, newKdf, sealedKeys, type Kdf, type KeyStore } from './crypto.js'
import { folderRoutes, folderView, noteRestored, publishFailed, readFailed, type Restored } from './folder.js'
import { backup, listFiles, openRepo, prune, quarantine, readSnapshot, REPO_DIR, restore, snapshots, verify, type LeftOut, type Mode, type Secrets } from './engine.js'

/** Swapped by tests: the key store (unset = the platform's own, see `keysOf`), the home folder, the volumes folder and the platform. */
export const deps: { keys?: KeyStore; home: string; volumes: string; platform: NodeJS.Platform } = { home: os.homedir(), volumes: '/Volumes', platform: process.platform }
const mac = () => deps.platform === 'darwin'
/** macOS: the login keychain. Elsewhere: the server's sealed credential store, so unattended runs work without a keychain. */
const keysOf = (ctx: Ctx): KeyStore => deps.keys ?? (mac() ? keychain : sealedKeys(ctx.cfg.dataRoot))

type TargetId = 'local' | 'external' | 'cloud'
const TARGETS = ['local', 'external', 'cloud'] as const
interface Config {
  id: 'main'; repoId?: string; enabled: boolean; mode: Mode; intervalHours: number; keep: number; kdf?: Kdf
  targets: { local: { path: string }; external?: { volume: string }; cloud?: { path: string } }
}
const LEFT_SHOWN = 20
interface Run { /** How many files were left out, and up to LEFT_SHOWN of them (`named`). */ skipped?: number; left?: LeftOut[]; at: number; status: 'ok' | 'skipped' | 'error'; message?: string; snapshot?: string; files?: number; newObjects?: number; /** Last time every object of a snapshot was checked (the rest of the time only what a run wrote). */ fullAt?: number; /** On one that is not ok: when the last good one was. */ okAt?: number }
const FULL_VERIFY_MS = 24 * 3600_000
const RETRY_MS = 3600_000 // as the daily database copies
interface Runs { id: 'runs'; at: number; /** The database could not be copied or checked, which may pass: due after RETRY_MS, not a whole interval. */ retry?: boolean; targets: Partial<Record<TargetId, Run>> }

const store = (ctx: Ctx) => ctx.store<Config | Runs | Restored>('backup_config')
const MAC_LOCAL = path.join('Library', 'Application Support', 'Boathouse Backups')
const localPath = () => mac() ? path.join(deps.home, MAC_LOCAL) : path.join(deps.home, '.local', 'share', 'boathouse-backups')
const config = (ctx: Ctx): Config => {
  const c = (store(ctx).get('main') as Config | undefined) ?? { id: 'main', enabled: false, mode: mac() ? 'keychain' : 'passphrase', intervalHours: 24, keep: 14, targets: { local: { path: localPath() } } }
  if (mac()) return c
  // A config copied from a Mac: there is no keychain here, and its Library folder is a Mac path.
  return { ...c, mode: 'passphrase', targets: { ...c.targets, local: c.targets.local.path.includes(MAC_LOCAL) ? { path: localPath() } : c.targets.local } }
}
/** This install's repo name: minted once, kept in server.db (so a restored data folder keeps it). It is also the keychain account. */
const repoIdOf = (ctx: Ctx): string => {
  const c = config(ctx)
  if (c.repoId) return c.repoId
  const repoId = crypto.randomBytes(8).toString('hex')
  store(ctx).put({ ...c, repoId })
  return repoId
}
const goodAt = (r?: Run): number => (r?.status === 'ok' ? r.at : r?.okAt) ?? 0
/** Backups are on but none has succeeded for twice the interval (or none ever did after trying). A good one dated ahead is not reported: within a minute `tick` runs another, and its date is right. */
export function backupStale(ctx: Ctx, now = Date.now()): boolean {
  const c = config(ctx), r = runs(ctx)
  if (!c.enabled || !r.at) return false
  const ok = Math.max(0, ...Object.values(r.targets).map(goodAt))
  return !ok || now - ok > 2 * c.intervalHours * 3600_000
}
/** The left-out files a run keeps by name: large ones first, and when there are too many, some for each reason, so none goes unsaid. */
const named = (all: LeftOut[]): LeftOut[] => {
  const read = all.filter((f) => f.why === 'read')
  return [...all.filter((f) => f.why === 'large').slice(0, Math.max(LEFT_SHOWN / 2, LEFT_SHOWN - read.length)), ...read].slice(0, LEFT_SHOWN)
}
/** Why the last run left files out, each reason once. Empty when it did not, or backups are off. */
export function leftOutWhy(ctx: Ctx): LeftOut['why'][] {
  if (!config(ctx).enabled) return []
  return [...new Set(Object.values(runs(ctx).targets).flatMap((r) => r?.left ?? []).map((f) => f.why))].sort()
}
const runs = (ctx: Ctx): Runs => (store(ctx).get('runs') as Runs | undefined) ?? { id: 'runs', at: 0, targets: {} }

const dirs = (root: string): { name: string; path: string }[] => {
  try { return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => ({ name: e.name, path: path.join(root, e.name) })) } catch { return [] }
}
/** Mounted drives; the boot volume is a symlink, so it is not a directory entry. */
export const detectVolumes = () => dirs(deps.volumes)
export function detectCloud(): { name: string; path: string }[] {
  const icloud = path.join(deps.home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
  return [...(fs.existsSync(icloud) ? [{ name: 'iCloud Drive', path: icloud }] : []), ...dirs(path.join(deps.home, 'Library', 'CloudStorage'))]
}

const baseOf = (c: Config, t: TargetId): string | undefined =>
  t === 'local' ? c.targets.local.path : t === 'external' ? c.targets.external?.volume : c.targets.cloud?.path
const isDir = (p: string) => { try { return fs.statSync(p).isDirectory() } catch { return false } }

/** Copies the database to `to` and checks the copy, since copying takes damage along. Returns why it must not be stored, nothing when it may. `retry`: no damage was found, so the next try may work. */
async function copyDb(ctx: Ctx, to: string): Promise<{ message: string; retry: boolean } | undefined> {
  try {
    await ctx.db.backup(to)
    const damage = await damageIn(to)
    if (damage) throw Object.assign(new Error(damage), { code: 'SQLITE_CORRUPT' })
  } catch (e) {
    log.error('backup', '[backup] the copy of the database is not good:', { extra: errMsg(e) })
    return corrupt(e) ? { retry: false, message: 'The database may be damaged, so nothing was backed up. Earlier backups are kept.' } : { retry: true, message: `The database could not be copied and checked, so nothing was backed up: ${redact(errMsg(e))}` }
  }
}

let busy = false

/** Plaintext DB copies left by a crashed run. Only called while no run is active (boot, or inside the single-flight lock). */
export function sweepStaleTmp(root: string): void {
  try { for (const e of fs.readdirSync(root)) if (e.startsWith('backup-tmp-')) fs.rmSync(path.join(root, e), { recursive: true, force: true }) } catch { /* root unreadable: nothing to sweep */ }
}

/** What each plugin keeps outside the data folder, and a line for the owner for each one that could not be read or will not open everything (that never fails the backup). */
async function gatherSecrets(ctx: Ctx): Promise<{ secrets: Secrets; missing: string }> {
  const secrets: Secrets = {}, missing: string[] = []
  for (const p of ctx.plugins.list()) {
    try {
      const v = await p.backupSecrets?.(ctx, (line) => void missing.push(redact(line)))
      if (!v || !Object.keys(v).length) continue
      Object.values(v).forEach(rememberSecret)
      secrets[p.id] = v
    } catch (e) { missing.push(redact(errMsg(e))) }
  }
  return { secrets, missing: missing.join(' ') }
}
/** Hands each plugin its own values, or none, for the folder just restored. Returns what the owner should know. */
async function returnSecrets(ctx: Ctx, dest: string, secrets: Secrets | undefined): Promise<string[]> {
  for (const v of Object.values(secrets ?? {})) Object.values(v).forEach(rememberSecret)
  const warnings: string[] = []
  for (const p of ctx.plugins.list()) {
    try {
      const w = await p.restoreSecrets?.(ctx, dest, secrets?.[p.id])
      if (w) warnings.push(redact(w))
    } catch (e) { warnings.push(redact(`${p.name}: some of its data may not open in the restored folder (${errMsg(e)})`)) }
  }
  return warnings
}

/** One backup pass over every chosen target. Single-flight; a failing target never stops the others. */
export async function runBackup(ctx: Ctx, passphrase?: string): Promise<Runs> {
  const mid = repoIdOf(ctx)
  const c = config(ctx)
  if (busy) throw new HttpError(409, 'A backup is already running')
  busy = true
  const r: Runs = { id: 'runs', at: Date.now(), targets: {} }
  let tmp = ''
  try {
    sweepStaleTmp(ctx.cfg.dataRoot)
    tmp = fs.mkdtempSync(path.join(ctx.cfg.dataRoot, 'backup-tmp-')) // inside the try: a failure here must not leave `busy` stuck
    const db = path.join(tmp, 'server.db')
    const bad = await copyDb(ctx, db)
    if (bad?.retry) r.retry = true
    const { secrets, missing } = bad ? { secrets: {}, missing: '' } : await gatherSecrets(ctx) // after the database copy, so a key made meanwhile is never missing for a row that is in it
    const bases = TARGETS.map((t) => baseOf(c, t)).filter((b): b is string => !!b)
    const files = listFiles(ctx.cfg.dataRoot, [tmp, path.join(ctx.cfg.dataRoot, 'engine-profiles') /* CLI sign-ins stay out of backups */, ...bases.map((b) => path.resolve(b))])
    for (const t of TARGETS) {
      const base = baseOf(c, t)
      if (!base) continue
      const at = Date.now()
      if (t !== 'local' && !isDir(base)) { r.targets[t] = { at, status: 'skipped', message: t === 'external' ? 'not mounted' : 'folder not found' }; continue }
      if (bad) { r.targets[t] = { at, status: 'error', message: bad.message }; continue } // nothing written, so no good snapshot is pushed out
      try {
        const repo = path.join(base, REPO_DIR, mid)
        const key = await openRepo(repo, { create: true, mode: c.mode, kdf: c.kdf, passphrase, keys: keysOf(ctx), account: mid })
        const res = await backup(repo, key, ctx.cfg.dataRoot, db, files, secrets)
        const lastFull = runs(ctx).targets[t]?.fullAt
        const full = !lastFull || lastFull > at || at - lastFull > FULL_VERIFY_MS // otherwise only what this run wrote
        const v = await verify(repo, key, res.snapshot, full ? undefined : new Set(res.added))
        if (v.ok) prune(repo, key, c.keep)
        else quarantine(repo, res.snapshot, v.errors)
        const fullAt = v.ok && full ? at : lastFull
        r.targets[t] = v.ok ? { at, status: 'ok', ...(missing && { message: missing }), snapshot: res.snapshot, files: res.files, ...(res.skipped.length ? { skipped: res.skipped.length, left: named(res.skipped) } : {}), newObjects: res.newObjects, ...(fullAt ? { fullAt } : {}) } : { at, status: 'error', message: `Verify failed for ${v.errors.length} file(s)`, snapshot: res.snapshot, ...(fullAt ? { fullAt } : {}) }
      } catch (e) { r.targets[t] = { at, status: 'error', message: redact(errMsg(e)) } }
    }
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true })
    busy = false
  }
  const before = runs(ctx).targets
  for (const t of TARGETS) {
    const x = r.targets[t], ok = goodAt(before[t])
    if (x && x.status !== 'ok' && ok) x.okAt = Math.min(ok, x.at) // the clock was wrong for one dated ahead: it was made by now at the latest
  }
  store(ctx).put(r)
  const all = Object.values(r.targets)
  ctx.audit.log('backup_run', undefined, { targets: all.length, ok: all.filter((x) => x.status === 'ok').length, skipped: all.filter((x) => x.status === 'skipped').length, errors: all.filter((x) => x.status === 'error').length, files: all.reduce((n, x) => n + (x.files ?? 0), 0), newObjects: all.reduce((n, x) => n + (x.newObjects ?? 0), 0) })
  return r
}

/** This computer's local backups, for a plugin that copies them elsewhere. `dir` holds one folder per repo. */
export const localBackups = (ctx: Ctx): { enabled: boolean; mode: Mode; repoId?: string; dir: string; running: boolean } => {
  const c = config(ctx)
  return { enabled: c.enabled, mode: c.mode, ...(c.repoId ? { repoId: c.repoId } : {}), dir: path.join(c.targets.local.path, REPO_DIR), running: busy }
}
/** The object files a snapshot needs and their size on disk; throws when it cannot be read with this computer's saved key. */
export async function snapshotNeeds(ctx: Ctx, repoId: string, snapshot: string): Promise<{ object: string; bytes: number }[]> {
  const key = await keysOf(ctx).get(`${repoId}.passphrase`)
  if (!key) throw new Error(`The backup passphrase is not saved on this computer: enter it again in ${SETTINGS_PATHS.backups}`)
  return readSnapshot(path.join(localBackups(ctx).dir, repoId), key, snapshot).map((e) => ({ object: e.object, bytes: e.size + 28 }))
}

let lowDisk = false
/** Scheduler step: nothing while disabled or while a run is due later. */
export async function tick(ctx: Ctx, now = Date.now()): Promise<void> {
  const c = config(ctx), last = runs(ctx), ago = now - last.at // below zero: that run is dated ahead, so it is due
  if (!c.enabled || busy || (ago >= 0 && ago < (last.retry ? RETRY_MS : c.intervalHours * 3600_000))) return
  // Even for an external/cloud target: runBackup first writes a plaintext DB copy into dataRoot. Nothing is recorded, so it runs as soon as there is room.
  const low = freeBytes(ctx.cfg.dataRoot) < DISK_BACKUP_MIN_FREE
  if (low && !lowDisk) log.warn('backup', '[backup] skipped: under 2 GB free on the data disk')
  lowDisk = low
  if (low) return
  try { await runBackup(ctx) } catch (e) { log.error('backup', `[backup] ${errMsg(e)}`) }
}

const view = (ctx: Ctx) => {
  const c = config(ctx)
  return {
    keychain: mac(),
    config: { enabled: c.enabled, mode: c.mode, intervalHours: c.intervalHours, keep: c.keep, targets: c.targets },
    volumes: detectVolumes(), cloudFolders: detectCloud(), lastRuns: runs(ctx).targets, running: busy,
  }
}

const body = z.object({ passphrase: z.string().min(1).max(500).optional() })
const targetId = z.enum(TARGETS)
const snapId = z.string().regex(/^[\w.-]+$/).max(100)

const repoName = z.string().regex(/^[\w-]{1,64}$/).optional()

/** Repo directory + key for a target the owner named; the repo must already exist. `name` picks another install's repo (a restore on a new Mac). */
async function open(ctx: Ctx, t: TargetId, passphrase?: string, name?: string) {
  const c = config(ctx)
  const base = baseOf(c, t)
  if (!base) throw new HttpError(400, `The ${t} target is not set up`)
  if (!isDir(base)) throw new HttpError(400, t === 'external' ? 'That drive is not mounted' : 'That folder was not found')
  const mine = repoIdOf(ctx)
  const id = name ?? mine
  const repo = path.join(base, REPO_DIR, id)
  if (!isDir(repo)) throw new HttpError(400, 'No backup found here')
  if (passphrase) rememberSecret(passphrase)
  try { return { repo, key: await openRepo(repo, { create: false, mode: c.mode, passphrase, keys: keysOf(ctx), account: id, foreign: id !== mine }) } } catch (e) { throw new HttpError(400, errMsg(e)) }
}

/** When a snapshot was made, from its id. */
const madeAt = (id: string) => Date.parse(id.replace(/T(\d\d)-(\d\d)-(\d\d)/, 'T$1:$2:$3'))

function routes(app: Hono, ctx: Ctx): void {
  const json = async (c: { req: { json(): Promise<unknown> } }) => c.req.json().catch(() => ({}))
  app.get('/api/apps/backup', (c) => c.json({ ...view(ctx), folder: folderView(ctx, c) }))
  folderRoutes(app, ctx)

  app.put('/api/apps/backup', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({
      enabled: z.boolean().optional(), mode: z.enum(['keychain', 'passphrase']).optional(),
      intervalHours: z.union([z.literal(6), z.literal(12), z.literal(24), z.literal(168)]).optional(),
      keep: z.number().int().min(1).max(365).optional(),
      targets: z.object({ external: z.object({ volume: z.string() }).nullish(), cloud: z.object({ path: z.string() }).nullish() }).optional(),
    }).merge(body).parse(await json(c).then((r: any) => (r && typeof r.config === 'object' ? { ...r.config, passphrase: r.passphrase } : r))) // accepts { ...config, passphrase } or { config, passphrase }
    if (b.mode === 'keychain' && !mac()) throw new HttpError(400, 'Backups on this computer need a passphrase: there is no keychain to keep a random key in, and a lost key means lost backups')
    const cur = config(ctx)
    const next: Config = { ...cur, ...(b.enabled !== undefined && { enabled: b.enabled }), ...(b.mode && { mode: b.mode }), ...(b.intervalHours && { intervalHours: b.intervalHours }), ...(b.keep && { keep: b.keep }), targets: { local: { path: localPath() } } }
    // Full config: when `targets` is sent, an absent external/cloud is cleared.
    const ext = b.targets ? b.targets.external : cur.targets.external
    const cloud = b.targets ? b.targets.cloud : cur.targets.cloud
    if (ext) {
      if (!detectVolumes().some((v) => v.path === ext.volume)) throw new HttpError(400, 'Pick a mounted drive from the list')
      next.targets.external = { volume: ext.volume }
    }
    if (cloud) {
      if (!detectCloud().some((v) => v.path === cloud.path)) throw new HttpError(400, 'Pick a synced folder from the list')
      next.targets.cloud = { path: cloud.path }
    }
    const mid = (next.repoId ??= repoIdOf(ctx))
    if (next.enabled) {
      if (next.mode === 'passphrase') {
        next.kdf ??= newKdf()
        if (b.passphrase) {
          rememberSecret(b.passphrase)
          // A passphrase-mode repo already on a target fixes the kdf and the key: the passphrase must open it.
          for (const t of TARGETS) {
            const base = baseOf(next, t)
            const f = base && path.join(base, REPO_DIR, mid, 'repo.json')
            const r = f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : undefined
            if (r?.mode !== 'passphrase') continue
            if (r.check !== checkOf(deriveKey(b.passphrase, r.kdf))) throw new HttpError(400, 'Wrong passphrase')
            next.kdf = r.kdf
          }
          await keysOf(ctx).set(`${mid}.passphrase`, deriveKey(b.passphrase, next.kdf!)) // the derived key is cached; the passphrase is not
        } else if (!(await keysOf(ctx).get(`${mid}.passphrase`))) throw new HttpError(400, 'Enter a passphrase')
      } else if (!(await keysOf(ctx).get(mid))) await keysOf(ctx).set(mid, crypto.randomBytes(32))
    }
    store(ctx).put(next)
    return c.json({ ...view(ctx), folder: folderView(ctx, c) })
  })

  app.post('/api/apps/backup/run', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = body.parse(await json(c))
    if (!config(ctx).enabled) throw new HttpError(400, 'Turn on backups first')
    if (b.passphrase) rememberSecret(b.passphrase)
    return c.json({ ok: true, lastRuns: (await runBackup(ctx, b.passphrase)).targets })
  })

  app.post('/api/apps/backup/verify', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = body.extend({ target: targetId.optional(), snapshot: snapId.optional(), repo: repoName }).parse(await json(c))
    // No target: the newest snapshot of the first configured target that can be opened (local first).
    const cfg = config(ctx)
    const t = b.target ?? TARGETS.find((x) => { const p = baseOf(cfg, x); return p && isDir(p) }) ?? 'local'
    const { repo, key } = await open(ctx, t, b.passphrase, b.repo)
    const id = b.snapshot ?? snapshots(repo)[0]
    if (!id) throw new HttpError(400, 'No snapshots yet')
    let res
    try { res = await verify(repo, key, id) } catch (e) { throw new HttpError(400, errMsg(e)) }
    ctx.audit.log('backup_verify', undefined, { ok: res.ok, checked: res.checked, errors: res.errors.length })
    return c.json({ ...res, target: t, message: res.ok ? `Checked ${res.checked} files` : `Damaged: ${res.errors.map((e) => e.path).join(', ')}` })
  })

  app.get('/api/apps/backup/snapshots', (c) => {
    const t = targetId.parse(c.req.query('target') ?? 'local')
    const base = baseOf(config(ctx), t)
    const dir = base && path.join(base, REPO_DIR)
    const mine = config(ctx).repoId
    // Every repo under the target, so a fresh install (new repo id) can find the snapshots of the Mac it replaces.
    const list = dir && isDir(dir) ? fs.readdirSync(dir).filter((r) => /^[\w-]{1,64}$/.test(r) && isDir(path.join(dir, r))).flatMap((r) => snapshots(path.join(dir, r)).map((id) => ({ id, at: madeAt(id), repo: r, current: r === mine }))).sort((a, b) => b.at - a.at) : []
    return c.json(list)
  })

  app.post('/api/apps/backup/restore', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = body.extend({ target: targetId, snapshot: snapId, dest: z.string().max(1000).optional(), repo: repoName }).parse(await json(c))
    const dest = path.resolve(b.dest ?? path.join(deps.home, `Tabs Restore ${new Date().toISOString().slice(0, 10)}`))
    const root = path.resolve(ctx.cfg.dataRoot)
    if (b.dest && !path.isAbsolute(b.dest)) throw new HttpError(400, 'The restore folder must be an absolute path')
    if (dest === root || dest.startsWith(root + path.sep)) throw new HttpError(400, 'Restore into a new folder, not the live data folder')
    if (fs.existsSync(dest) && (!isDir(dest) || fs.readdirSync(dest).length)) throw new HttpError(400, 'The restore folder must be new or empty')
    const { repo, key } = await open(ctx, b.target, b.passphrase, b.repo)
    try {
      fs.mkdirSync(dest, { recursive: true })
      const res = restore(repo, key, b.snapshot, dest)
      const warnings = await returnSecrets(ctx, dest, res.secrets)
      noteRestored(ctx, { root: dest, at: Date.now(), ...(madeAt(b.snapshot) && { made: madeAt(b.snapshot) }) })
      ctx.audit.log('backup_restore', undefined, { files: res.files, warnings: warnings.length })
      return c.json({ dest, files: res.files, warnings })
    } catch (e) { throw new HttpError(400, errMsg(e)) }
  })
}

const manifest: PluginManifest = {
  id: 'backup', name: 'Backups', icon: 'archive', version: '1.0.0',
  description: 'Encrypted, versioned backups of your Tabs data',
  tools: [], hot: [], outbound: [], defaultEnabled: false,
  // No `suggestable: false`: that would hide it from Settings > Apps. With no tools the Bot is never offered it anyway.
  collections: ['backup_config'],
  status: (ctx) => (config(ctx).enabled ? { state: 'ready' } : { state: 'needs_connection', hint: `Turn on backups in ${SETTINGS_PATHS.backups}.` }),
  routes,
  booted: publishFailed,
  inbox: { act: async (_ctx, _item, action) => readFailed(action) },
  halt: () => 0, // a running backup is a local data copy that never acts for the owner; Stop all lets it finish
  start: (ctx) => {
    sweepStaleTmp(ctx.cfg.dataRoot)
    const t = setInterval(() => void tick(ctx), 60_000)
    t.unref()
    return () => clearInterval(t)
  },
}
export default manifest
