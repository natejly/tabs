import { SETTINGS_PATHS } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { redact } from '../../redact.js'
import { errMsg, HttpError } from '../../util.js'
import { crews } from '../crew/store.js'
import { accounts, LEGACY_SCOPES, relogin, type Account } from '../google/client.js'
import type { PluginManifest } from '../types.js'
import { drive } from './drive.js'
import { backupScope, ensureRoot, parseScope, remoteScopes, restoreEntries, scopeItems, scopesFor, tally, type Manifest, type RestoreResult, type Tally } from './engine.js'

/**
 * Library backup to the owner's Google Drive: each Bot's files and canvases (and crew files) mirrored into "Tabs Backup" in
 * Drive, incrementally, with a manifest per Bot. Owner-only: there are no Bot tools, and every route that changes anything,
 * runs a backup or restores is refused to anyone but the owner.
 */
export type Schedule = 'off' | 'daily' | 'weekly'
export interface Config { id: 'config'; enabled: boolean; accountId: string | null; bots: string[] | null; crews: boolean; schedule: Schedule }
export interface Run extends Omit<Tally, 'errors'> { startedAt: number; finishedAt: number; ok: boolean; account?: string; error?: string; errors: Tally['errors'] }
export interface RestoreRun { at: number; scope: string; into: string; item?: string; restored: number; unchanged: number; copies: number; failed: number; error?: string }
interface Status { id: 'status'; lastRun?: Run; lastRestore?: RestoreRun }
interface Root { id: string; driveId: string }
interface MRow { id: string; m: Manifest }

const COLL = 'library_backup'
const DAY = 86_400_000
const EVERY: Record<Schedule, number> = { off: Infinity, daily: DAY, weekly: 7 * DAY }
export const DEFAULTS: Omit<Config, 'id'> = { enabled: false, accountId: null, bots: null, crews: true, schedule: 'daily' }

const store = (ctx: Ctx) => ctx.store<Config | Status | Root | MRow>(COLL)
export const config = (ctx: Ctx): Config => ({ id: 'config', ...DEFAULTS, ...(store(ctx).get('config') as Config | undefined) })
const status = (ctx: Ctx): Status => (store(ctx).get('status') as Status | undefined) ?? { id: 'status' }
const setStatus = (ctx: Ctx, p: Partial<Status>) => store(ctx).put({ ...status(ctx), ...p, id: 'status' })
/** Manifests and the root folder are per Google account: pointing the backup at another account starts (or continues) that account's copy. */
const mKey = (acct: string, scope: string) => `m:${acct}:${scope}`
const manifests = (ctx: Ctx, acct: string) => ({
  load: (scope: string) => (store(ctx).get(mKey(acct, scope)) as MRow | undefined)?.m,
  save: (m: Manifest) => void store(ctx).put({ id: mKey(acct, m.scope), m: structuredClone(m) }),
})

const running = new WeakSet<object>()
const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file'

/** The chosen account, signed in and allowed to write the files this app makes in Drive. */
export function backupAccount(ctx: Ctx, id = config(ctx).accountId): Account {
  if (!id) throw new HttpError(400, 'Choose a Google account for the backup')
  const a = accounts(ctx).get(id)
  if (!a) throw new HttpError(400, 'That Google account is no longer connected: choose another')
  if (a.invalid) throw new HttpError(400, relogin(a))
  if (!(a.granted ?? LEGACY_SCOPES).includes(DRIVE_FILE)) throw new HttpError(400, `${a.email} has not given Tabs write access to Drive. Set Drive to Full for it in ${SETTINGS_PATHS.google} and grant access, then try again.`)
  return a
}

const rootOf = async (ctx: Ctx, a: Account) => {
  const d = drive(ctx, a.id)
  const known = (store(ctx).get(`root:${a.id}`) as Root | undefined)?.driveId
  const id = await ensureRoot(d, known)
  if (id !== known) store(ctx).put({ id: `root:${a.id}`, driveId: id })
  return { d, rootId: id }
}

