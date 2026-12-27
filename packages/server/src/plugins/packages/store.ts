import { SETTINGS_PATHS } from '@boathouse/protocol'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { PackageDiff, PackageOrigin, StageResponse } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { rawCtx } from '../../rawctx.js'
import { HttpError } from '../../util.js'
import { closeSession, forget, manifestFor, servers, type McpServer } from '../mcp/servers.js'
import type { PluginManifest } from '../types.js'
import { runHooks } from './hooks.js'
import { diffPackages } from './diff.js'
import { deps } from './net.js'
import { contentHash, verifySignature, type SigFile, type SignatureState } from './signing.js'
import { previewOf, validate, type Files, type Hooks, type Validated } from './validate.js'

export const STAGE_TTL = 15 * 60_000
export interface Installed {
  id: string
  name: string
  version: string
  sha256: string
  origin: PackageOrigin
  installedAt: number
  /** What follows the package when a Bot turns it on: its MCP plugins and skills. */
  members: { plugins: string[]; skills: string[] }
  files: { path: string; sha256: string }[]
  icon: string
  homepage?: string
  description: string
  guide?: string
  /** Present when the package was signed at install; re-verified against `sha256` on every status check. */
  signature?: SigFile
  hooks?: Hooks
}
export interface Staged { id: string; pkgId: string; dir: string; sha256: string; origin: PackageOrigin; expiresAt: number }

export const installed = (ctx: Ctx) => ctx.store<Installed>('pkg_installed')
export const staged = (ctx: Ctx) => ctx.store<Staged>('pkg_staged')
export const pluginId = (id: string): `pkg:${string}` => `pkg:${id}`
export const mcpId = (pkg: string, server: string): string => `${pkg}-${server}`
export const root = (ctx: Ctx): string => path.join(ctx.cfg.dataRoot, 'packages')
const dirOf = (ctx: Ctx, id: string) => path.join(root(ctx), id)
const stagingRoot = (ctx: Ctx) => path.join(root(ctx), '.staging')
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex')
const now = (): number => deps.now()

// ---- disk ----
function writeFiles(dir: string, files: Files): void {
  for (const [p, data] of files) {
    const f = path.join(dir, p)
    fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 })
    fs.writeFileSync(f, data, { mode: 0o600 })
  }
}
export function readDir(dir: string): Files {
  const out: Files = new Map()
  const walk = (rel: string): void => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(r)
      else if (e.isFile()) out.set(r, fs.readFileSync(path.join(dir, r)))
    }
  }
  walk('')
  return out
}
const rm = (p: string) => fs.rmSync(p, { recursive: true, force: true })

/** The installed package as it is on disk now, validated; undefined when missing or no longer a valid package. */
export function readInstalled(ctx: Ctx, id: string): Extract<Validated, { ok: true }> | undefined {
  try {
    const v = validate(readDir(dirOf(ctx, id)))
    return v.ok ? v : undefined
  } catch { return undefined }
}
/** Pin check: the files on disk still hash to what the owner approved. */
export function intact(ctx: Ctx, row: Installed): boolean {
  const k = `${ctx.cfg.dataRoot}|${row.id}|${row.sha256}`
  // status(), the prompt build and the app list ask this many times a turn: re-hash only when a file's size, change time or inode (or the file list) differs from the last check
  let ok = false
  let sig: string | undefined
  try { sig = diskSig(dirOf(ctx, row.id)) } catch { /* missing: not intact */ }
  const hit = sig === undefined ? undefined : checked.get(k)
  if (hit && hit.sig === sig) ok = hit.ok
  else {
    try { ok = contentHash(readDir(dirOf(ctx, row.id))) === row.sha256 } catch { /* missing or unreadable: not intact */ }
    if (sig !== undefined) checked.set(k, { sig, ok })
  }
  if (ok) broken.delete(k)
  else if (!broken.has(k)) { broken.add(k); ctx.audit.log('pkg_integrity_failed', undefined, { id: row.id, version: row.version, sha256: row.sha256 }) } // once per flip, not per status() call
  return ok
}
const broken = new Set<string>()
const checked = new Map<string, { sig: string; ok: boolean }>()
/** Every directory and file with its size, change time (ctime moves on any write, and cannot be set back) and inode: what the last hash was taken over. */
function diskSig(dir: string): string {
  const parts: string[] = []
  const walk = (rel: string): void => {
    const d = path.join(dir, rel)
    const st = fs.statSync(d)
    parts.push(`${rel}/|${st.ctimeMs}|${st.mtimeMs}|${st.ino}`)
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(r)
      else if (e.isFile()) { const f = fs.statSync(path.join(dir, r)); parts.push(`${r}|${f.size}|${f.ctimeMs}|${f.mtimeMs}|${f.ino}`) }
    }
  }
  walk('')
  return parts.join('\n')
}

