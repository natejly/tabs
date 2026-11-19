import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { NativeEngine, NativeMessage, NativeSession, NativeTranscript } from '@boathouse/protocol'

/**
 * The owner's own Claude Code and Codex sessions, read from the CLIs' documented transcript folders: `$CLAUDE_CONFIG_DIR|~/.claude/projects/<folder>/<id>.jsonl`
 * and `$CODEX_HOME|~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl` (+ archived_sessions). Read-only.
 *
 * Only transcript files are ever opened: a file is read when (1) its name has the exact shape of a transcript, (2) it sits at the depth the CLI writes it, (3) it is a
 * regular file, not a link, and (4) its real path is still inside the transcript root. Anything else (auth.json, settings, a link pointing out) is never opened.
 * Callers address a session by engine + id, never by path. Everything read from a transcript is untrusted: `clean` strips terminal escapes and control characters
 * and shows bidi / zero-width characters as visible marks.
 */

export const LIMITS = {
  /** Bytes read per file when summarising for the list. */
  listScan: 4 * 1024 * 1024,
  /** Bytes read per file for one transcript view. */
  viewScan: 32 * 1024 * 1024,
  /** A single JSON line longer than this is skipped, never held in memory. */
  line: 1024 * 1024,
  /** Codex: only the first line (session_meta) is read to learn the folder. */
  head: 256 * 1024,
  msgChars: 8000,
  viewMsgs: 200,
  /** Codex rollouts looked at per listing (newest first). */
  codexFiles: 2500,
  perEngine: 60,
  title: 90,
}

const real = (p: string): string | undefined => { try { return fs.realpathSync(p) } catch { return undefined } }

/** Test seam: the clock is not used; the roots come from the environment every call so a test can point them at a fake HOME. */
export function roots(): { claude?: string; codex: string[] } {
  const home = os.homedir()
  const cl = process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude')
  const cx = process.env.CODEX_HOME || path.join(home, '.codex')
  return { claude: real(path.join(cl, 'projects')), codex: ['sessions', 'archived_sessions'].map((d) => real(path.join(cx, d))).filter((x): x is string => !!x) }
}

// ---- cleaning ----------------------------------------------------------------

/* eslint-disable no-control-regex, no-misleading-character-class -- the classes are the lists of characters to remove or expose */
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g
const DCS = /\u001b[PX^_][^\u001b]*(?:\u001b\\)?/g // device control, SOS, PM, APC strings
const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g
const ESC = /\u001b[@-Z\\-_ -/]*[0-~]?/g
const C1 = /[\u0080-\u009f]/g
const C0 = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
const DANGEROUS = /[\u00AD\u061C\u115F\u1160\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFA0]|[\u{E0000}-\u{E007F}]/gu
/* eslint-enable no-control-regex, no-misleading-character-class */
const mark = (c: string): string => `‹U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}›`

/** Untrusted text made safe to store and show: no terminal escapes, no control characters, bidi and zero-width characters visible, at most `max` characters. */
export function clean(input: unknown, max: number): string {
  let s = typeof input === 'string' ? input : ''
  if (s.length > max * 4) s = s.slice(0, max * 4) // never regex over a megabyte
  s = (s as string & { toWellFormed?(): string }).toWellFormed?.() ?? s
  s = s.replace(OSC, '').replace(DCS, '').replace(CSI, '').replace(ESC, '').replace(/\r\n?/g, '\n').replace(C1, '').replace(C0, '').replace(DANGEROUS, mark)
  return s.length > max ? `${s.slice(0, max)}…` : s
}
const oneLine = (s: string, max: number): string => clean(s, max * 2).replace(/\s+/g, ' ').trim().slice(0, max)

// ---- the allowlist -------------------------------------------------------------

const CLAUDE_FILE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,79}\.jsonl$/
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const CODEX_FILE = new RegExp(`^rollout-\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-(${UUID})\\.jsonl$`)
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$/
export const validId = (id: unknown): id is string => typeof id === 'string' && ID.test(id)

/** The id and engine of a file that may be read, or undefined. `file` is absolute; nothing is opened here. */
export function allowedTranscript(file: unknown): { engine: NativeEngine; id: string; file: string } | undefined {
  if (typeof file !== 'string' || file.includes('\0') || !path.isAbsolute(file)) return undefined
  let st: fs.Stats
  try { st = fs.lstatSync(file) } catch { return undefined }
  if (!st.isFile()) return undefined // a symlink, a folder, a device: never
  const rp = real(file)
  if (!rp) return undefined
  const base = path.basename(rp)
  const r = roots()
  const inside = (root: string): string[] | undefined => {
    const rel = path.relative(root, rp)
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep) : undefined
  }
  if (r.claude) {
    const parts = inside(r.claude)
    if (parts && parts.length === 2 && CLAUDE_FILE.test(base) && parts[0] !== '.' && !parts[0]!.startsWith('..')) return { engine: 'claude-code', id: base.slice(0, -'.jsonl'.length), file: rp }
  }
  for (const root of r.codex) {
    const parts = inside(root)
    const m = CODEX_FILE.exec(base)
    if (parts && m && parts.length >= 1 && parts.length <= 4) return { engine: 'codex', id: m[1]!.toLowerCase(), file: rp }
  }
  return undefined
}

