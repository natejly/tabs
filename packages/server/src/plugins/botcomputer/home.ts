import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { removeTree } from '../../regularfile.js'
import { HttpError } from '../../util.js'
import { real } from '../claude-code/realpath.js'
import { secretRoots, under } from '../claude-code/secretpaths.js'
import { ensureLogs } from './logfile.js'

/** A Bot's own computer: a folder under the data root. Everything the Bot runs, clones and writes lives here; nothing of the owner's is mounted in. */
export const DEFAULT_QUOTA_MB = 2048
const ID = /^[A-Za-z0-9_-]{1,100}$/
export const SUBDIRS = ['repos', 'work', 'tmp', '.config']

/** `<dataRoot>/bots/<agentId>`: home/ is the Bot's HOME; logs/ holds process output. The sandbox shows only home/. */
export function botRoot(ctx: Ctx, agentId: string): string {
  if (!ID.test(agentId)) throw new HttpError(400, 'Bad Bot id')
  return path.join(ctx.cfg.dataRoot, 'bots', agentId)
}
export const homeOf = (ctx: Ctx, agentId: string): string => path.join(botRoot(ctx, agentId), 'home')
export const logsOf = (ctx: Ctx, agentId: string): string => path.join(botRoot(ctx, agentId), 'logs')
/** Beside the home, so out of the sandbox's reach: clones the server makes itself, until they are whole (procs.ts). */
export const incomingOf = (ctx: Ctx, agentId: string): string => path.join(real(botRoot(ctx, agentId)), 'incoming')

/** Refuses a home that is a link: everything here takes the folder it names for the Bot's own. */
export function notInPlace(home: string): void {
  if (fs.lstatSync(home, { throwIfNoEntry: false })?.isSymbolicLink()) throw new HttpError(409, 'The home folder is not where it should be, so nothing was done in it.')
}

export function ensureHome(ctx: Ctx, agentId: string, botName = 'Bot'): string {
  const root = botRoot(ctx, agentId)
  const home = homeOf(ctx, agentId)
  fs.mkdirSync(path.join(ctx.cfg.dataRoot, 'bots'), { recursive: true, mode: 0o700 })
  notInPlace(home)
  for (const d of [root, home, ...SUBDIRS.map((s) => path.join(home, s))]) fs.mkdirSync(d, { recursive: true, mode: 0o700 })
  ensureLogs(logsOf(ctx, agentId))
  const gc = path.join(home, '.gitconfig')
  if (!fs.lstatSync(gc, { throwIfNoEntry: false })) {
    // A commit identity that is plainly the Bot's: the watches plugin ignores commits made under it, so a Bot never wakes itself.
    fs.writeFileSync(gc, `[user]\n\tname = ${botName.replace(/[^\w .-]/g, '') || 'Bot'}\n\temail = ${botEmail(agentId)}\n[init]\n\tdefaultBranch = main\n[advice]\n\tdetachedHead = false\n[credential]\n\thelper =\n`, { mode: 0o600, flag: 'wx' })
  }
  return home
}
export const botEmail = (agentId: string): string => `bot-${agentId}@bots.invalid`
/** Branches the Bot creates are namespaced so a watch on "all branches" can tell its own pushes from the owner's. */
export const BOT_BRANCH_PREFIX = 'bot/'

/** The env a Bot's process gets: a short allowlist, HOME on its own folder, no tokens, no agent sockets, no prompts. */
export function scrubbedEnv(home: string): NodeJS.ProcessEnv {
  const keep = ['PATH', 'LANG', 'LC_ALL', 'TERM', 'TZ', 'NODE_OPTIONS_SAFE', 'SYSTEMROOT', 'COMSPEC', 'PATHEXT']
  const env: NodeJS.ProcessEnv = {}
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k]
  return {
    ...env,
    HOME: home, USERPROFILE: home, TMPDIR: path.join(home, 'tmp'), TEMP: path.join(home, 'tmp'), TMP: path.join(home, 'tmp'),
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'), XDG_DATA_HOME: path.join(home, '.local', 'share'),
    GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'true', SSH_ASKPASS: 'true', GIT_EDITOR: 'true',
    CI: '1', NO_COLOR: '1',
  }
}

/** `rel` (relative to the Bot's home, or absolute inside it) resolved with symlinks followed; throws unless it stays inside the home. */
export function resolveIn(home: string, rel = '.'): string {
  const h = real(home)
  const abs = real(path.resolve(h, rel))
  if (!under(abs, h)) throw new HttpError(403, 'That is outside your computer. Stay inside your home folder.')
  return abs
}

/** A path outside the Bot's home that belongs to the owner or to Tabs itself. */
export const ownerSecret = (ctx: Ctx, abs: string): boolean => {
  const r = real(abs)
  return secretRoots({ dataRoot: ctx.cfg.dataRoot }).some((d) => under(r, d) || under(abs, d)) && !under(r, real(path.join(ctx.cfg.dataRoot, 'bots')))
}

interface Usage { bytes: number; files: number; at: number; capped: boolean }
const cache = new Map<string, Usage>()
const WALK_MAX = 200_000
/** Disk used by a folder. lstat only (never follows a link out), bounded work; cached for a minute. */
export function diskUsage(dir: string, fresh = false, now = Date.now()): { bytes: number; files: number; capped: boolean } {
  const hit = cache.get(dir)
  if (!fresh && hit && now - hit.at < 60_000) return hit
  let bytes = 0, files = 0, capped = false
  const stack = [dir]
  while (stack.length) {
    const d = stack.pop()!
    let ents: fs.Dirent[]
    try { ents = fs.readdirSync(d, { withFileTypes: true }) } catch { continue }
    for (const e of ents) {
      if (++files > WALK_MAX) { capped = true; stack.length = 0; break }
      const p = path.join(d, e.name)
      if (e.isDirectory()) stack.push(p)
      else { try { bytes += fs.lstatSync(p).blocks * 512 } catch { /* gone */ } }
    }
  }
  const u = { bytes, files, at: now, capped }
  cache.set(dir, u)
  return u
}
export const forgetUsage = (dir: string): void => void cache.delete(dir)

/** Delete everything in the Bot's home (never the folder's parent, never through a link) and recreate the skeleton. End its processes first (endAll). */
export function wipeHome(ctx: Ctx, agentId: string, botName?: string): void {
  const root = botRoot(ctx, agentId)
  const botsDir = path.join(ctx.cfg.dataRoot, 'bots')
  const target = homeOf(ctx, agentId)
  if (fs.existsSync(target)) {
    if (fs.lstatSync(target).isSymbolicLink() || path.dirname(real(root)) !== real(botsDir)) throw new HttpError(409, 'The home folder is not where it should be; not deleting it.')
    removeTree(path.join(real(root), 'home'))
  }
  removeTree(incomingOf(ctx, agentId))
  forgetUsage(target)
  ensureHome(ctx, agentId, botName)
}