// ---- staging ----
/** Drop expired (or, at boot, all) staged packages and anything half-swapped. */
export function sweep(ctx: Ctx, all = false): void {
  for (const s of staged(ctx).list()) if (all || s.expiresAt <= now()) { rm(s.dir); staged(ctx).del(s.id) }
  try {
    for (const n of fs.readdirSync(root(ctx))) if (n.startsWith('.old-')) rm(path.join(root(ctx), n))
    if (all) rm(stagingRoot(ctx))
  } catch { /* no packages dir yet */ }
}

export interface StageInput { files: Files; origin: PackageOrigin; expectedSha256?: string; expectedFrom?: 'catalog' | 'owner'; mustBe?: string }

/** The one install policy, for stage and install alike: a bad signature always refuses; no signature needs the owner's switch. */
function gate(ctx: Ctx, sig: SignatureState): void {
  if (sig.state === 'invalid') throw new HttpError(400, `This plugin's signature check failed: ${sig.reason}. It was not installed.`)
  if (sig.state === 'unsigned' && !ctx.settings.get().allowUnsignedPlugins) throw new HttpError(400, 'This plugin is not signed by Tabs. To install third-party plugins, turn on "Allow unsigned plugins" in ' + SETTINGS_PATHS.unsignedPlugins + '.')
}

/** Validate and (when it would change anything) stage a package. Nothing is installed; nothing is written if it is already up to date. */
export function stage(ctx: Ctx, input: StageInput): StageResponse {
  sweep(ctx)
  const v = validate(input.files)
  if (!v.ok) throw new HttpError(400, v.problems.join('\n'))
  gate(ctx, v.signature)
  if (input.expectedSha256 && v.sha256 !== input.expectedSha256) {
    throw new HttpError(400, input.expectedFrom === 'catalog' ? "The download does not match the catalog's hash." : 'The download does not match the hash you entered.')
  }
  const id = v.manifest.id
  if (input.mustBe && input.mustBe !== id) throw new HttpError(400, `The download is a different package (${id}), not ${input.mustBe}.`)
  const preview = previewOf(v)
  const row = installed(ctx).get(id)
  let update: StageResponse['update']
  if (row) {
    const old = readInstalled(ctx, id)
    if (old && old.sha256 === v.sha256 && !!row.signature === (v.signature.state === 'signed') && intact(ctx, row)) return { preview, update: { upToDate: true, installedVersion: row.version } }
    const diff: PackageDiff | undefined = old ? diffPackages(old, v) : undefined
    update = { upToDate: false, installedVersion: row.version, ...(diff ? { diff } : {}) }
  }
  const token = crypto.randomBytes(16).toString('hex')
  const dir = path.join(stagingRoot(ctx), token)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFiles(dir, v.files)
  staged(ctx).put({ id: token, pkgId: id, dir, sha256: v.sha256, origin: input.origin, expiresAt: now() + STAGE_TTL })
  return { token, preview, ...(update ? { update } : {}) }
}

export function cancel(ctx: Ctx, token: string): void {
  const s = staged(ctx).get(token)
  if (s) { rm(s.dir); staged(ctx).del(token) }
}

