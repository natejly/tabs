import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CODE_ENGINE_LABELS, DEFAULT_PROFILE_ID, isProfileColor, isProfileEngine, PROFILE_BADGE_MAX, PROFILE_ENGINES, PROFILE_ID, PROFILE_NAME_MAX, PROFILES_PER_ENGINE, type EngineProfile, type ProfileEngine, type ProfilesRes } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { engineChanged } from './clistate.js'
import { sessions, type Rec } from './store.js'

/**
 * Engine accounts (profiles), T3 parity row 5. A stored profile is a name plus a private folder `<dataRoot>/engine-profiles/<engine>/<id>` (mode 0700) that the CLI uses as its own
 * config and sign-in home: CLAUDE_CONFIG_DIR for Claude Code, CODEX_HOME for Codex.
 * Boathouse only ever creates, lists and deletes the folder; it never opens a file in it. The folder is under the data root, so the secret-folder policy already refuses a worker's
 * read of it (policy.ts secretRoots). The Default profile is the CLI's normal location and is never stored.
 */
export interface StoredProfile { id: string; engine: ProfileEngine; name: string; createdAt: number; color?: EngineProfile['color']; badge?: string }
const coll = (ctx: Ctx) => ctx.store<StoredProfile>('claude_code_profiles')

export const profilesRoot = (ctx: Ctx): string => path.join(ctx.cfg.dataRoot, 'engine-profiles')
/** The folder of a stored profile. The id is checked against PROFILE_ID, never joined as given. */
export function profileDir(ctx: Ctx, p: Pick<StoredProfile, 'id' | 'engine'>): string {
  if (!PROFILE_ID.test(p.id) || !isProfileEngine(p.engine)) throw new HttpError(400, 'Not an engine account')
  return path.join(profilesRoot(ctx), p.engine, p.id)
}
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }

/** Make the folder (0700, also the two above it) and prove it is the real one under the root: a symlink swapped in for it would point a session at another folder. */
export function ensureDir(ctx: Ctx, p: StoredProfile): string {
  const dir = profileDir(ctx, p)
  const root = profilesRoot(ctx)
  for (const d of [root, path.dirname(dir), dir]) { fs.mkdirSync(d, { recursive: true, mode: 0o700 }); fs.chmodSync(d, 0o700) }
  if (fs.lstatSync(dir).isSymbolicLink() || real(dir) !== path.join(real(root), p.engine, p.id)) throw new HttpError(409, `The ${p.name} account folder is not where Tabs put it. Remove the account and add it again.`)
  return dir
}

const DEFAULT = (engine: ProfileEngine): EngineProfile => ({ id: DEFAULT_PROFILE_ID, engine, name: 'Default', default: true })
const view = (s: StoredProfile): EngineProfile => ({ id: s.id, engine: s.engine, name: s.name, createdAt: s.createdAt, ...(s.color ? { color: s.color } : {}), ...(s.badge ? { badge: s.badge } : {}) })
const norm = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

/** The profiles of an engine, Default first. For an engine without profiles (other agents) there is only the Default. This is the API the session composer and "Continue on..." call. */
export function listProfiles(ctx: Ctx, engine: string): EngineProfile[] {
  if (!isProfileEngine(engine)) return []
  return [DEFAULT(engine), ...coll(ctx).list().filter((s) => s.engine === engine).map(view)]
}
export const allProfiles = (ctx: Ctx): ProfilesRes => Object.fromEntries(PROFILE_ENGINES.map((e) => [e, listProfiles(ctx, e)])) as ProfilesRes
/** A profile of this engine by id (`default` too). Undefined when there is none: callers refuse rather than fall back to another account. */
export function getProfile(ctx: Ctx, engine: string, id: string): EngineProfile | undefined {
  if (!isProfileEngine(engine)) return undefined
  if (id === DEFAULT_PROFILE_ID) return DEFAULT(engine)
  const s = PROFILE_ID.test(id) ? coll(ctx).get(id) : undefined
  return s && s.engine === engine ? view(s) : undefined
}

