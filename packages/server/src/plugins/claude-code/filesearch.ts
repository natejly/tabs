import fs from 'node:fs'
import path from 'node:path'
import { HttpError } from '../../util.js'
import { execFile } from 'node:child_process'
import vm from 'node:vm'
import { resolveIn } from './worktreefiles.js'
import { allFiles } from './attach.js'
import { MAX_INDEX } from './searchindex.js'
import { git } from './git.js'

export interface SearchOpts { matchCase?: boolean; word?: boolean; regex?: boolean }
export interface SearchHit { path: string; line: number; text: string; ranges: [number, number][] }
export interface SearchResult { hits: SearchHit[]; files: number; truncated: boolean }

const MAX_HITS = 500, PER_FILE = 100, MAX_BYTES = 1_000_000, BUDGET_MS = 4000, LINE = 300

export interface FileMatch { path: string; ranges: [number, number][] }

/** Lower case with accents dropped, one output unit per input unit so match positions line up with the original path. */
const fold = (s: string): string => {
  if (/^[\x00-\x7f]*$/.test(s)) return s.toLowerCase()
  let o = ''
  for (const ch of s) { const f = ch.normalize('NFD').charAt(0).toLowerCase(); o += f.length === ch.length ? f : ch }
  return o
}
const merge = (r: [number, number][]): [number, number][] => {
  const out: [number, number][] = []
  for (const [a, b] of [...r].sort((x, y) => x[0] - y[0])) { const l = out[out.length - 1]; if (l && a <= l[1]) l[1] = Math.max(l[1], b); else out.push([a, b]) }
  return out
}

/**
 * Go to file's match: every word of `q` somewhere in the path (a basename hit ranks first), else the letters of `q` in order (a fuzzy match, tighter spans first).
 * Case and accents never matter. `tier` orders the results; `ranges` mark the matched characters.
 */
export function fuzzyMatch(file: string, q: string): (FileMatch & { tier: number; span: number }) | null {
  const f = fold(file), base = f.lastIndexOf('/') + 1
  const words = fold(q).split(/\s+/).filter(Boolean)
  if (!words.length) return { path: file, ranges: [], tier: 1, span: 0 }
  const sub: [number, number][] = []
  let inBase = true
  for (const w of words) {
    let i = f.indexOf(w, base)
    if (i < 0) { inBase = false; i = f.indexOf(w) }
    if (i < 0) { sub.length = 0; break }
    sub.push([i, i + w.length])
  }
  if (sub.length === words.length) return { path: file, ranges: merge(sub), tier: inBase ? 0 : 1, span: 0 }
  const letters = words.join('')
  for (const from of base ? [base, 0] : [0]) {
    const at: number[] = []
    let j = from
    for (const c of letters) { j = f.indexOf(c, j); if (j < 0) break; at.push(j++) }
    if (at.length === letters.length) return { path: file, ranges: merge(at.map((i) => [i, i + 1] as [number, number])), tier: 2, span: at[at.length - 1]! - at[0]! }
  }
  return null
}

/** The picker's list: matches in order with the ranges to highlight. */
export function rankMatches(files: string[], q: string, limit = 200): FileMatch[] {
  const hits: NonNullable<ReturnType<typeof fuzzyMatch>>[] = []
  for (const f of files) { const m = fuzzyMatch(f, q); if (m) hits.push(m) }
  return hits.sort((a, b) => a.tier - b.tier || a.span - b.span || a.path.length - b.path.length || a.path.localeCompare(b.path)).slice(0, limit).map(({ path: p, ranges }) => ({ path: p, ranges }))
}

/** The longest pattern or text the box takes. */
export const QUERY_MAX = 500
/** The query as a global RegExp, or a 400 that says why it is not one. */
export function queryRegex(q: string, o: SearchOpts): RegExp {
  if (!q) throw new HttpError(400, 'Nothing to search for')
  if (q.length > QUERY_MAX) throw new HttpError(400, `Search for at most ${QUERY_MAX} characters`)
  const src = o.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  try { return new RegExp(o.word ? `\\b(?:${src})\\b` : src, o.matchCase ? 'g' : 'gi') } catch (e) { throw new HttpError(400, `Invalid regular expression: ${e instanceof Error ? e.message : 'bad pattern'}`.slice(0, 200)) }
}

/**
 * The line scan, as source for a separate V8 context: JavaScript cannot interrupt a regular expression in its own realm, but a vm `timeout` does stop one in another.
 * Plain JS on purpose (the transpiler's helpers do not exist there). Its arguments arrive as globals.
 */
const SCAN = new vm.Script(`(() => {
  const out = [], lines = text.split('\\n'), re = new RegExp(src, flags)
  for (let i = 0; i < lines.length && out.length < left; i++) {
    const l = lines[i].replace(/\\r$/, '').slice(0, 2000), ranges = []
    re.lastIndex = 0
    for (let m = re.exec(l); m && ranges.length < 20; m = re.exec(l)) { if (m[0] === '') { re.lastIndex++; continue }; if (m.index < LINE) ranges.push([m.index, Math.min(LINE, m.index + m[0].length)]) }
    if (ranges.length) out.push({ line: i + 1, text: l.slice(0, LINE), ranges })
  }
  return JSON.stringify(out)
})()`)
const scanner = vm.createContext({})
const SCAN_MS = 400
/** A pattern that backtracks without end is stopped here, not left to hold the server. */
export class SlowPattern extends HttpError { constructor() { super(400, 'That search pattern takes too long to run. Try a simpler one.') } }