// ---- install ----
export const manifestOf = (ctx: Ctx, row: Installed): PluginManifest => ({
  id: pluginId(row.id), name: row.name, icon: row.icon, ...(row.homepage ? { homepage: row.homepage } : {}), version: row.version, description: row.description.slice(0, 100),
  tools: [], hot: [], outbound: [], suggestable: true, defaultEnabled: false,
  ...(row.guide ? { guide: row.guide } : {}),
  status: () => {
    if (!intact(ctx, row)) return { state: 'needs_review' }
    const sig = row.signature ? verifySignature(row.signature, row.sha256) : undefined
    if (sig && !sig.ok) return { state: 'error', error: `Signature check failed: ${sig.reason}. Remove and reinstall it.` }
    if (!sig && !ctx.settings.get().allowUnsignedPlugins) return { state: 'error', error: `Unsigned plugin. Turn on "Allow unsigned plugins" in ${SETTINGS_PATHS.unsignedPlugins} to use it.` }
    return { state: 'ready' }
  },
  bundle: () => installed(ctx).get(row.id)?.members ?? row.members,
  ...(row.hooks ? { runEvent: (c, e) => runHooks(c, row, e) } : {}),
})

const setOff = (ctx: Ctx, id: string, off: boolean) => {
  const cur = ctx.settings.get().disabledPlugins
  if (cur.includes(id) !== off) rawCtx(ctx).settings.put({ disabledPlugins: off ? [...cur, id] : cur.filter((x) => x !== id) }, 'owner') // kernel write; setOff is also reached by the ungated package install route
}
export { setOff }

/** Install a staged package, after the client echoed the hash it showed. Fresh installs start off; an update keeps the on/off state. */
export async function install(ctx: Ctx, token: string, echoed: unknown): Promise<Installed> {
  const s = staged(ctx).get(token)
  if (!s) throw new HttpError(404, 'That install was cancelled or never started. Stage the package again.')
  if (s.expiresAt <= now()) { cancel(ctx, token); throw new HttpError(410, 'This review expired. Stage the package again.') }
  if (echoed !== s.sha256) throw new HttpError(409, 'The package changed since you reviewed it. Review it again.')
  const v = validate(readDir(s.dir))
  if (!v.ok || v.sha256 !== s.sha256) { cancel(ctx, token); throw new HttpError(409, 'The staged files changed on disk. Stage the package again.') }
  if (v.signature.state === 'invalid') cancel(ctx, token) // someone touched the staged files
  gate(ctx, v.signature)
  const { manifest: m } = v
  const old = installed(ctx).get(m.id)
  const source = pluginId(m.id)

  // Conflicts first, so a refusal leaves nothing half-installed.
  const skillNames = m.skills.map((d) => d.split('/').pop()!)
  for (const n of skillNames) if (ctx.skills.has(n) && ctx.skills.get(n)!.source !== source) throw new HttpError(409, `A skill named "${n}" is already installed. Remove it or rename the one in the package.`)
  for (const sv of m.mcp) { const ex = servers(ctx).get(mcpId(m.id, sv.id)); if (ex && ex.source !== source) throw new HttpError(409, `An MCP server with the id "${mcpId(m.id, sv.id)}" already exists.`) }

  // Skills: into the skills store (pinned by its own hash); ones the new version dropped go away.
  for (const [i, d] of m.skills.entries()) ctx.skills.installFromPath(path.join(s.dir, d), source, true, skillNames[i])
  for (const n of old?.members.skills ?? []) if (!skillNames.includes(n)) dropSkill(ctx, n)

  // MCP servers: kept (with their token and approval) while the URL is unchanged; a new URL starts over, and never inherits the old token.
  const plugins: string[] = []
  for (const sv of m.mcp) {
    const id = mcpId(m.id, sv.id)
    const ex = servers(ctx).get(id)
    const knobs: McpServer['knobs'] = {
      ...(sv.enabled_tools ? { enabledTools: sv.enabled_tools } : {}), ...(sv.startup_timeout_sec ? { startupMs: sv.startup_timeout_sec * 1000 } : {}),
      ...(sv.tools ? { outputTokens: Object.fromEntries(Object.entries(sv.tools).flatMap(([k, t]) => (t.output_token_limit ? [[k, t.output_token_limit]] : []))) } : {}),
    }
    const k = Object.keys(knobs).length ? { knobs } : { knobs: undefined }
    const base: McpServer = ex && ex.url === sv.url ? { ...ex, name: sv.name, auth: sv.auth, authHeader: sv.auth_header, transport: undefined, stdio: undefined, ...k } : { id, name: sv.name, url: sv.url, hash: '', tools: [], source, auth: sv.auth, ...(sv.auth_header ? { authHeader: sv.auth_header } : {}), ...k }
    if (ex && ex.url !== sv.url) { await closeSession(ctx, id); await ctx.plugins.purgeSource(`mcp:${id}`) }
    servers(ctx).put(base)
    ctx.plugins.register(manifestFor(ctx, base))
    plugins.push(`mcp:${id}`)
  }
  for (const p of old?.members.plugins ?? []) if (!plugins.includes(p)) { await forget(ctx, p.slice(4)); await ctx.plugins.purgeSource(p) }

  // Files: swap the pinned copy in.
  const final = dirOf(ctx, m.id)
  const aside = path.join(root(ctx), `.old-${token}`)
  if (fs.existsSync(final)) fs.renameSync(final, aside)
  fs.renameSync(s.dir, final)
  rm(aside)
  staged(ctx).del(token)

  const row: Installed = {
    id: m.id, name: m.name, version: m.version, sha256: v.sha256, origin: s.origin, installedAt: now(),
    members: { plugins, skills: skillNames },
    files: [...v.files].map(([p, d]) => ({ path: p, sha256: sha(d) })).sort((a, b) => (a.path < b.path ? -1 : 1)),
    icon: m.icon, ...(v.signature.state === 'signed' ? { signature: v.signature.file } : {}), ...(m.homepage ? { homepage: m.homepage } : {}), description: m.description, ...(m.guide ? { guide: v.files.get(m.guide)!.toString('utf8') } : {}),
    ...(m.hooks ? { hooks: m.hooks } : {}),
  }
  installed(ctx).put(row)
  ctx.plugins.register(manifestOf(ctx, row))
  if (!old) setOff(ctx, source, true) // installed means off until the owner turns it on
  else for (const a of ctx.agents.list()) { // Bots that already use the package get the new members too
    if (a.kind === 'bot' && a.plugins?.includes(source)) rawCtx(ctx).agents.update(a.id, { plugins: [...new Set([...a.plugins.filter((p) => !(old.members.plugins.includes(p) && !plugins.includes(p))), ...plugins])], skills: [...new Set([...(a.skills ?? []).filter((n) => skillNames.includes(n) || !old.members.skills.includes(n)), ...skillNames])] })
  }
  ctx.audit.log(old ? 'pkg_updated' : 'pkg_installed', undefined, { id: m.id, version: m.version, sha256: v.sha256, ...(old ? { from: old.version, fromSha256: old.sha256 } : {}), origin: s.origin.kind, signed: v.signature.state === 'signed' })
  return row
}