// ---- reading -------------------------------------------------------------------

/** Read a transcript's lines, never holding more than one line (capped) and at most `maxBytes`. `on` returns false to stop. */
async function scan(file: string, maxBytes: number, on: (line: string) => boolean | void): Promise<{ truncated: boolean; bytes: number }> {
  const ok = allowedTranscript(file)
  if (!ok) throw new Error('Not a transcript file')
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)
  const fh = await fs.promises.open(ok.file, flags)
  try {
    const st = await fh.stat()
    if (!st.isFile()) throw new Error('Not a transcript file')
    const buf = Buffer.allocUnsafe(64 * 1024)
    let pos = 0, carry: Buffer[] = [], carried = 0, skipping = false, stopped = false
    while (pos < maxBytes && !stopped) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, maxBytes - pos), pos)
      if (!bytesRead) return { truncated: false, bytes: st.size }
      pos += bytesRead
      let from = 0
      for (;;) {
        const nl = buf.indexOf(10, from)
        const end = nl === -1 ? bytesRead : nl
        if (!skipping) {
          carried += end - from
          if (carried > LIMITS.line) { skipping = true; carry = []; carried = 0 }
          else carry.push(Buffer.from(buf.subarray(from, end)))
        }
        if (nl === -1) break
        if (!skipping && carried > 0) { if (on(Buffer.concat(carry).toString('utf8')) === false) { stopped = true; break } }
        carry = []; carried = 0; skipping = false; from = nl + 1
      }
    }
    return { truncated: !stopped && st.size > pos, bytes: st.size }
  } finally { await fh.close() }
}

const num = (v: unknown): number | undefined => { const t = typeof v === 'string' ? Date.parse(v) : typeof v === 'number' ? v : NaN; return Number.isFinite(t) ? t : undefined }
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined)

/** Text the CLI itself injected as a "user" turn (slash-command echoes, reminders, the context Codex prepends): not something the owner typed. */
const INJECTED = /^\s*(?:<(?:command-name|command-message|command-args|local-command-stdout|local-command-stderr|system-reminder|environment_context|user_instructions|user_action|turn_aborted|ide_[a-z_]+)\b|Caveat: The messages below|# AGENTS\.md instructions for)/i

interface Acc { cwd?: string; branch?: string; first?: number; last?: number; custom?: string; ai?: string; summary?: string; messages: NativeMessage[]; count: number }

const textOf = (content: unknown, kinds: readonly string[]): string => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((b) => { const o = obj(b); return o && typeof o.type === 'string' && kinds.includes(o.type) && typeof o.text === 'string' ? o.text : '' }).filter(Boolean).join('\n\n')
}
const push = (a: Acc, role: NativeMessage['role'], raw: string, at: number | undefined, keep: number): void => {
  const t = raw.trim()
  if (!t || (role === 'user' && INJECTED.test(t))) return
  a.count++
  if (keep > 0) { a.messages.push({ role, text: clean(t, LIMITS.msgChars), ...(at ? { at } : {}) }); if (a.messages.length > keep) a.messages.shift() }
  else if (!a.messages.length && role === 'user') a.messages.push({ role, text: oneLine(t, LIMITS.title) }) // the list keeps only the first prompt, for a title
}

function claudeLine(o: Record<string, unknown>, a: Acc, keep: number): void {
  const at = num(o.timestamp)
  if (at) { a.first ??= at; a.last = at }
  if (typeof o.cwd === 'string' && o.cwd) a.cwd ??= o.cwd
  if (typeof o.gitBranch === 'string' && o.gitBranch && o.gitBranch !== 'HEAD') a.branch = o.gitBranch
  switch (o.type) {
    case 'custom-title': if (str(o.customTitle)) a.custom = o.customTitle as string; return
    case 'ai-title': if (str(o.aiTitle)) a.ai = o.aiTitle as string; return
    case 'summary': if (str(o.summary)) a.summary = o.summary as string; return
    case 'user': case 'assistant': {
      if (o.isSidechain === true || o.isMeta === true) return
      const m = obj(o.message)
      if (!m) return
      push(a, o.type, textOf(m.content, ['text']), at, keep)
    }
  }
}

