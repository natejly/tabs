import fs from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { FOLDER_FILE, holdsData, homeDataRoot, isHomeFolder, lastingRoot, readFolderChoice, resolveDataRoot, type FolderChoice } from '@tabs/protocol/dataroot'
import { openRules } from './config.js'
import type { Ctx } from './ctx.js'
import { lockDataRoot, type DataLock } from './datalock.js'
import { damageIn, MIGRATIONS, openDb, seqMark, skipAhead, type DB } from './db.js'
import { log } from './log.js'
import { BUILTIN } from './plugins/builtin.js'
import { checkDeclarations } from './plugins/registry.js'
import { rawCtx } from './rawctx.js'
import { errMsg, HttpError } from './util.js'

/**
 * Opens another folder as the data folder, and the way back. No folder is moved, copied or deleted: FOLDER_FILE names the one to use, and only a start changes which one that is, before anything is open.
 * A folder counts as the one in use once its server is up. Until then every way to fail (an error, a crash, a power cut) ends on the folder used before, which stays locked meanwhile.
 */
export interface Where { env?: NodeJS.ProcessEnv; home?: string }
const at = ({ env = process.env, home = homedir() }: Where) => ({ env, home })

function save(c: FolderChoice, home: string): void {
  const file = path.join(home, FOLDER_FILE), part = `${file}.part`
  const has = Object.values(c).some((v) => (Array.isArray(v) ? v.length : v !== undefined))
  if (!has) return fs.rmSync(file, { force: true })
  fs.writeFileSync(part, JSON.stringify(c), { mode: 0o600, flush: true })
  fs.renameSync(part, file)
}
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }
const same = (a: string, b: string): boolean => real(a) === real(b)
const without = (list: string[] | undefined, ...drop: string[]): string[] => (list ?? []).filter((d) => !drop.some((x) => same(x, d)))
/** An error on its way into a sentence that already says Tabs could not open the folder, without openDb's advice for a start that has nothing else to open. */
const reason = (e: unknown): string => errMsg(e).replace(/^Tabs did not start: /, '').replace(/ If you have a good copy, .*$/s, '')
const GONE = 'there is no Tabs data in it now. If it is on another drive, that drive may not be connected.'

export interface FolderState {
  root: string
  /** The owner names the folder with TABS_DATA_ROOT, so nothing here may change it. */
  fixed: boolean
  /** Asked for, opened by the next start. */
  next?: string
  failed?: { root: string; why: string; at: number }
  /** Other folders that were in use before and still have their data, the last one first. */
  earlier: string[]
}
export function folderState(dataRoot: string, where: Where = {}): FolderState {
  const { env, home } = at(where)
  const fixed = !isHomeFolder(lastingRoot(homeDataRoot(env, home), home), home) || !same(resolveDataRoot(env, home), dataRoot)
  if (fixed) return { root: dataRoot, fixed, earlier: [] }
  const c = readFolderChoice(home), own = homeDataRoot({}, home)
  return {
    root: dataRoot, fixed, ...(c.next && { next: c.next.root }), ...(c.failed && { failed: c.failed }),
    earlier: [...without(c.before, own), own].filter((d) => !same(d, dataRoot) && holdsData(d)),
  }
}

/**
 * Is this the data of the owner's own Tabs, or about to be? Only then may it lay claim to what is outside the data folder and names a place in one.
 * Not for a copy that is opened with TABS_DATA_ROOT beside it.
 */
export function isOwnData(dataRoot: string, where: Where = {}): boolean {
  const { env, home } = at(where), { next, trying } = readFolderChoice(home)
  return !folderState(dataRoot, where).fixed || (!!next && !!trying && same(next.root, dataRoot) && isHomeFolder(lastingRoot(homeDataRoot(env, home), home), home))
}

/** The schema version in a database file's header, 0 when it is not a database: read without opening it, which would leave files beside it. */
function schemaOf(file: string): number {
  const fd = fs.openSync(file, 'r'), b = Buffer.alloc(64)
  try { fs.readSync(fd, b, 0, 64, 0) } finally { fs.closeSync(fd) }
  return b.toString('latin1', 0, 15) === 'SQLite format 3' ? b.readInt32BE(60) : 0
}