/** The matching lines of one file's text. Each file gets a fraction of a second; a pattern that needs more throws SlowPattern. */
export function searchText(rel: string, text: string, re: RegExp, left = PER_FILE): SearchHit[] {
  Object.assign(scanner, { text, src: re.source, flags: re.flags, left, LINE })
  try { return (JSON.parse(String(SCAN.runInContext(scanner, { timeout: SCAN_MS }))) as Omit<SearchHit, 'path'>[]).map((h) => ({ path: rel, ...h })) } catch (e) {
    if ((e as { code?: string }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw new SlowPattern()
    throw e
  }
}

let rgMissing = false
/**
 * Files that contain the plain-text query, from ripgrep, so the regex pass reads only those. Null when ripgrep cannot narrow it (not installed, regex mode, non-ASCII text, an error).
 * Never follows links, ignores no config, and only ever narrows: the worktree list still decides what may be searched.
 */
function rgFiles(cwd: string, q: string, o: SearchOpts): Promise<Set<string> | null> {
  if (rgMissing || o.regex || /[^\x20-\x7e]/.test(q)) return Promise.resolve(null)
  return new Promise((resolve) => {
    execFile('rg', ['--no-config', '--no-messages', '--files-with-matches', '--null', '--fixed-strings', '--no-ignore', '--hidden', '--max-filesize', '1M', o.matchCase ? '--case-sensitive' : '--ignore-case', '-e', q, '.'], { cwd, timeout: 3000, maxBuffer: 16 * 1024 * 1024, env: { PATH: process.env.PATH ?? '' } }, (err, out) => {
      if (err) { const c = (err as { code?: unknown }).code; if (c === 'ENOENT') rgMissing = true; resolve(c === 1 ? new Set() : null); return }
      resolve(new Set(String(out).split('\0').filter(Boolean).map((f) => path.normalize(f))))
    })
  })
}

/**
 * The fallback when ripgrep is missing: files that contain the fixed string, from a read-only `git grep -l` (git.ts SHAPES, fixed safe flags). Null when it cannot narrow it
 * (regex mode, non-ASCII text, not a repository, an error). Files a `.ignore` `!` line brought back are added by the caller, since git does not list them.
 */
export async function gitFiles(cwd: string, q: string, o: SearchOpts): Promise<Set<string> | null> {
  if (o.regex || !q || q.length > 500 || /[^\x20-\x7e]/.test(q)) return null
  try { return new Set((await git(cwd, ['grep', '--untracked', '--no-color', '-I', '-l', '-z', `-F${o.matchCase ? '' : 'i'}${o.word ? 'w' : ''}`, '-e', q, '--'], { timeout: 3000, maxBuffer: 16 * 1024 * 1024 })).split('\0').filter(Boolean).map((f) => path.normalize(f))) }
  catch (e) { return (e as { code?: unknown }).code === 1 ? new Set() : null } // exit 1 is "no match"
}

/** Progress of a search: each batch of hits as they are found. */
export interface SearchProgress { onHits?(hits: SearchHit[], files: number): void; signal?: { aborted: boolean } }

/**
 * Content search over the worktree's tracked and new files (never ignored, never secrets: the same list the @file picker uses). Plain files only, no links, 1 MB and text only.
 * The file list is the watched index (25,000 entries, .gitignore and .ignore honoured); ripgrep (else git grep) narrows plain-text queries to the files that contain them, then the same regex pass finds the lines.
 * A time budget of 4 s bounds the pass. `progress.onHits` gets each batch as it is found, so a caller can answer within 250 ms and keep filling (grepjob.ts).
 */
export async function searchContents(cwd: string, q: string, o: SearchOpts, progress: SearchProgress = {}): Promise<SearchResult> {
  const re = queryRegex(q, o)
  const idx = await allFiles(cwd)
  const all = idx.files.slice(0, MAX_INDEX)
  let near = await rgFiles(cwd, q, o)
  if (!near) { near = await gitFiles(cwd, q, o); if (near) for (const f of idx.back) near.add(path.normalize(f)) }
  const files = near ? all.filter((f) => near.has(path.normalize(f))) : all
  const hits: SearchHit[] = []
  const end = Date.now() + BUDGET_MS
  let truncated = false, matched = 0
  const one = async (rel: string): Promise<SearchHit[]> => {
    try {
      // The list names a path; the folders on the way to it may have been swapped for links since. Resolve the real path and drop what leaves the worktree or turns out to be a secret.
      const abs = resolveIn({ root: cwd }, rel).abs, st = await fs.promises.lstat(abs)
      if (!st.isFile() || st.size > MAX_BYTES) return []
      const buf = await fs.promises.readFile(abs)
      if (buf.subarray(0, 8000).includes(0)) return []
      return searchText(rel, buf.toString('utf8'), new RegExp(re.source, re.flags))
    } catch (e) { if (e instanceof SlowPattern) throw e; return [] }
  }
  for (let i = 0; i < files.length; i += 16) {
    if (progress.signal?.aborted) break
    if (Date.now() > end) { truncated = true; break }
    const batch: SearchHit[] = []
    for (const h of await Promise.all(files.slice(i, i + 16).map(one))) {
      if (!h.length) continue
      matched++
      for (const x of h) { if (hits.length >= MAX_HITS) { truncated = true; break }; hits.push(x); batch.push(x) }
    }
    if (batch.length) progress.onHits?.(batch, matched)
    if (hits.length >= MAX_HITS) { truncated = true; break }
  }
  return { hits, files: matched, truncated }
}
