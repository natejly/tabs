import zlib from 'node:zlib'
import { z } from 'zod'
import type { PackagePreview } from '@boathouse/protocol'
import { validateSkillMd } from '../../skills.js'
import { CLAUDE_MCP, CLAUDE_PLUGIN, fromClaudePlugin, type Skipped } from './claudeplugin.js'
import { checkSignature, contentHash, type SignatureState } from './signing.js'

/**
 * Package validation. Declarative packages are text only: this module is the only code that touches raw zip entries, and it
 * decides everything (paths, sizes, file types, manifest) before a single byte reaches disk.
 */
export const LIMITS = { zip: 5_000_000, inflated: 10_000_000, entries: 200, file: 1_000_000, depth: 6, skills: 20, mcp: 5, hooks: 10, name: 100, guide: 4096 }
export const ALLOWED_EXT = ['.md', '.txt', '.json', '.yaml', '.yml', '.csv']
export const MANIFEST = 'boathouse-plugin.json'
/** Icons the app can draw; anything else becomes `plug`. */
export const ICONS = ['book', 'brain', 'globe', 'file', 'terminal', 'layout', 'tool', 'routines', 'library', 'sparkle', 'plug']

export type Files = Map<string, Buffer>
/** Entries a lenient read left out (hidden paths, executable files, symlinks), keyed by the Files map it returned. */
const droppedOf = new WeakMap<Files, Skipped[]>()
/** A package we refuse to read at all (bad zip, path trick, over a limit): one plain sentence. */
export class PkgError extends Error {}

// ---- paths ----
/** A problem sentence for an unsafe path, else null. Used for zip entries and folder uploads alike. */
export function pathProblem(p: string): string | null {
  const shown = JSON.stringify(p.replace(/[\0-\x1f]/g, '?')).slice(1, -1)
  if (!p) return 'A file has an empty name.'
  if (p.includes('\0')) return `"${shown}" has a NUL character in its name.`
  if (p.includes('\\')) return `"${shown}" uses a backslash in its path.`
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return `"${shown}" is an absolute path.`
  const seg = p.split('/')
  if (seg.some((s) => s === '..')) return `"${shown}" climbs out of the package with "..".`
  if (seg.some((s) => s === '' || s === '.')) return `"${shown}" is not a clean relative path.`
  if (seg.length > LIMITS.depth) return `"${shown}" is nested more than ${LIMITS.depth} folders deep.`
  return null
}
/** Hidden and tooling paths: hard errors for a Boathouse package, dropped from a Claude Code plugin. */
export function hiddenProblem(p: string): string | null {
  return p.split('/').some((s) => s.startsWith('.') || s === 'node_modules') ? `"${JSON.stringify(p.replace(/[\0-\x1f]/g, '?')).slice(1, -1)}" is a hidden or tooling file, which packages cannot carry.` : null
}
const KEEP_HIDDEN = new Set([CLAUDE_PLUGIN, CLAUDE_MCP])

const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 }
  return t
})()
const crc32 = (b: Buffer): number => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

