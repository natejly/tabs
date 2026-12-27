import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Skill, SkillCandidate, SkillDetail } from '@boathouse/protocol'
import { Coll, type DB } from './db.js'
import { HttpError, uid } from './util.js'

export const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/
const MAX_NAME = 64
const MAX_DESC = 1024
const MAX_FILES = 200
const MAX_BYTES = 5_000_000
const MAX_BODY = 100_000
const SKIP = new Set(['.git', 'node_modules', '.DS_Store'])

// ---- SKILL.md (agentskills.io) ----

/** Minimal YAML-subset frontmatter: `key: value`, quoted values, `|`/`>` blocks, wrapped plain scalars, `- item` lists. Nested maps are ignored. */
export function parseFrontmatter(src: string): { meta: Record<string, string | string[]>; body: string } {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(src)
  if (!m) throw new Error('SKILL.md must start with a --- frontmatter block')
  const lines = m[1].split(/\r?\n/)
  const meta: Record<string, string | string[]> = {}
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(lines[i])
    if (!kv) continue
    const [, key, rest] = kv
    const cont: string[] = []
    while (i + 1 < lines.length && (/^[ \t]/.test(lines[i + 1]) || lines[i + 1] === '')) cont.push(lines[++i])
    const inner = cont.map((l) => l.trim())
    if (/^[|>][+-]?$/.test(rest.trim())) meta[key] = (rest.trim().startsWith('|') ? inner.join('\n') : inner.join(' ')).trim()
    else if (rest.trim() === '') {
      const items = inner.filter((l) => l.startsWith('- ')).map((l) => unquote(l.slice(2)))
      if (items.length) meta[key] = items
    } else meta[key] = unquote([rest.trim(), ...inner].filter(Boolean).join(' '))
  }
  return { meta, body: (m[2] ?? '').replace(/^\r?\n/, '') }
}
function unquote(v: string): string {
  const s = v.trim()
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s) as string
    } catch {
      return s.slice(1, -1)
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'")
  return s
}
const toList = (v: string | string[] | undefined): string[] | undefined => {
  if (v === undefined) return undefined
  const items = Array.isArray(v) ? v : v.replace(/^\[|\]$/g, '').split(/[\s,]+/)
  const out = items.map((x) => x.trim()).filter(Boolean)
  return out.length ? out : undefined
}

export interface Parsed { name: string; description: string; allowedTools?: string[]; body: string }
/** K1 spec validation. `folder` is the directory name the skill must match. */
export function validateSkillMd(src: string, folder: string, max = MAX_BODY): Parsed {
  if (src.length > max) throw new Error(`SKILL.md is larger than ${max} characters`)
  const { meta, body } = parseFrontmatter(src)
  const name = typeof meta.name === 'string' ? meta.name : ''
  const description = typeof meta.description === 'string' ? meta.description.trim() : ''
  if (!name || name.length > MAX_NAME || !SKILL_NAME.test(name)) throw new Error('Skill "name" must be lowercase letters, digits and single hyphens, at most 64 characters')
  if (name !== folder) throw new Error(`Skill name "${name}" must match its folder name "${folder}"`)
  if (!description) throw new Error('Skill "description" is required')
  if (description.length > MAX_DESC) throw new Error(`Skill "description" must be at most ${MAX_DESC} characters`)
  const allowedTools = toList(meta['allowed-tools'])
  return { name, description, ...(allowedTools ? { allowedTools } : {}), body }
}

// ---- folders ----

/** Regular files under `dir` (no symlinks), relative POSIX paths, sorted. Throws when over the limits. */
export function listFiles(dir: string): string[] {
  const out: string[] = []
  let bytes = 0
  const walk = (rel: string, depth: number): void => {
    if (depth > 6) return
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (SKIP.has(e.name) || e.isSymbolicLink()) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(r, depth + 1)
      else if (e.isFile()) {
        bytes += fs.statSync(path.join(dir, r)).size
        if (out.push(r) > MAX_FILES) throw new Error(`Skill has more than ${MAX_FILES} files`)
        if (bytes > MAX_BYTES) throw new Error(`Skill is larger than ${MAX_BYTES / 1_000_000} MB`)
      }
    }
  }
  walk('', 0)
  return out.sort()
}

