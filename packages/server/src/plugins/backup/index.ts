import { log } from '../../log.js';
import { denyNonOwner } from '../../auth.js'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { redact, rememberSecret } from '../../redact.js'
import { errMsg, HttpError } from '../../util.js'
import { freeBytes } from '../../uploads/blobs.js'
import { DISK_BACKUP_MIN_FREE } from '../../uploads/limits.js'
import type { PluginManifest } from '../types.js'
import { checkOf, deriveKey, keychain, newKdf, type Kdf, type KeyStore } from './crypto.js'
import { backup, listFiles, openRepo, prune, quarantine, REPO_DIR, restore, snapshots, verify, type Mode } from './engine.js'

/** Swapped by tests: the key store (keychain), the home folder and the volumes folder. */
export const deps: { keys: KeyStore; home: string; volumes: string } = { keys: keychain, home: os.homedir(), volumes: '/Volumes' }

type TargetId = 'local' | 'external' | 'cloud'
const TARGETS = ['local', 'external', 'cloud'] as const
interface Config {
  id: 'main'; repoId?: string; enabled: boolean; mode: Mode; intervalHours: number; keep: number; kdf?: Kdf
  targets: { local: { path: string }; external?: { volume: string }; cloud?: { path: string } }
}
interface Run { at: number; status: 'ok' | 'skipped' | 'error'; message?: string; snapshot?: string; files?: number; newObjects?: number; /** Last time every object of a snapshot was checked (the rest of the time only what a run wrote). */ fullAt?: number }
const FULL_VERIFY_MS = 24 * 3600_000
interface Runs { id: 'runs'; at: number; targets: Partial<Record<TargetId, Run>> }

const store = (ctx: Ctx) => ctx.store<Config | Runs>('backup_config')
const localPath = () => path.join(deps.home, 'Library', 'Application Support', 'Boathouse Backups')
const config = (ctx: Ctx): Config => (store(ctx).get('main') as Config | undefined) ?? { id: 'main', enabled: false, mode: 'keychain', intervalHours: 24, keep: 14, targets: { local: { path: localPath() } } }
/** This install's repo name: minted once, kept in server.db (so a restored data folder keeps it). It is also the keychain account. */
const repoIdOf = (ctx: Ctx): string => {
  const c = config(ctx)
  if (c.repoId) return c.repoId
  const repoId = crypto.randomBytes(8).toString('hex')
  store(ctx).put({ ...c, repoId })
  return repoId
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

let busy = false

/** Plaintext DB copies left by a crashed run. Only called while no run is active (boot, or inside the single-flight lock). */
export function sweepStaleTmp(root: string): void {
  try { for (const e of fs.readdirSync(root)) if (e.startsWith('backup-tmp-')) fs.rmSync(path.join(root, e), { recursive: true, force: true }) } catch { /* root unreadable: nothing to sweep */ }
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
    await ctx.db.backup(db)
    const bases = TARGETS.map((t) => baseOf(c, t)).filter((b): b is string => !!b)
    const files = listFiles(ctx.cfg.dataRoot, [tmp, path.join(ctx.cfg.dataRoot, 'engine-profiles') /* CLI sign-ins stay out of backups */, ...bases.map((b) => path.resolve(b))])
    for (const t of TARGETS) {
      const base = baseOf(c, t)
      if (!base) continue
      const at = Date.now()
      if (t !== 'local' && !isDir(base)) { r.targets[t] = { at, status: 'skipped', message: t === 'external' ? 'not mounted' : 'folder not found' }; continue }
      try {
        const repo = path.join(base, REPO_DIR, mid)
        const key = await openRepo(repo, { create: true, mode: c.mode, kdf: c.kdf, passphrase, keys: deps.keys, account: mid })
        const res = await backup(repo, key, ctx.cfg.dataRoot, db, files)
        const lastFull = runs(ctx).targets[t]?.fullAt
        const full = !lastFull || at - lastFull > FULL_VERIFY_MS // otherwise only what this run wrote
        const v = await verify(repo, key, res.snapshot, full ? undefined : new Set(res.added))
        if (v.ok) prune(repo, key, c.keep)
        else quarantine(repo, res.snapshot, v.errors)
        const fullAt = v.ok && full ? at : lastFull
        r.targets[t] = v.ok ? { at, status: 'ok', snapshot: res.snapshot, files: res.files, newObjects: res.newObjects, ...(fullAt ? { fullAt } : {}) } : { at, status: 'error', message: `Verify failed for ${v.errors.length} file(s)`, snapshot: res.snapshot, ...(fullAt ? { fullAt } : {}) }
      } catch (e) { r.targets[t] = { at, status: 'error', message: redact(errMsg(e)) } }
    }
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true })
    busy = false
  }
  store(ctx).put(r)
  const all = Object.values(r.targets)
  ctx.audit.log('backup_run', undefined, { targets: all.length, ok: all.filter((x) => x.status === 'ok').length, skipped: all.filter((x) => x.status === 'skipped').length, errors: all.filter((x) => x.status === 'error').length, files: all.reduce((n, x) => n + (x.files ?? 0), 0), newObjects: all.reduce((n, x) => n + (x.newObjects ?? 0), 0) })
  return r
}

