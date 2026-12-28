import path from 'node:path'
import { SETTINGS_PATHS, DEFAULT_PROFILE_ID, isLaunchEngine, LAUNCH_ARGS_MAX, LAUNCH_ENV_KEY, LAUNCH_ENV_MAX, LAUNCH_SECRET_REF, PROFILE_ID, SECRET_REF, type EngineLaunch, type LaunchEngine, type LaunchEnvVar } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { rememberSecret } from '../../redact.js'
import { open, seal } from '../../secrets.js'
import { HttpError } from '../../util.js'
import { derefSecret, onProviderRemoved } from '../secrets/providers.js'
import { byName, fieldKey, fieldsOf } from '../vault/store.js'
import { engineChanged } from './clistate.js'
import { getProfile } from './profiles.js'
import type { Rec } from './store.js'

/**
 * Per-engine launch settings (providers-03): the environment variables, launch arguments and CLI path the owner set for an engine, and for each of its accounts on top.
 * `<engine>/default` is the engine's own list (every account inherits it); `<engine>/<profile id>` adds to it. A sensitive value is sealed in the store and never returned; a value may name
 * a vault secret (`{{vault:name}}`) so the key itself is never stored here. Resolved only at launch, from the session record, never from a request or a repo file.
 */
interface StoredVar { key: string; value?: string; sealed?: string; sensitive?: boolean }
interface Stored { id: string; engine: LaunchEngine; profile: string; env: StoredVar[]; args: string[]; binary: string }
const coll = (ctx: Ctx) => ctx.store<Stored>('engine_launch')
const idOf = (engine: string, profile: string): string => `${engine}/${profile}`

/** Names that would hand the child a different program, loader or Tabs's own channel: never settable here. The account folder variables belong to the account itself. */
const FORBIDDEN_KEY = /^(DYLD_|LD_|TABS_|BOATHOUSE_|NODE_OPTIONS$|NODE_PATH$|CLAUDE_CONFIG_DIR$|CODEX_HOME$|PATH$|HOME$|TMPDIR$)/i
/** Arguments that would turn off the gate: bypass and approval flags, sandbox changes, settings and plugin loading. The owner's own permission modes stay in Tabs's session options. */
const FORBIDDEN_ARG = /danger|bypass|yolo|skip-permission|full-auto|approval|sandbox|permission|--force\b|^-f$|settings|allowed-?tools|mcp-config|plugin-dir|add-dir|--trust\b/i

export function cleanEnv(raw: unknown, prev: StoredVar[] = [], dataRoot: string): StoredVar[] {
  if (!Array.isArray(raw)) throw new HttpError(400, 'env must be a list')
  if (raw.length > LAUNCH_ENV_MAX) throw new HttpError(400, `At most ${LAUNCH_ENV_MAX} variables`)
  const seen = new Set<string>()
  return raw.map((r: LaunchEnvVar): StoredVar => {
    const key = typeof r?.key === 'string' ? r.key.trim() : ''
    if (!LAUNCH_ENV_KEY.test(key)) throw new HttpError(400, `"${key.slice(0, 40)}" is not a variable name (letters, digits and _)`)
    if (FORBIDDEN_KEY.test(key)) throw new HttpError(400, `${key} cannot be set here`)
    if (seen.has(key)) throw new HttpError(400, `${key} is listed twice`)
    seen.add(key)
    const value = typeof r.value === 'string' ? r.value : undefined
    if (value !== undefined && (value.length > 4096 || value.includes('\0'))) throw new HttpError(400, `The value of ${key} is too long`)
    const ref = value !== undefined && (LAUNCH_SECRET_REF.test(value) || SECRET_REF.test(value))
    const sensitive = r.sensitive === true && !ref
    if (!sensitive) return { key, value: value ?? '' }
    if (value === undefined || value === '') { // a save that leaves the value out keeps the stored one
      const old = prev.find((p) => p.key === key && p.sealed)
      if (!old) throw new HttpError(400, `Give ${key} a value`)
      return { key, sealed: old.sealed, sensitive: true }
    }
    return { key, sealed: seal(dataRoot, value), sensitive: true }
  })
}