/** K3: SHA-256 over relative paths + contents. */
export function hashDir(dir: string): string {
  return hashFiles(listFiles(dir).map((f) => [f, fs.readFileSync(path.join(dir, f))]))
}
/** The same digest for files held in memory (sorted by path first). */
export function hashFiles(files: Iterable<readonly [string, Buffer]>): string {
  const h = crypto.createHash('sha256')
  for (const [f, data] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) h.update(`${f}\0${data.length}\0`).update(data)
  return h.digest('hex')
}

function copyDir(src: string, dst: string): void {
  for (const f of listFiles(src)) {
    fs.mkdirSync(path.dirname(path.join(dst, f)), { recursive: true, mode: 0o700 })
    fs.copyFileSync(path.join(src, f), path.join(dst, f))
    fs.chmodSync(path.join(dst, f), 0o600)
  }
}

export class Skills {
  readonly root: string
  private coll: Coll<Skill & { id: string }>
  constructor(db: DB, dataRoot: string, private claudeDir: () => string) {
    this.root = path.join(dataRoot, 'skills')
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 })
    this.coll = new Coll(db, 'skills')
  }

  list = (): Skill[] => this.coll.list().map(({ id: _id, ...s }) => s)
  get(name: string): Skill | undefined {
    const r = this.coll.get(name)
    if (!r) return undefined
    const { id: _id, ...s } = r
    return s
  }
  has = (name: string): boolean => !!this.coll.get(name)
  dir = (name: string): string => path.join(this.root, name)

  /** Full text for the review screen. */
  detail(name: string): SkillDetail {
    const s = this.get(name)
    if (!s) throw new HttpError(404, 'No such skill')
    const md = fs.readFileSync(path.join(this.dir(name), 'SKILL.md'), 'utf8')
    return { ...s, body: md }
  }

  /** K3: the skill if its folder still matches the pinned hash; otherwise it is marked `changed` and unusable. */
  verified(name: string): Skill | undefined {
    const r = this.coll.get(name)
    if (!r || r.status !== 'ok') return undefined
    let ok = false
    try {
      ok = hashDir(this.dir(name)) === r.hash
    } catch {
      /* missing or oversized: treated as changed */
    }
    if (!ok) {
      this.coll.put({ ...r, status: 'changed' })
      return undefined
    }
    const { id: _id, ...s } = r
    return s
  }

  /** The owner reviewed a changed skill: re-validate and re-pin. */
  acceptChanges(name: string): Skill {
    const r = this.coll.get(name)
    if (!r) throw new HttpError(404, 'No such skill')
    const dir = this.dir(name)
    const p = this.validateDir(dir, name)
    return this.save({ ...r, description: p.description, allowedTools: p.allowedTools, files: listFiles(dir), hash: hashDir(dir), status: 'ok' })
  }

  remove(name: string): void {
    if (!this.coll.del(name)) throw new HttpError(404, 'No such skill')
    fs.rmSync(this.dir(name), { recursive: true, force: true })
  }

  /** K4: copy a folder the owner picked into the store. */
  installFromPath(src: string, source: Skill['source'] = 'folder', replace = false, folderName?: string): Skill {
    const abs = path.resolve(src)
    let real: string
    try {
      real = fs.realpathSync(abs)
      if (!fs.statSync(real).isDirectory()) throw new Error('not a directory')
    } catch {
      throw new HttpError(400, `Install failed because "${src}" is not a folder. Pick the skill's folder (the one containing SKILL.md).`)
    }
    if (real === this.root || real.startsWith(this.root + path.sep)) throw new HttpError(400, 'That folder is already inside the skills store')
    return this.place(real, folderName ?? path.basename(abs), source, replace)
  }

  /** Built-in skill pinned from a repo file: (re)installed when missing or different. Returns true when it wrote. */
  ensureBuiltin(name: string, description: string, body: string, files: Record<string, string> = {}): boolean {
    const md = skillMd(name, description, body)
    const f = path.join(this.dir(name), 'SKILL.md')
    const same = (rel: string, text: string) => { try { return fs.readFileSync(path.join(this.dir(name), rel), 'utf8') === text } catch { return false } }
    if (this.get(name)?.source === 'builtin' && this.verified(name) && fs.readFileSync(f, 'utf8') === md && Object.entries(files).every(([r, t]) => same(r, t)) && this.get(name)!.files.length === Object.keys(files).length + 1) return false
    const tmp = fs.mkdtempSync(path.join(this.root, '.new-'))
    try {
      const folder = path.join(tmp, name)
      fs.mkdirSync(folder, { mode: 0o700 })
      fs.writeFileSync(path.join(folder, 'SKILL.md'), md, { mode: 0o600 })
      for (const [rel, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, rel), text, { mode: 0o600 }) // flat files only
      this.place(folder, name, 'builtin', true)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
    return true
  }

  /** K5: an agent-authored skill the owner accepted. */
  installText(name: string, description: string, body: string, replace = false): Skill {
    const tmp = fs.mkdtempSync(path.join(this.root, '.new-'))
    try {
      const folder = path.join(tmp, name)
      fs.mkdirSync(folder, { mode: 0o700 })
      fs.writeFileSync(path.join(folder, 'SKILL.md'), skillMd(name, description, body), { mode: 0o600 })
      return this.place(folder, name, 'agent', replace)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }

  /** K4: skills in ~/.claude/skills (or wherever `claudeDir` points). */
  claudeCandidates(): SkillCandidate[] {
    const dir = this.claudeDir()
    let names: string[]
    try {
      names = fs.readdirSync(dir).filter((n) => !n.startsWith('.')).sort()
    } catch {
      return []
    }
    const out: SkillCandidate[] = []
    for (const n of names) {
      const p = path.join(dir, n)
      try {
        if (!fs.statSync(p).isDirectory()) continue // follows a symlinked folder
        if (!fs.existsSync(path.join(p, 'SKILL.md'))) continue
      } catch {
        continue
      }
      try {
        const parsed = this.validateDir(fs.realpathSync(p), n)
        out.push({ name: n, description: parsed.description, valid: true, installed: this.has(n) })
      } catch (e) {
        out.push({ name: n, valid: false, reason: (e as Error).message, installed: this.has(n) })
      }
    }
    return out
  }

  importClaude(names: string[], replace = false): { installed: Skill[]; failed: { name: string; reason: string }[] } {
    const installed: Skill[] = []
    const failed: { name: string; reason: string }[] = []
    for (const n of names) {
      if (!SKILL_NAME.test(n)) {
        failed.push({ name: n, reason: 'Not a valid skill name' })
        continue
      }
      try {
        installed.push(this.installFromPath(path.join(this.claudeDir(), n), 'claude', replace, n))
      } catch (e) {
        failed.push({ name: n, reason: (e as Error).message })
      }
    }
    return { installed, failed }
  }

  private validateDir(dir: string, folder: string, max?: number): Parsed {
    const f = path.join(dir, 'SKILL.md')
    if (!fs.existsSync(f)) throw new Error('No SKILL.md in that folder')
    return validateSkillMd(fs.readFileSync(f, 'utf8'), folder, max)
  }

  private place(srcDir: string, folder: string, source: Skill['source'], replace: boolean): Skill {
    let parsed: Parsed
    try {
      parsed = this.validateDir(srcDir, folder, source === 'builtin' ? Infinity : undefined) // the limit is for skills from elsewhere: when the app's own guide outgrew it, every start skipped the rest of the core migrations
    } catch (e) {
      throw new HttpError(400, `Install failed because ${(e as Error).message}. Fix the skill and try again.`)
    }
    if (this.has(folder) && !replace) throw new HttpError(409, `A skill named "${folder}" is already installed`)
    const tmp = path.join(this.root, `.tmp-${uid()}`)
    try {
      copyDir(srcDir, tmp)
      const files = listFiles(tmp)
      const hash = hashDir(tmp)
      fs.rmSync(this.dir(folder), { recursive: true, force: true })
      fs.renameSync(tmp, this.dir(folder))
      return this.save({ name: folder, description: parsed.description, ...(parsed.allowedTools ? { allowedTools: parsed.allowedTools } : {}), files, hash, status: 'ok', source, installedAt: Date.now() })
    } catch (e) {
      fs.rmSync(tmp, { recursive: true, force: true })
      if (e instanceof HttpError) throw e
      throw new HttpError(400, `Install failed because ${(e as Error).message}.`)
    }
  }

  private save(s: Skill): Skill {
    this.coll.put({ ...s, id: s.name })
    return s
  }
}

/** SKILL.md text for an agent-authored skill. */
export function skillMd(name: string, description: string, body: string): string {
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description.replace(/\s+/g, ' ').trim())}\n---\n\n${body.trim()}\n`
}

/** K5 input checks shared by `skill_propose` and the accept path. */
export function checkProposal(name: string, description: string, body: string): void {
  validateSkillMd(skillMd(name, description, body), name)
  if (!body.trim()) throw new Error('Skill body is empty')
}