let lowDisk = false
/** Scheduler step: nothing while disabled or while a run is due later. */
export async function tick(ctx: Ctx, now = Date.now()): Promise<void> {
  const c = config(ctx)
  if (!c.enabled || busy || now - runs(ctx).at < c.intervalHours * 3600_000) return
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
  try { return { repo, key: await openRepo(repo, { create: false, mode: c.mode, passphrase, keys: deps.keys, account: id, foreign: id !== mine }) } } catch (e) { throw new HttpError(400, errMsg(e)) }
}

function routes(app: Hono, ctx: Ctx): void {
  const json = async (c: { req: { json(): Promise<unknown> } }) => c.req.json().catch(() => ({}))
  app.get('/api/apps/backup', (c) => c.json(view(ctx)))

  app.put('/api/apps/backup', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({
      enabled: z.boolean().optional(), mode: z.enum(['keychain', 'passphrase']).optional(),
      intervalHours: z.union([z.literal(6), z.literal(12), z.literal(24), z.literal(168)]).optional(),
      keep: z.number().int().min(1).max(365).optional(),
      targets: z.object({ external: z.object({ volume: z.string() }).nullish(), cloud: z.object({ path: z.string() }).nullish() }).optional(),
    }).merge(body).parse(await json(c).then((r: any) => (r && typeof r.config === 'object' ? { ...r.config, passphrase: r.passphrase } : r))) // accepts { ...config, passphrase } or { config, passphrase }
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
          await deps.keys.set(`${mid}.passphrase`, deriveKey(b.passphrase, next.kdf!)) // the derived key is cached; the passphrase is not
        } else if (!(await deps.keys.get(`${mid}.passphrase`))) throw new HttpError(400, 'Enter a passphrase')
      } else if (!(await deps.keys.get(mid))) await deps.keys.set(mid, crypto.randomBytes(32))
    }
    store(ctx).put(next)
    return c.json(view(ctx))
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
    const at = (id: string) => Date.parse(id.replace(/T(\d\d)-(\d\d)-(\d\d)/, 'T$1:$2:$3'))
    const dir = base && path.join(base, REPO_DIR)
    const mine = config(ctx).repoId
    // Every repo under the target, so a fresh install (new repo id) can find the snapshots of the Mac it replaces.
    const list = dir && isDir(dir) ? fs.readdirSync(dir).filter((r) => /^[\w-]{1,64}$/.test(r) && isDir(path.join(dir, r))).flatMap((r) => snapshots(path.join(dir, r)).map((id) => ({ id, at: at(id), repo: r, current: r === mine }))).sort((a, b) => b.at - a.at) : []
    return c.json(list)
  })

  app.post('/api/apps/backup/restore', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = body.extend({ target: targetId, snapshot: snapId, dest: z.string().max(1000).optional(), repo: repoName }).parse(await json(c))
    const dest = path.resolve(b.dest ?? path.join(deps.home, `Boathouse Restore ${new Date().toISOString().slice(0, 10)}`))
    const root = path.resolve(ctx.cfg.dataRoot)
    if (b.dest && !path.isAbsolute(b.dest)) throw new HttpError(400, 'The restore folder must be an absolute path')
    if (dest === root || dest.startsWith(root + path.sep)) throw new HttpError(400, 'Restore into a new folder, not the live data folder')
    if (fs.existsSync(dest) && (!isDir(dest) || fs.readdirSync(dest).length)) throw new HttpError(400, 'The restore folder must be new or empty')
    const { repo, key } = await open(ctx, b.target, b.passphrase, b.repo)
    try {
      fs.mkdirSync(dest, { recursive: true })
      const res = restore(repo, key, b.snapshot, dest)
      ctx.audit.log('backup_restore', undefined, { files: res.files })
      return c.json({ dest, files: res.files })
    } catch (e) { throw new HttpError(400, errMsg(e)) }
  })
}

const manifest: PluginManifest = {
  id: 'backup', name: 'Backups', icon: 'archive', version: '1.0.0',
  description: 'Encrypted, versioned backups of your Boathouse data',
  tools: [], hot: [], outbound: [], defaultEnabled: false,
  // No `suggestable: false`: that would hide it from Settings > Apps. With no tools the Bot is never offered it anyway.
  collections: ['backup_config'],
  status: (ctx) => (config(ctx).enabled ? { state: 'ready' } : { state: 'needs_connection', hint: 'Turn on backups on this app\'s page.' }),
  routes,
  halt: () => 0, // a running backup is a local data copy that never acts for the owner; Stop all lets it finish
  start: (ctx) => {
    sweepStaleTmp(ctx.cfg.dataRoot)
    const t = setInterval(() => void tick(ctx), 60_000)
    t.unref()
    return () => clearInterval(t)
  },
}
export default manifest