/** Arguments are one per entry: short, one line, and none of the flags above. */
export function cleanArgs(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new HttpError(400, 'args must be a list')
  if (raw.length > LAUNCH_ARGS_MAX) throw new HttpError(400, `At most ${LAUNCH_ARGS_MAX} arguments`)
  return raw.map((a) => {
    const s = typeof a === 'string' ? a.trim() : ''
    if (!s || s.length > 500 || /[\0\r\n]/.test(s)) throw new HttpError(400, 'An argument must be one short line')
    if (FORBIDDEN_ARG.test(s)) throw new HttpError(400, `"${s.slice(0, 60)}" is a flag Tabs does not pass: permissions and sandboxing are decided by the session's mode`)
    return s
  })
}
export const cleanBinary = (raw: unknown): string => {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (s && (!path.isAbsolute(s) || s.length > 1000 || /[\0\r\n]/.test(s))) throw new HttpError(400, 'The CLI path must be an absolute path')
  return s
}

function target(ctx: Ctx, engine: unknown, profile: unknown): { engine: LaunchEngine; profile: string } {
  if (!isLaunchEngine(engine)) throw new HttpError(400, 'This engine has no launch settings')
  const p = String(profile ?? DEFAULT_PROFILE_ID)
  if (p !== DEFAULT_PROFILE_ID && (!PROFILE_ID.test(p) || !(engine === 'claude-code' || engine === 'codex') || !getProfile(ctx, engine, p))) throw new HttpError(404, 'No such account')
  return { engine, profile: p }
}

/** What the owner sees: sensitive values are never sent, only that one is stored. */
export function readLaunch(ctx: Ctx, engine: unknown, profile: unknown): EngineLaunch {
  const t = target(ctx, engine, profile)
  const s = coll(ctx).get(idOf(t.engine, t.profile))
  return { ...t, env: (s?.env ?? []).map((v) => (v.sensitive ? { key: v.key, sensitive: true, set: true } : { key: v.key, value: v.value ?? '' })), args: s?.args ?? [], binary: s?.binary ?? '' }
}

export function writeLaunch(ctx: Ctx, engine: unknown, profile: unknown, body: { env?: unknown; args?: unknown; binary?: unknown }): EngineLaunch {
  const t = target(ctx, engine, profile)
  const id = idOf(t.engine, t.profile)
  const prev = coll(ctx).get(id)
  coll(ctx).put({ id, ...t, env: cleanEnv(body.env ?? [], prev?.env, ctx.cfg.dataRoot), args: cleanArgs(body.args ?? []), binary: cleanBinary(body.binary) })
  engineChanged()
  return readLaunch(ctx, t.engine, t.profile)
}

/** A value's final text: a vault reference is read here (a local secret; a 1Password entry is read only by the vault's own tools). */
function resolveValue(ctx: Ctx, v: StoredVar): string {
  let out: string
  if (v.sealed) out = open(ctx.cfg.dataRoot, v.sealed)
  else {
    const val = v.value ?? ''
    if (SECRET_REF.test(val)) { // a secret provider (1Password): read just before launch by warmLaunch, never stored
      const hit = refs.get(val)
      if (!hit || hit.exp < Date.now()) throw new RefsNeeded()
      return hit.v
    }
    if (!LAUNCH_SECRET_REF.test(val)) return val
    const [name, field] = val.slice(8, -2).split('.')
    const sec = byName(ctx, name!)
    if (!sec) throw new HttpError(409, `${v.key} uses the vault secret "${name}", which does not exist. Change it in ${SETTINGS_PATHS.codingAccounts}.`)
    if (sec.source === 'op') throw new HttpError(409, `${v.key} uses a 1Password entry. Save its value as a local vault secret to use it here.`)
    return fieldsOf(ctx, sec)[fieldKey(sec, field)]! // fieldsOf hides what is secret in it, and not a login's username: that is ordinary text
  }
  rememberSecret(out) // log lines and transcripts hide it from here on
  return out
}

/** Values of secret-provider references, read a moment before a launch and kept only for that launch. */
const refs = new Map<string, { v: string; exp: number }>()
const REF_KEEP_MS = 30_000
/** Thrown by launchOf when a reference has not been read yet: warmLaunch, then call again. */
export class RefsNeeded extends Error { constructor() { super('Reading secrets from the password manager'); this.name = 'RefsNeeded' } }

export interface Launch { env: Record<string, string>; args: string[]; bin?: string }
const NONE: Launch = { env: {}, args: [] }