const WORDS_DEFAULT = /^(default|normal|main|usual|regular)$/
const RESERVED_NAME = /^(default|normal|main|usual|regular|claude|claude code|codex|cursor|opencode)$/ // the CLI's own sign-in, and engine names ("use my claude" must never mean an account)
const DEFAULT_WORD = /\b(default|normal|main|usual|regular)\b/
/**
 * An account named in the owner's words ("work", "my personal claude", an id). Exact id or name first, then a profile whose whole name appears as words inside the phrase, then "default"-like words.
 * `undefined` = nothing named (use the Default). `{ none: true }` = words that name no account of this engine, `{ ambiguous }` = more than one fits: the caller asks the owner.
 */
export function matchProfile(ctx: Ctx, engine: string, words: string | undefined): EngineProfile | undefined | { none: true; known: string[] } | { ambiguous: string[] } {
  const w = norm(words ?? '')
  if (!w) return undefined
  const all = listProfiles(ctx, engine)
  const exact = all.find((p) => p.id === words?.trim() || norm(p.name) === w)
  if (exact) return exact
  const flat = (x: string): string => ` ${norm(x).replace(/[^\p{L}\p{N}]+/gu, ' ')} `
  const hits = all.filter((p) => !p.default && flat(w).includes(flat(p.name)))
  if (hits.length === 1) return hits[0]
  if (hits.length > 1) return { ambiguous: hits.map((p) => p.name) }
  if (all.length && DEFAULT_WORD.test(w)) return all[0]
  return { none: true, known: all.map((p) => p.name) }
}

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._'()+&-]*$/u
function cleanName(raw: unknown): string {
  const n = typeof raw === 'string' ? raw.normalize('NFKC').replace(/\s+/g, ' ').trim() : ''
  if (!n) throw new HttpError(400, 'Give the account a name')
  if (n.length > PROFILE_NAME_MAX) throw new HttpError(400, `Use at most ${PROFILE_NAME_MAX} characters`)
  if (!NAME.test(n)) throw new HttpError(400, 'Use letters, numbers, spaces and . _ - only')
  if (RESERVED_NAME.test(norm(n))) throw new HttpError(400, `"${n}" is reserved (the CLI's own sign-in, or an engine name)`)
  return n
}

export function createProfile(ctx: Ctx, engineRaw: unknown, nameRaw: unknown): EngineProfile {
  if (!isProfileEngine(engineRaw)) throw new HttpError(400, `Accounts are for ${PROFILE_ENGINES.map((e) => CODE_ENGINE_LABELS[e]).join(', ')}`)
  const engine = engineRaw
  const name = cleanName(nameRaw)
  const mine = coll(ctx).list().filter((s) => s.engine === engine)
  if (mine.some((s) => norm(s.name) === norm(name))) throw new HttpError(409, `There is already a ${CODE_ENGINE_LABELS[engine]} account called "${name}"`)
  if (mine.length >= PROFILES_PER_ENGINE) throw new HttpError(409, `At most ${PROFILES_PER_ENGINE} extra ${CODE_ENGINE_LABELS[engine]} accounts`)
  const rec: StoredProfile = { id: `p${crypto.randomBytes(6).toString('hex')}`, engine, name, createdAt: Date.now() }
  ensureDir(ctx, rec)
  coll(ctx).put(rec)
  engineChanged()
  return view(rec)
}

const stored = (ctx: Ctx, id: string): StoredProfile => {
  const s = PROFILE_ID.test(id) ? coll(ctx).get(id) : undefined
  if (!s) throw new HttpError(404, id === DEFAULT_PROFILE_ID ? 'The Default account is the CLI\'s own sign-in and cannot be changed here' : 'No such account')
  return s
}

/** Accent colour and initials badge for pickers: a named colour (or none) and up to PROFILE_BADGE_MAX letters or digits (or none = initials of the name). */
export function styleProfile(ctx: Ctx, id: string, o: { color?: unknown; badge?: unknown }): EngineProfile {
  const s = stored(ctx, id)
  const next: StoredProfile = { ...s }
  if (o.color !== undefined) { if (o.color === '' || o.color === null) delete next.color; else if (isProfileColor(o.color)) next.color = o.color; else throw new HttpError(400, 'Pick one of the listed colours') }
  if (o.badge !== undefined) {
    const b = typeof o.badge === 'string' ? o.badge.normalize('NFKC').trim() : ''
    if (b.length > PROFILE_BADGE_MAX || !/^[\p{L}\p{N}]*$/u.test(b)) throw new HttpError(400, `A badge is up to ${PROFILE_BADGE_MAX} letters or digits`)
    if (b) next.badge = b.toUpperCase(); else delete next.badge
  }
  coll(ctx).put(next)
  return view(next)
}