function codexLine(o: Record<string, unknown>, a: Acc, keep: number): void {
  const at = num(o.timestamp)
  if (at) { a.first ??= at; a.last = at }
  const p = obj(o.payload)
  switch (o.type) {
    case 'session_meta': {
      if (!p) return
      if (str(p.cwd)) a.cwd ??= p.cwd as string
      const g = obj(p.git)
      if (g && str(g.branch)) a.branch ??= g.branch as string
      return
    }
    case 'turn_context': if (p && str(p.cwd)) a.cwd ??= p.cwd as string; return
    case 'response_item': {
      if (p?.type !== 'message' || (p.role !== 'user' && p.role !== 'assistant')) return
      push(a, p.role, textOf(p.content, ['input_text', 'output_text', 'text']), at, keep)
      return
    }
    default: // the first Codex format: bare items, and a header with the id and no cwd
      if (o.type === 'message' && (o.role === 'user' || o.role === 'assistant')) push(a, o.role, textOf(o.content, ['input_text', 'output_text', 'text']), at, keep)
  }
}

/** Parse one file. `keep` = how many of the last messages to retain (0: only the first prompt, for a title). */
async function parse(file: string, engine: NativeEngine, maxBytes: number, keep: number, headOnly = false): Promise<{ a: Acc; truncated: boolean; bytes: number }> {
  const a: Acc = { messages: [], count: 0 }
  let n = 0
  const res = await scan(file, headOnly ? LIMITS.head : maxBytes, (line) => {
    n++
    let o: unknown
    try { o = JSON.parse(line) } catch { return } // a torn or hostile line: skipped
    const r = obj(o)
    if (!r) return
    if (engine === 'claude-code') claudeLine(r, a, keep); else codexLine(r, a, keep)
    if (headOnly && a.cwd) return false
  })
  void n
  return { a, truncated: res.truncated, bytes: res.bytes }
}

const titleOf = (a: Acc, first: string | undefined): string => oneLine(a.custom ?? a.ai ?? a.summary ?? first ?? 'Untitled session', LIMITS.title) || 'Untitled session'

const cache = new Map<string, NativeSession | null>() // path|mtime|size -> summary (null: not this repo's, or unreadable)
const CACHE_MAX = 4000
const remember = <T>(m: Map<string, T>, k: string, v: T): T => { if (m.size > CACHE_MAX) m.delete(m.keys().next().value as string); m.set(k, v); return v }

async function summarise(file: string, engine: NativeEngine, id: string, st: fs.Stats): Promise<NativeSession | undefined> {
  const k = `${file}|${st.mtimeMs}|${st.size}`
  if (cache.has(k)) return cache.get(k) ?? undefined
  try {
    const { a, truncated, bytes } = await parse(file, engine, LIMITS.listScan, 0)
    if (!a.cwd) return remember(cache, k, null) ?? undefined
    const s: NativeSession = { engine, id, title: titleOf(a, a.messages[0]?.text), cwd: clean(a.cwd, 500), ...(a.branch ? { branch: clean(a.branch, 120) } : {}), ...(a.first ? { startedAt: a.first } : {}), updatedAt: Math.round(st.mtimeMs), messages: a.count, ...(truncated ? { approx: true as const } : {}), bytes }
    return remember(cache, k, s) ?? undefined
  } catch { return remember(cache, k, null) ?? undefined }
}

const claudeFolder = (p: string): string => p.replace(/[^A-Za-z0-9]/g, '-')
const inside = (cwd: string, bases: string[]): boolean => { const c = real(cwd) ?? path.resolve(cwd); return bases.some((b) => c === b || c.startsWith(b + path.sep)) }
const sorted = (xs: fs.Dirent[]): fs.Dirent[] => xs.sort((a, b) => (a.name < b.name ? 1 : -1))

/** Real directories directly under `dir` (links are never followed), names newest-first. */
const subdirs = (dir: string): fs.Dirent[] => { try { return sorted(fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory())) } catch { return [] } }
const regFiles = (dir: string): fs.Dirent[] => { try { return sorted(fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile())) } catch { return [] } }

async function mapLimit<T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length)
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { for (let j = i++; j < xs.length; j = i++) out[j] = await f(xs[j]!) }))
  return out
}