function rowsOf(ctx: Ctx, rec: Pick<Rec, 'engine' | 'profile'>): Stored[] {
  const engine = rec.engine ?? 'claude-code'
  if (!isLaunchEngine(engine)) return []
  const ids = [idOf(engine, DEFAULT_PROFILE_ID), ...(rec.profile && rec.profile.id !== DEFAULT_PROFILE_ID ? [idOf(engine, rec.profile.id)] : [])]
  return ids.map((i) => coll(ctx).get(i)).filter((r): r is Stored => !!r)
}

/** The account's own arguments replace the engine's. */
const argsOf = (rows: Stored[]): string[] => (rows.at(-1)?.args.length ? rows.at(-1)!.args : rows[0]?.args ?? [])
/** The model Claude Code's launch arguments name, for a session with none of its own. */
export const launchModel = (ctx: Ctx, rec: Pick<Rec, 'engine' | 'profile'>): string | undefined => claudeExtraArgs(argsOf(rowsOf(ctx, rec))).model ?? undefined
/** One variable of a launch for showing, the account's over the engine's. undefined: not set. null: set to something only a start reads (sealed, or a secret's reference). */
export function shownVar(ctx: Ctx, rec: Pick<Rec, 'engine' | 'profile'>, key: string): string | null | undefined {
  const v = rowsOf(ctx, rec).flatMap((r) => r.env).filter((e) => e.key === key).at(-1)
  return v && (v.sealed || [SECRET_REF, LAUNCH_SECRET_REF].some((r) => r.test(v.value ?? '')) ? null : v.value ?? '')
}

/** The launch of a session's engine and account: the engine's list, then the account's over it. A secret that cannot be read fails the start with a plain sentence. */
export function launchOf(ctx: Ctx, rec: Pick<Rec, 'engine' | 'profile'>, readRefs = true): Launch {
  const engine = rec.engine ?? 'claude-code'
  if (!isLaunchEngine(engine)) return NONE
  const rows = rowsOf(ctx, rec)
  if (!rows.length) return NONE
  const env: Record<string, string> = {}
  for (const r of rows) for (const v of r.env) { if (!readRefs && v.value && SECRET_REF.test(v.value)) continue; env[v.key] = resolveValue(ctx, v) } // a status poll must not open the password manager
  const bin = [...rows].reverse().find((r) => r.binary)?.binary
  return { env, args: argsOf(rows), ...(bin ? { bin } : {}) }
}

/** Read every secret-provider reference this launch needs (the password manager may take seconds), so the synchronous launchOf can use them. */
export async function warmLaunch(ctx: Ctx, rec: Pick<Rec, 'engine' | 'profile'>): Promise<void> {
  for (const r of rowsOf(ctx, rec)) for (const v of r.env) {
    if (!v.value || !SECRET_REF.test(v.value)) continue
    const out = await derefSecret(ctx, v.value)
    rememberSecret(out)
    refs.set(v.value, { v: out, exp: Date.now() + REF_KEEP_MS })
  }
}
/** warmLaunch, then launchOf. */
export async function launchOfAsync(ctx: Ctx, rec: Pick<Rec, 'engine' | 'profile'>): Promise<Launch> { await warmLaunch(ctx, rec); return launchOf(ctx, rec) }

/** Claude's SDK takes flags as `extraArgs` (name without dashes -> value or null). `--name value`, `--name=value` and `--name`. Anything else (a lone word, a `-x` short flag) is dropped. */
export function claudeExtraArgs(args: string[]): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (let i = 0; i < args.length; i++) {
    const m = /^--([A-Za-z][\w-]*)(?:=(.*))?$/.exec(args[i]!)
    if (!m) continue
    if (m[2] !== undefined) out[m[1]!] = m[2]
    else if (args[i + 1] !== undefined && !args[i + 1]!.startsWith('-')) out[m[1]!] = args[++i]!
    else out[m[1]!] = null
  }
  return out
}

/** Removing a secret provider blanks the variables that read from it. */
onProviderRemoved((ctx, provider) => {
  for (const r of coll(ctx).list()) {
    if (r.env.some((v) => v.value && SECRET_REF.exec(v.value)?.[1] === provider)) coll(ctx).put({ ...r, env: r.env.map((v) => (v.value && SECRET_REF.exec(v.value)?.[1] === provider ? { key: v.key, value: '' } : v)) })
  }
  engineChanged()
})