function dropSkill(ctx: Ctx, name: string): void {
  if (ctx.skills.has(name)) ctx.skills.remove(name)
  for (const a of ctx.agents.list()) if (a.skills?.includes(name)) rawCtx(ctx).agents.update(a.id, { skills: a.skills.filter((n) => n !== name) })
}

/** Remove a package cleanly: Bots, skills, MCP servers, their saved data, the files and the switch. */
export async function remove(ctx: Ctx, id: string): Promise<void> {
  const row = installed(ctx).get(id)
  if (!row) throw new HttpError(404, 'No such package')
  const source = pluginId(id)
  for (const p of row.members.plugins) { await forget(ctx, p.slice(4)); await ctx.plugins.purgeSource(p) }
  for (const n of row.members.skills) dropSkill(ctx, n)
  for (const a of ctx.agents.list()) if (a.plugins?.includes(source)) ctx.agents.update(a.id, { plugins: a.plugins.filter((p) => p !== source) })
  await ctx.plugins.purgeSource(source)
  ctx.plugins.unregister(source)
  setOff(ctx, source, false)
  installed(ctx).del(id)
  rm(dirOf(ctx, id))
  ctx.audit.log('pkg_removed', undefined, { id, version: row.version, sha256: row.sha256 })
}

/** Rebuild one runtime plugin per installed package (boot). Never touches the network. */
export function register(ctx: Ctx): void {
  sweep(ctx, true)
  for (const row of installed(ctx).list()) ctx.plugins.register(manifestOf(ctx, row))
}