/** One backup pass over every chosen scope. Single-flight per server; one scope failing never stops the others, but sign-in trouble stops the run. */
export async function runBackup(ctx: Ctx, signal?: AbortSignal): Promise<Run> {
  if (running.has(ctx)) throw new HttpError(409, 'A Library backup is already running')
  running.add(ctx)
  const startedAt = Date.now()
  const t = tally()
  let error: string | undefined, email: string | undefined
  try {
    const c = config(ctx)
    const a = backupAccount(ctx)
    email = a.email
    const { d, rootId } = await rootOf(ctx, a)
    const ms = manifests(ctx, a.id)
    for (const s of scopesFor(ctx, c.bots, c.crews)) {
      if (signal?.aborted) { error = 'Stopped'; break }
      await backupScope(d, rootId, s, scopeItems(ctx, s), ms, t, signal)
    }
  } catch (e) {
    error = redact(errMsg(e))
  } finally {
    running.delete(ctx)
  }
  const run: Run = { startedAt, finishedAt: Date.now(), ok: !error && !t.failed, ...(email ? { account: email } : {}), uploaded: t.uploaded, skipped: t.skipped, failed: t.failed, removed: t.removed, errors: t.errors, ...(error ? { error } : !error && t.failed ? { error: t.errors[0] ? `${t.errors[0].path}: ${t.errors[0].error}` : `${t.failed} item(s) failed` } : {}) }
  setStatus(ctx, { lastRun: run })
  ctx.audit.log('library_backup_run', undefined, { ok: run.ok, uploaded: run.uploaded, skipped: run.skipped, failed: run.failed, removed: run.removed, ...(email ? { account: email } : {}), ...(run.error ? { error: run.error.slice(0, 200) } : {}) })
  return run
}

/** Scheduler step: nothing while off, unscheduled, already running, or not yet due. A failed run is retried at the next step an hour on. */
export async function tick(ctx: Ctx, signal?: AbortSignal, now = Date.now()): Promise<void> {
  const c = config(ctx)
  if (!c.enabled || c.schedule === 'off' || running.has(ctx)) return
  const last = status(ctx).lastRun
  const due = last ? (last.ok ? last.startedAt + EVERY[c.schedule] : last.startedAt + 3600_000) : 0
  if (now < due) return
  try { await runBackup(ctx, signal) } catch (e) { log.error('librarybackup', `[library backup] ${errMsg(e)}`) }
}

const view = (ctx: Ctx) => {
  const c = config(ctx)
  const s = status(ctx)
  return {
    config: { enabled: c.enabled, accountId: c.accountId, bots: c.bots, crews: c.crews, schedule: c.schedule },
    running: running.has(ctx),
    ...(s.lastRun ? { lastRun: s.lastRun } : {}), ...(s.lastRestore ? { lastRestore: s.lastRestore } : {}),
    accounts: accounts(ctx).list().map((a) => ({ id: a.id, email: a.email, ...(a.label ? { label: a.label } : {}), invalid: !!a.invalid, canWrite: (a.granted ?? LEGACY_SCOPES).includes(DRIVE_FILE) })),
    bots: ctx.agents.list().map((a) => ({ id: a.id, name: a.name })),
  }
}

const json = (c: { req: { json(): Promise<unknown> } }) => c.req.json().catch(() => ({}))
const scopeName = z.string().regex(/^(bot|crew):[A-Za-z0-9_-]{1,80}$/)