const BAD_ZIP = 'This is not a readable zip file.'
/** Read a zip into memory under hard limits that count the bytes actually inflated, never the sizes the headers claim. */
export function unzip(buf: Buffer, lenient = false): Files {
  if (buf.length > LIMITS.zip) throw new PkgError(`The zip is larger than ${LIMITS.zip / 1_000_000} MB.`)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new PkgError(BAD_ZIP)
  const total = buf.readUInt16LE(eocd + 10)
  const cdSize = buf.readUInt32LE(eocd + 12)
  let off = buf.readUInt32LE(eocd + 16)
  if (total === 0xffff || cdSize === 0xffffffff || off === 0xffffffff || buf.readUInt16LE(eocd + 4) !== 0) throw new PkgError('Zip64 and multi-part zips are not supported.')
  if (total > LIMITS.entries) throw new PkgError(`The zip has more than ${LIMITS.entries} entries.`)
  if (off + cdSize > eocd) throw new PkgError(BAD_ZIP)
  const out: Files = new Map()
  const dropped: Skipped[] = []
  droppedOf.set(out, dropped)
  /** Strict: refuse. Lenient: leave the entry out and say so; validate() decides whether that is a problem. */
  const drop = (path: string, reason: string): void => { if (!lenient) throw new PkgError(reason); dropped.push({ path, reason }) }
  const seen = new Set<string>()
  let inflated = 0
  for (let n = 0; n < total; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) throw new PkgError(BAD_ZIP)
    const flags = buf.readUInt16LE(off + 8)
    const method = buf.readUInt16LE(off + 10)
    const crc = buf.readUInt32LE(off + 16)
    const csize = buf.readUInt32LE(off + 20)
    const usize = buf.readUInt32LE(off + 24)
    const nameLen = buf.readUInt16LE(off + 28)
    const next = off + 46 + nameLen + buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32)
    const mode = buf.readUInt32LE(off + 38) >>> 16
    const local = buf.readUInt32LE(off + 42)
    if (next > buf.length) throw new PkgError(BAD_ZIP)
    const raw = buf.toString('utf8', off + 46, off + 46 + nameLen)
    off = next
    const isDir = raw.endsWith('/')
    const name = isDir ? raw.slice(0, -1) : raw
    const bad = pathProblem(name)
    if (bad) throw new PkgError(bad)
    const key = name.toLowerCase()
    if (seen.has(key)) throw new PkgError(`"${name}" appears twice (names are compared ignoring case).`)
    seen.add(key)
    const hid = hiddenProblem(name)
    if (hid && (!lenient || isDir || !KEEP_HIDDEN.has(name))) { if (!isDir) drop(name, hid); else if (!lenient) throw new PkgError(hid); continue }
    if ((mode & 0o170000) === 0o120000) { drop(name, `"${name}" is a symbolic link, which packages cannot carry.`); continue }
    if (isDir) continue
    if (mode & 0o111) { drop(name, `"${name}" has the executable bit set, which packages cannot carry.`); continue }
    if (flags & 1) throw new PkgError(`"${name}" is encrypted.`)
    if (method !== 0 && method !== 8) throw new PkgError(`"${name}" uses an unsupported compression method.`)
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new PkgError(BAD_ZIP)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    if (start + csize > buf.length) throw new PkgError(BAD_ZIP)
    const room = Math.min(LIMITS.file, LIMITS.inflated - inflated)
    if (room <= 0) throw new PkgError(tooBig(name, true))
    const comp = buf.subarray(start, start + csize)
    let data: Buffer
    if (method === 0) {
      if (comp.length > room) throw new PkgError(tooBig(name, inflated + comp.length > LIMITS.inflated))
      data = Buffer.from(comp)
    } else {
      try { data = zlib.inflateRawSync(comp, { maxOutputLength: room }) } catch (e) {
        if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new PkgError(tooBig(name, LIMITS.inflated - inflated < LIMITS.file))
        throw new PkgError(`"${name}" is corrupt inside the zip.`)
      }
    }
    if (data.length !== usize || crc32(data) !== crc) throw new PkgError(`"${name}" is corrupt inside the zip.`)
    inflated += data.length
    out.set(name, data)
  }
  return out
}
const tooBig = (name: string, whole: boolean): string =>
  whole ? `The package is larger than ${LIMITS.inflated / 1_000_000} MB once unpacked.` : `"${name}" is larger than ${LIMITS.file / 1_000_000} MB once unpacked.`