/** What the plugins have the data that is opened next know (`handOver`), by plugin id. One that throws ends the switch: what it had to say may be a thing the owner took back. */
export function handOver(ctx: Ctx): Record<string, unknown> | undefined {
  const raw = rawCtx(ctx), told = Object.fromEntries(raw.plugins.list().map((p) => [p.id, p.handOver?.(raw)]).filter(([, v]) => v !== undefined))
  return Object.keys(told).length ? told : undefined
}
/** Before anything is served from data that was opened in place of other data: gives each plugin what it said there. */
export async function takeOver(ctx: Ctx, told: Record<string, unknown> | undefined): Promise<void> {
  for (const p of ctx.plugins.list()) if (told?.[p.id] !== undefined) await p.takeOver?.(ctx, told[p.id])
}
/** For a plugin whose `handOver` has more to say now: a switch asked for before it takes that along. */
export function tellNext(ctx: Ctx, where: Where = {}): void {
  if (!folderState(ctx.cfg.dataRoot, where).next) return
  const { home } = at(where), c = readFolderChoice(home)
  if (c.next) save({ ...c, next: { ...c.next, told: handOver(ctx) } }, home)
}

/** Has the next start open `to`, or throws what the owner reads. Everything that can be known now is checked now. Nothing changes until that start. */
export async function askFolder(dataRoot: string, db: DB, to: string, where: Where = {}, o: { /** Read last: what the check took minutes for may have changed it. */ told?: () => Record<string, unknown> | undefined; /** Whoever asked is gone: nobody would know of a switch that still happens. */ signal?: AbortSignal } = {}): Promise<void> {
  const { home } = at(where), s = folderState(dataRoot, where), file = path.join(to, 'server.db')
  if (s.fixed) throw new HttpError(409, `The data folder is set with TABS_DATA_ROOT, so it cannot be changed here. To open ${to}, set TABS_DATA_ROOT to it and restart Tabs.`)
  if (same(to, dataRoot)) throw new HttpError(400, 'This folder is already in use.')
  if (!holdsData(to)) throw new HttpError(400, `Tabs cannot open ${to}: ${GONE}`)
  try { for (const f of [to, file]) if (fs.existsSync(f)) fs.accessSync(f, fs.constants.R_OK | fs.constants.W_OK) } catch { throw new HttpError(400, `Tabs cannot open ${to}: it is not allowed to write there.`) }
  // One that was in use before goes back to how it was then: a start knows what to do with its damage.
  if (!s.earlier.some((d) => same(d, to))) {
    if (!fs.existsSync(file)) throw new HttpError(400, `Tabs cannot open ${to}: its database is missing.`)
    const damage = await damageIn(file).catch((e: unknown) => { throw new HttpError(400, `Tabs could not check the database in ${to}: ${errMsg(e)}`) })
    if (damage) throw new HttpError(400, `Tabs cannot open ${to}: its database is damaged. Restore another backup.`)
  }
  if (fs.existsSync(file) && schemaOf(file) > MIGRATIONS.length) throw new HttpError(400, `Tabs cannot open ${to}: it was made by a newer version of Tabs. Update Tabs first.`)
  if (o.signal?.aborted) throw new HttpError(409, 'Nothing was changed: the app closed or lost the connection during the check.')
  const { failed: _, trying: __, ...c } = readFolderChoice(home), told = o.told?.()
  save({ ...c, next: { root: path.resolve(to), seq: seqMark(db), ...(told && { told }) } }, home)
}
/** Takes back what askFolder asked for (`next`), or forgets the folder that could not be opened (`failed`). */
export function forgetFolder(what: 'next' | 'failed', where: Where = {}): void {
  const { home } = at(where), { trying: _, ...c } = readFolderChoice(home)
  save({ ...c, [what]: undefined }, home)
}

export interface FolderStart {
  root: string
  lock: DataLock
  /** From the data used before this one: for `takeOver`, on the start that opens it. */
  told?: Record<string, unknown>
  /** The server is up: this folder is the one in use from now on. */
  up(): void
  /** The server could not start on a folder it opened for the first time. True: that is noted, and the next start opens the one used before. */
  failed(e: unknown): boolean
}
export interface StartOptions extends Where { /** Opens the folder's database and closes it again, or throws. `seen`: the newest stream position clients may hold from other data. */ open?: (root: string, seen?: number) => void; /** How long to wait for a chosen folder that is not there: right after a login its drive may still be connecting. */ waitMs?: number }

const openOnce = (root: string, seen: number | undefined, env: NodeJS.ProcessEnv): void => {
  const db = openDb(root, checkDeclarations(BUILTIN), undefined, openRules(env))
  try { if (seen !== undefined) skipAhead(db, seen) } finally { db.close() }
}