export function renameProfile(ctx: Ctx, id: string, nameRaw: unknown): EngineProfile {
  const s = stored(ctx, id)
  const name = cleanName(nameRaw)
  if (coll(ctx).list().some((o) => o.engine === s.engine && o.id !== s.id && norm(o.name) === norm(name))) throw new HttpError(409, `There is already a ${CODE_ENGINE_LABELS[s.engine]} account called "${name}"`)
  const next = { ...s, name }
  coll(ctx).put(next)
  engineChanged()
  for (const r of sessions(ctx).list()) if (r.profile?.id === id) sessions(ctx).put({ ...r, profile: { id, name } }) // history shows the current name
  return view(next)
}

/** Does any live session run under this profile? */
export const profileBusy = (ctx: Ctx, id: string): boolean => sessions(ctx).list().some((r) => r.profile?.id === id && r.live)

/** Delete the profile and its folder. Refused while a session runs under it. The route signs a Claude account out first (its own folder only) so its Keychain item goes too. */
export function checkRemovable(ctx: Ctx, id: string): StoredProfile {
  const s = stored(ctx, id)
  if (profileBusy(ctx, id)) throw new HttpError(409, `A session is running under "${s.name}". Stop it first.`)
  return s
}
export function removeProfile(ctx: Ctx, id: string): { removed: EngineProfile } {
  const s = checkRemovable(ctx, id)
  const dir = profileDir(ctx, s)
  try {
    const st = fs.lstatSync(dir)
    if (st.isSymbolicLink() || real(dir) !== path.join(real(profilesRoot(ctx)), s.engine, s.id)) throw new HttpError(409, 'The account folder is not where Tabs put it, so it was left alone. Remove it by hand.')
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  } catch (e) { if (e instanceof HttpError) throw e; if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new HttpError(500, 'The account folder could not be deleted') }
  coll(ctx).del(id)
  ctx.store('engine_launch').del(`${s.engine}/${id}`) // its environment and sealed values go with it
  engineChanged()
  return { removed: view(s) }
}

/** The profile a session record names. Throws (409) when it was removed: a session never silently runs on another account. */
export function profileOf(ctx: Ctx, rec: Pick<Rec, 'profile' | 'engine'>): StoredProfile | undefined {
  if (!rec.profile) return undefined
  const s = PROFILE_ID.test(rec.profile.id) ? coll(ctx).get(rec.profile.id) : undefined
  if (!s || s.engine !== (rec.engine ?? 'claude-code')) throw new HttpError(409, `The "${rec.profile.name}" account was removed. Start a new session on another account.`)
  return s
}

/**
 * The environment a profile adds to its engine's process (Claude Code, Codex), built here from the record and nowhere else: no request field, repo file, worktree or Bot text names the folder.
 * `undefined` = the Default (the CLI's own location, untouched).
 */
export function profileEnv(ctx: Ctx, rec: Pick<Rec, 'profile' | 'engine'>): Record<string, string> | undefined {
  const p = profileOf(ctx, rec)
  if (!p) return undefined
  const dir = ensureDir(ctx, p)
  if (p.engine === 'claude-code') return { CLAUDE_CONFIG_DIR: dir }
  if (p.engine === 'codex') return { CODEX_HOME: dir }
  return undefined
}
/** Where Claude Code's transcripts for this session live (`<config dir>/projects/...`): its profile folder, else CLAUDE_CONFIG_DIR, else ~/.claude. */
export function claudeConfigRoot(ctx: Ctx, rec: Pick<Rec, 'profile' | 'engine'>, home: string): string {
  let d: string | undefined
  try { d = profileEnv(ctx, rec)?.CLAUDE_CONFIG_DIR } catch { /* removed: no transcripts to find */ }
  return path.resolve(d ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude'))
}
/** The config folders `claude` may be running under: its own location (undefined) and every stored Claude Code account's folder that exists. Paths only; nothing is created or opened. */
export function claudeConfigDirs(ctx: Ctx): (string | undefined)[] {
  return [undefined, ...coll(ctx).list().filter((s) => s.engine === 'claude-code').map((s) => profileDir(ctx, s)).filter((d) => fs.existsSync(d))]
}