/** A folder sent as JSON `{path: text}`: same path rules and caps as a zip. */
export function fromFolder(rec: Record<string, string>, lenient = false): Files {
  const out: Files = new Map()
  const dropped: Skipped[] = []
  droppedOf.set(out, dropped)
  const seen = new Set<string>()
  let total = 0
  const names = Object.keys(rec)
  if (names.length > LIMITS.entries) throw new PkgError(`The package has more than ${LIMITS.entries} files.`)
  for (const p of names) {
    const bad = pathProblem(p)
    if (bad) throw new PkgError(bad)
    if (seen.has(p.toLowerCase())) throw new PkgError(`"${p}" appears twice (names are compared ignoring case).`)
    seen.add(p.toLowerCase())
    const hid = hiddenProblem(p)
    if (hid && !(lenient && KEEP_HIDDEN.has(p))) { if (!lenient) throw new PkgError(hid); dropped.push({ path: p, reason: hid }); continue }
    const data = Buffer.from(String(rec[p]), 'utf8')
    total += data.length
    if (data.length > LIMITS.file) throw new PkgError(tooBig(p, false))
    if (total > LIMITS.inflated) throw new PkgError(tooBig(p, true))
    out.set(p, data)
  }
  return out
}

// ---- manifest ----
export const SLUG = /^[a-z][a-z0-9-]{1,31}$/
const semver = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/
const rel = z.string().min(1).max(200)
const hook = z.object({
  type: z.literal('mcp_tool'), server: z.string().min(1).max(32), tool: z.string().min(1).max(64),
  input: z.record(z.unknown()).refine((i) => JSON.stringify(i).length <= 4096, 'must be at most 4096 characters as JSON').optional(),
  timeout: z.number().positive().max(60).optional(),
}).strict()
const events = z.object(Object.fromEntries(['Stop', 'Interrupt', 'SubagentStop'].map((e) => [e, z.array(z.object({ matcher: z.string().optional(), hooks: z.array(hook) }).strict()).optional()]))).strict()
const hooksSchema = z.preprocess((v) => (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 && 'hooks' in v ? (v as { hooks: unknown }).hooks : v), events)
export type Hooks = z.infer<typeof events>
const hookList = (h: Hooks) => Object.entries(h).flatMap(([event, gs]) => (gs ?? []).flatMap((g) => g.hooks.map((x) => ({ event, ...x }))))
const schema = z
  .object({
    format: z.literal(1, { errorMap: () => ({ message: 'must be 1' }) }),
    id: z.string().regex(SLUG, 'must be 2-32 characters: lowercase letters, digits and hyphens, starting with a letter'),
    name: z.string().min(1).max(LIMITS.name),
    version: z.string().regex(semver, 'must look like 1.2.0'),
    description: z.string().min(1).max(200),
    icon: z.string().max(40).default('plug'),
    author: z.string().max(100).optional(),
    homepage: z.string().max(300).url().refine((u) => u.startsWith('https://'), 'must start with https://').optional(),
    guide: rel.optional(),
    skills: z.array(rel).max(LIMITS.skills, `at most ${LIMITS.skills} skills`).default([]),
    mcp: z
      .array(z.object({ id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'must be lowercase letters, digits and hyphens'), name: z.string().min(1).max(LIMITS.name), url: z.string().max(500), auth: z.enum(['none', 'bearer', 'header']), auth_header: z.string().regex(/^[A-Za-z0-9-]{1,64}$/, 'must be a header name').optional(), enabled_tools: z.array(z.string().max(64)).max(100).optional(), startup_timeout_sec: z.number().positive().max(120).optional(), tools: z.record(z.object({ output_token_limit: z.number().int().positive().max(100000).optional() }).strict()).optional() }).strict())
      .max(LIMITS.mcp, `at most ${LIMITS.mcp} MCP servers`)
      .default([]),
    hooks: hooksSchema.optional(),
    widgets: z.array(z.never()).max(0, 'must be empty in this version').default([]),
  })
  .strict()
export type Manifest = z.infer<typeof schema>