/** Claude Code sessions whose working folder is the repo or inside it (or one of its worktrees). */
async function listClaude(bases: string[]): Promise<NativeSession[]> {
  const root = roots().claude
  if (!root) return []
  const want = bases.map(claudeFolder)
  const files: { file: string; id: string; st: fs.Stats }[] = []
  for (const d of subdirs(root)) {
    if (!want.some((w) => d.name === w || d.name.startsWith(`${w}-`))) continue
    for (const f of regFiles(path.join(root, d.name))) {
      if (!CLAUDE_FILE.test(f.name)) continue
      const file = path.join(root, d.name, f.name)
      try { files.push({ file, id: f.name.slice(0, -6), st: fs.lstatSync(file) }) } catch { /* gone */ }
    }
  }
  files.sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)
  const found = await mapLimit(files.slice(0, LIMITS.perEngine * 2), 4, (f) => summarise(f.file, 'claude-code', f.id, f.st))
  return found.filter((s): s is NativeSession => !!s && inside(s.cwd, bases))
}

const codexFiles = function* (): Generator<{ file: string; id: string }> {
  let seen = 0
  for (const root of roots().codex) {
    const walk = function* (dir: string, depth: number): Generator<{ file: string; id: string }> {
      for (const f of regFiles(dir)) { const m = CODEX_FILE.exec(f.name); if (m) { if (++seen > LIMITS.codexFiles) return; yield { file: path.join(dir, f.name), id: m[1]!.toLowerCase() } } }
      if (depth < 3) for (const d of subdirs(dir)) { yield* walk(path.join(dir, d.name), depth + 1); if (seen > LIMITS.codexFiles) return }
    }
    yield* walk(root, 0)
  }
}

const cwdCache = new Map<string, string | null>()
/** Codex sessions whose working folder is the repo or inside it. Only a rollout's first line is read to decide; matches are then summarised. */
async function listCodex(bases: string[]): Promise<NativeSession[]> {
  const hits: { file: string; id: string; st: fs.Stats }[] = []
  for (const f of codexFiles()) {
    let st: fs.Stats
    try { st = fs.lstatSync(f.file) } catch { continue }
    const k = `${f.file}|${st.mtimeMs}|${st.size}`
    let cwd = cwdCache.get(k)
    if (cwd === undefined) {
      try { cwd = (await parse(f.file, 'codex', LIMITS.head, 0, true)).a.cwd ?? null } catch { cwd = null }
      remember(cwdCache, k, cwd)
    }
    if (cwd && inside(cwd, bases)) { hits.push({ ...f, st }); if (hits.length >= LIMITS.perEngine) break }
  }
  const found = await mapLimit(hits, 4, (f) => summarise(f.file, 'codex', f.id, f.st))
  return found.filter((s): s is NativeSession => !!s)
}

/** The native sessions of a repo: its main folder and the worktree folders given, newest first. Never throws; an engine whose folder is missing just has none. */
export async function listNative(repoPath: string, worktreePaths: string[] = []): Promise<NativeSession[]> {
  const bases = [...new Set([repoPath, ...worktreePaths].map((p) => real(p) ?? path.resolve(p)))]
  const [a, b] = await Promise.all([listClaude(bases).catch(() => []), listCodex(bases).catch(() => [])])
  return [...a, ...b].sort((x, y) => y.updatedAt - x.updatedAt)
}

/** The file of one session. Claude: `<root>/<folder>/<id>.jsonl`; Codex: the rollout whose name ends in the id. Only allowlisted files come back. */
export function findTranscript(engine: NativeEngine, id: string): string | undefined {
  if (!validId(id)) return undefined
  if (engine === 'claude-code') {
    const root = roots().claude
    if (!root) return undefined
    for (const d of subdirs(root)) { const f = path.join(root, d.name, `${id}.jsonl`); if (allowedTranscript(f)?.id === id) return allowedTranscript(f)!.file }
    return undefined
  }
  const want = id.toLowerCase()
  for (const f of codexFiles()) if (f.id === want && allowedTranscript(f.file)) return allowedTranscript(f.file)!.file
  return undefined
}

/** One session's summary plus its last messages, as plain data (never markup, never instructions). */
export async function readNative(engine: NativeEngine, id: string): Promise<NativeTranscript | undefined> {
  const file = findTranscript(engine, id)
  if (!file) return undefined
  const st = fs.lstatSync(file)
  const { a, truncated, bytes } = await parse(file, engine, LIMITS.viewScan, LIMITS.viewMsgs)
  if (!a.cwd) return undefined
  const session: NativeSession = {
    engine, id: engine === 'codex' ? id.toLowerCase() : id, title: titleOf(a, a.messages.find((m) => m.role === 'user')?.text), cwd: clean(a.cwd, 500), ...(a.branch ? { branch: clean(a.branch, 120) } : {}),
    ...(a.first ? { startedAt: a.first } : {}), updatedAt: Math.round(st.mtimeMs), messages: a.count, ...(truncated ? { approx: true as const } : {}), bytes,
  }
  return { session, messages: a.messages, hidden: Math.max(0, a.count - a.messages.length), ...(truncated ? { truncated: true as const } : {}) }
}