/** Which folder this start uses, locked. Undefined when none was ever chosen, or the owner names one with TABS_DATA_ROOT: then nothing here applies. */
export async function startFolder(port: number, o: StartOptions = {}): Promise<FolderStart | undefined> {
  const { env, home } = at(o), open = o.open ?? ((root: string, seen?: number) => openOnce(root, seen, env)), rules = openRules(env)
  if (!isHomeFolder(lastingRoot(homeDataRoot(env, home), home), home)) return undefined
  let c = readFolderChoice(home), kept = c // `kept`: as saved. What takes the place of a folder that cannot be opened is saved once it is open itself
  if (!c.root && !c.next) return undefined
  const own = homeDataRoot({}, home), was = real(resolveDataRoot(env, home))
  const use = (root: string, lock: DataLock, o: Partial<FolderStart> = {}): FolderStart => {
    try { if (process.cwd() === was && real(root) !== was) process.chdir(root) } catch { /* only for relative paths and a .env there */ }
    return { root, lock, up: () => {}, failed: () => false, ...o }
  }
  const sorry = (root: string, e: unknown): NonNullable<FolderChoice['failed']> => {
    log.error('server', `[server] could not open the data folder ${root}: ${reason(e)}`)
    return { root, why: reason(e), at: Date.now() }
  }
  const tried: { root: string; e: unknown }[] = []
  /** The folder in use cannot be opened: the one used before it takes its place. Not on a server that is set to stop when its data is missing or damaged. */
  const back = (from: string, e: unknown): FolderChoice => {
    if (rules.required || rules.stopOnDamage) throw holdsData(from) ? e : new Error(`Tabs did not start: its data folder is ${from}, but ${GONE}`)
    tried.push({ root: from, e })
    const last = sorry(from, e), failed = tried.length > 1 ? c.failed : last, roots = tried.map((x) => x.root) // the owner reads about the one that was in use
    const to = [...without(c.before, ...roots), own].find((d) => !roots.some((x) => same(x, d)) && holdsData(d))
    if (!to) throw nothing()
    log.warn('server', `[server] opening ${to} instead`)
    return { ...(!same(to, own) && { root: to }), ...(c.next && { next: c.next, trying: c.trying }), before: [...without(c.before, to, from), from], failed }
  }
  const nothing = (): unknown => {
    const [first, ...rest] = tried as [typeof tried[number], ...typeof tried], gone = !holdsData(first.root)
    const lead = `Tabs did not start: its data folder is ${first.root}, but ${gone ? GONE : reason(first.e)}`
    if (rest.length) return new Error(`${lead} The earlier data could not be opened either: ${rest.map((x) => `${x.root}: ${reason(x.e)}`).join(' ')} ${gone ? 'Connect the drive and start Tabs again.' : 'If you have a good copy, put it back and start Tabs again.'}`)
    return gone ? new Error(`${lead} There is no earlier data folder to open instead. Connect the drive and start Tabs again. To start fresh and empty instead, delete ${path.join(home, FOLDER_FILE)}, then start Tabs again.`) : first.e
  }

  if (c.root && !c.next) for (const end = Date.now() + (o.waitMs ?? 10_000); !holdsData(c.root) && Date.now() < end;) await new Promise((r) => setTimeout(r, 250))
  for (;;) {
    if (c.root && !holdsData(c.root)) { c = back(c.root, new Error(GONE)); continue }
    const root = c.root ?? own
    fs.mkdirSync(root, { recursive: true, mode: 0o700 })
    const lock = await lockDataRoot(root, port)
    if (lock.inUse) return use(root, lock)
    if (!tried.length) {
      c = kept = readFolderChoice(home) // the server this one waited for may have changed it
      if ((c.root ?? own) !== root) { lock.release(); continue }
    }

    if (c.next) {
      const { next, trying, ...rest } = c, to = same(next.root, own) ? own : next.root
      const { next: _, trying: __, ...stay } = kept
      const undo = (e: unknown): void => { const failed = sorry(to, e); c = { ...rest, failed }; save(kept = { ...stay, failed }, home) }
      let second: DataLock | undefined
      try {
        if (trying) throw new Error('Tabs stopped before it had opened it.')
        if (!holdsData(to)) throw new Error(GONE)
        second = await lockDataRoot(to, port, 0)
        if (second.inUse) throw new Error('another Tabs server is using it.')
        save({ ...stay, next, trying: true }, home)
        open(to, next.seq)
        const both = second
        return use(to, { release: () => { both.release(); lock.release() } }, {
          ...(next.told && { told: next.told }),
          up: () => {
            save({ ...(to !== own && { root: to }), before: [root, ...without(c.before, root, to)].slice(0, 10) }, home)
            lock.release()
            log.info('server', `[server] the data folder is ${to} now. The one used before is unchanged: ${root}`)
          },
          failed: (e) => (undo(e), true),
        })
      } catch (e) { second?.release(); undo(e) }
    }

    if (c.root || tried.length) try { open(root) } catch (e) { // the home folder's own is opened by the rest of the start, as when none was ever chosen
      lock.release()
      c = back(root, e)
      continue
    }
    if (!tried.length) return use(root, lock)
    save(c, home)
    return use(root, lock, { failed: () => { save(kept, home); return false } }) // the folder that was chosen stays so until another one runs
  }
}