/** `https:` only, no credentials, and never an IP literal, `localhost` or `.local` (nothing is contacted at install time). */
/** Headers a package server must not set: the ones the protocol or the connection itself owns. */
const OWN_HEADERS = new Set(['host', 'content-length', 'content-type', 'accept', 'connection', 'transfer-encoding', 'upgrade', 'te', 'cookie', 'origin', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id'])
export const ownHeader = (n: string): boolean => OWN_HEADERS.has(n.toLowerCase())
export function mcpUrlProblem(raw: string): string | null {
  let u: URL
  try { u = new URL(raw) } catch { return 'is not a valid URL' }
  if (u.protocol !== 'https:') return 'must start with https://'
  if (u.username || u.password) return 'must not contain credentials'
  const h = u.hostname.toLowerCase().replace(/\.+$/, '') // "localhost." is still localhost
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.startsWith('[') || /^[\d.]+$/.test(h)) return 'must be a public host name, not an IP address, localhost or .local'
  return null
}

export type Validated = { ok: true; manifest: Manifest; files: Files; sha256: string; format: 'boathouse' | 'claude-code'; skipped: Skipped[]; signature: SignatureState } | { ok: false; problems: string[] }
const utf8 = new TextDecoder('utf-8', { fatal: true })
const text = (b: Buffer): string | null => { try { return b.includes(0) ? null : utf8.decode(b) } catch { return null } }

/** Every rule that is not about the container (zip/folder). Collects all problems so the owner can fix them in one pass. */
export function validate(input: Files): Validated {
  const problems: string[] = []
  const dropped = droppedOf.get(input) ?? []
  const claude = !input.has(MANIFEST) && input.has(CLAUDE_PLUGIN) // boathouse-plugin.json wins when both exist
  const skipped: Skipped[] = []
  let files = input
  const extOk = (p: string) => ALLOWED_EXT.some((e) => p.toLowerCase().endsWith(e))
  const bad = (p: string, data: Buffer): string | null => (!extOk(p) ? `${p} is not allowed: packages carry text files only (${ALLOWED_EXT.join(', ')}).` : text(data) === null ? `${p} is not valid UTF-8 text.` : null)
  // Anything a Boathouse package cannot carry is a problem; a Claude Code plugin just does not load it.
  if (claude) {
    files = new Map()
    for (const [p, data] of input) { const b = bad(p, data); if (b) skipped.push({ path: p, reason: b }); else files.set(p, data) }
    skipped.push(...dropped)
  } else {
    problems.push(...dropped.map((d) => d.reason))
    files = new Map()
    for (const [p, data] of input) {
      if (KEEP_HIDDEN.has(p)) { skipped.push({ path: p, reason: 'a Claude Code file; not loaded because boathouse-plugin.json takes precedence' }); continue }
      const b = bad(p, data) ?? hiddenProblem(p)
      if (b) problems.push(b); else files.set(p, data)
    }
  }
  const mf = claude ? undefined : files.get(MANIFEST)
  if (claude) {
    const m = fromClaudePlugin(files)
    if ('problems' in m) return { ok: false, problems: [...problems, ...m.problems] }
    skipped.push(...m.skipped)
    return finish(files, m.json, CLAUDE_PLUGIN, problems, 'claude-code', skipped)
  }
  if (!mf) {
    const nested = [...files.keys()].find((p) => p.endsWith(`/${MANIFEST}`) && p.split('/').length === 2)
    return { ok: false, problems: [...problems, nested ? `${MANIFEST} is inside the folder "${nested.split('/')[0]}". Put it at the top level of the package.` : `The package has no ${MANIFEST} at its top level.`] }
  }
  let json: unknown
  try { json = JSON.parse(text(mf) ?? '') } catch { return { ok: false, problems: [...problems, `${MANIFEST} is not valid JSON.`] } }
  return finish(files, json, MANIFEST, problems, 'boathouse', skipped)
}

/** Schema, skills, MCP URLs and signature for a manifest from either format. */
function finish(files: Files, json: unknown, label: string, problems: string[], format: 'boathouse' | 'claude-code', skipped: Skipped[]): Validated {
  const r = schema.safeParse(json)
  if (!r.success) return { ok: false, problems: [...problems, ...r.error.issues.map((i) => `${label}: ${i.path.join('.') || 'manifest'} ${i.message}`)] }
  const manifest = { ...r.data, icon: ICONS.includes(r.data.icon) ? r.data.icon : 'plug' }

  if (manifest.guide) {
    const g = files.get(manifest.guide)
    if (!g) problems.push(`The guide file ${manifest.guide} is missing.`)
    else if (g.length > LIMITS.guide) problems.push(`${manifest.guide} is larger than ${LIMITS.guide / 1024} KB; keep the guide short.`)
  }
  const names = new Set<string>()
  for (const dir of manifest.skills) {
    const bad = pathProblem(dir) ?? hiddenProblem(dir)
    if (bad) { problems.push(`Skill folder ${bad}`); continue }
    const md = files.get(`${dir}/SKILL.md`)
    if (!md) { problems.push(`${dir} has no SKILL.md.`); continue }
    const folder = dir.split('/').pop()!
    try { validateSkillMd(text(md) ?? '', folder) } catch (e) { problems.push(`${dir}/SKILL.md: ${(e as Error).message}.`) }
    if (names.has(folder)) problems.push(`Two skills are both named ${folder}.`)
    names.add(folder)
  }
  const ids = new Set<string>()
  for (const s of manifest.mcp) {
    const bad = mcpUrlProblem(s.url)
    if (bad) problems.push(`MCP server ${s.id}: the URL ${bad}.`)
    if ((s.auth === 'header') !== (s.auth_header !== undefined)) problems.push(`MCP server ${s.id}: auth "header" needs auth_header, and only it.`)
    if (s.auth_header && ownHeader(s.auth_header)) problems.push(`MCP server ${s.id}: the header ${s.auth_header} cannot be set by a package.`)
    if (ids.has(s.id)) problems.push(`Two MCP servers are both named ${s.id}.`)
    ids.add(s.id)
  }
  const hs = manifest.hooks ? hookList(manifest.hooks) : []
  if (hs.length > LIMITS.hooks) problems.push(`At most ${LIMITS.hooks} hooks.`)
  for (const h of hs) if (!ids.has(h.server)) problems.push(`Hook ${h.event}: ${h.server} is not one of the package's MCP servers.`)
  if (problems.length) return { ok: false, problems }
  return { ok: true, manifest, files, sha256: contentHash(files), format, skipped, signature: checkSignature(files) }
}

/** Everything the review dialog shows. */
export function previewOf(v: Extract<Validated, { ok: true }>): PackagePreview {
  const { manifest: m, files, sha256 } = v
  return {
    id: m.id, name: m.name, version: m.version, description: m.description, icon: m.icon, sha256, format: v.format, skipped: v.skipped,
    signature: v.signature.state === 'signed' ? { state: 'signed', keyId: v.signature.keyId } : v.signature.state === 'invalid' ? { state: 'invalid', reason: v.signature.reason } : { state: 'unsigned' },
    ...(m.author ? { author: m.author } : {}), ...(m.homepage ? { homepage: m.homepage } : {}),
    ...(m.guide ? { guide: files.get(m.guide)!.toString('utf8') } : {}),
    skills: m.skills.map((dir) => {
      const name = dir.split('/').pop()!
      const body = files.get(`${dir}/SKILL.md`)!.toString('utf8')
      return { name, description: validateSkillMd(body, name).description, body, files: [...files.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1)).sort() }
    }),
    mcp: m.mcp.map(({ id, name, url, auth }) => ({ id, name, url, auth })),
    ...(m.hooks ? { hooks: hookList(m.hooks).map(({ event, server, tool }) => ({ event, server, tool })) } : {}),
    files: [...files].map(([path, d]) => ({ path, size: d.length })).sort((a, b) => (a.path < b.path ? -1 : 1)),
  }
}