function routes(app: Hono, ctx: Ctx): void {
  const base = '/api/apps/librarybackup'
  app.get(base, (c) => c.json(view(ctx)))

  app.put(base, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({
      enabled: z.boolean().optional(), accountId: z.string().max(200).nullable().optional(),
      bots: z.array(z.string().max(80)).max(500).nullable().optional(), crews: z.boolean().optional(), schedule: z.enum(['off', 'daily', 'weekly']).optional(),
    }).strict().parse(await json(c))
    const next: Config = { ...config(ctx), ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) }
    if (next.bots) {
      const bad = next.bots.find((id) => !ctx.agents.get(id))
      if (bad) throw new HttpError(400, `No such Bot: ${bad}`)
      next.bots = [...new Set(next.bots)]
    }
    if (next.accountId && !accounts(ctx).get(next.accountId)) throw new HttpError(400, 'Choose one of the connected Google accounts')
    if (next.enabled) backupAccount(ctx, next.accountId)
    const before = config(ctx)
    store(ctx).put(next)
    if (before.enabled !== next.enabled || before.accountId !== next.accountId) ctx.audit.log('library_backup_config', undefined, { enabled: next.enabled, account: next.accountId ? accounts(ctx).get(next.accountId)?.email : null })
    return c.json(view(ctx))
  })

  app.post(`${base}/run`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    if (!config(ctx).enabled) throw new HttpError(400, 'Turn on Library backup first')
    const run = await runBackup(ctx)
    return c.json({ ...view(ctx), lastRun: run })
  })

  /** What the Drive backup holds, from Drive itself (so a new install can see it). */
  app.get(`${base}/remote`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const a = backupAccount(ctx)
    try {
      const { d, rootId } = await rootOf(ctx, a)
      const ms = await remoteScopes(d, rootId)
      return c.json(ms.map((m) => ({ scope: m.scope, kind: m.kind, name: m.name, updatedAt: m.updatedAt, items: Object.values(m.items).map((e) => ({ id: e.id, type: e.type, path: e.path, title: e.title, size: e.size, modified: e.modified })).sort((x, y) => x.path.localeCompare(y.path)) })))
    } catch (e) { throw e instanceof HttpError ? e : new HttpError(503, redact(errMsg(e))) }
  })

  app.post(`${base}/restore`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({ scope: scopeName, into: z.string().max(80).optional(), itemId: z.string().max(200).optional() }).parse(await json(c))
    const sc = parseScope(b.scope)!
    const into = b.into ?? sc.id
    if (sc.kind === 'bot' ? !ctx.agents.get(into) : !crews(ctx).get(into)) throw new HttpError(400, sc.kind === 'bot' ? 'Choose a Bot to restore into' : 'Choose a crew to restore into')
    const a = backupAccount(ctx)
    const rec: RestoreRun = { at: Date.now(), scope: b.scope, into, ...(b.itemId ? { item: b.itemId } : {}), restored: 0, unchanged: 0, copies: 0, failed: 0 }
    let res: RestoreResult | undefined
    try {
      const { d, rootId } = await rootOf(ctx, a)
      // Drive's manifest is what a new install has; the local copy is at least as fresh when there is one.
      const m = manifests(ctx, a.id).load(b.scope) ?? (await remoteScopes(d, rootId)).find((x) => x.scope === b.scope)
      if (!m) throw new HttpError(404, 'That Library is not in the Drive backup')
      const entries = Object.values(m.items).filter((e) => !b.itemId || e.id === b.itemId)
      if (!entries.length) throw new HttpError(404, 'No such item in the backup')
      res = await restoreEntries(ctx, d, sc.kind, into, entries)
      Object.assign(rec, { restored: res.restored, unchanged: res.unchanged, copies: res.copies, failed: res.failed })
    } catch (e) {
      rec.error = redact(errMsg(e))
    }
    setStatus(ctx, { lastRestore: rec })
    ctx.audit.log('library_backup_restore', sc.kind === 'bot' ? into : undefined, { scope: b.scope, into, ...(b.itemId ? { item: b.itemId } : {}), restored: rec.restored, unchanged: rec.unchanged, copies: rec.copies, failed: rec.failed, ...(rec.error ? { error: rec.error.slice(0, 200) } : {}) })
    if (!res) throw new HttpError(400, rec.error ?? 'Restore failed')
    return c.json(res)
  })
}

const manifest: PluginManifest = {
  id: 'librarybackup', name: 'Library backup', icon: 'archive', version: '1.0.0',
  description: "Back up each Bot's Library (files, canvases, crew files) to your Google Drive and restore it",
  tools: [], hot: [], outbound: [], defaultEnabled: false,
  collections: [COLL],
  status: (ctx) => (config(ctx).enabled ? { state: 'ready' } : { state: 'needs_connection', hint: 'Turn on Library backup on this app\'s page.' }),
  routes,
  // A Bot that is deleted no longer has a Library here; its Drive copy stays until the owner removes it.
  jobs: [{ id: 'library-backup', every: 10 * 60_000, run: (ctx, signal) => tick(ctx, signal) }],
  halt: () => 0, // the job's signal aborts a running pass between items on Stop all
}
export default manifest
