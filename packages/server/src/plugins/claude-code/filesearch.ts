import fs from 'node:fs'
import path from 'node:path'
import { HttpError } from '../../util.js'
import { allFiles } from './attach.js'

export interface SearchOpts { matchCase?: boolean; word?: boolean; regex?: boolean }
export interface SearchHit { path: string; line: number; text: string; ranges: [number, number][] }
export interface SearchResult { hits: SearchHit[]; files: number; truncated: boolean }

const MAX_HITS = 500, PER_FILE = 100, MAX_BYTES = 1_000_000, BUDGET_MS = 4000, LINE = 300

/** The query as a global RegExp, or a 400 that says why it is not one. */
export function queryRegex(q: string, o: SearchOpts): RegExp {
  if (!q) throw new HttpError(400, 'Nothing to search for')
  const src = o.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  try { return new RegExp(o.word ? `\\b(?:${src})\\b` : src, o.matchCase ? 'g' : 'gi') } catch (e) { throw new HttpError(400, `Invalid regular expression: ${e instanceof Error ? e.message : 'bad pattern'}`.slice(0, 200)) }
}

/** The matching lines of one file's text. */
export function searchText(rel: string, text: string, re: RegExp, left = PER_FILE): SearchHit[] {
  const out: SearchHit[] = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length && out.length < left; i++) {
    const l = lines[i]!.replace(/\r$/, '').slice(0, 2000)
    const ranges: [number, number][] = []
    re.lastIndex = 0
    for (let m = re.exec(l); m && ranges.length < 20; m = re.exec(l)) { if (m[0] === '') { re.lastIndex++; continue }; if (m.index < LINE) ranges.push([m.index, Math.min(LINE, m.index + m[0].length)]) }
    if (ranges.length) out.push({ path: rel, line: i + 1, text: l.slice(0, LINE), ranges })
  }
  return out
}

/**
 * Content search over the worktree's tracked and new files (never ignored, never secrets: the same list the @file picker uses). Plain files only, no links, 1 MB and text only.
 * ponytail: reads files in-process (no ripgrep, no watched index, no .ignore file); a time budget of 4 s bounds it. Add an rg path and an index if big repos feel slow.
 */
export async function searchContents(cwd: string, q: string, o: SearchOpts): Promise<SearchResult> {
  const re = queryRegex(q, o)
  const { files } = await allFiles(cwd, true)
  const hits: SearchHit[] = []
  const end = Date.now() + BUDGET_MS
  let truncated = false, matched = 0
  const one = async (rel: string): Promise<SearchHit[]> => {
    try {
      const abs = path.join(cwd, rel), st = await fs.promises.lstat(abs)
      if (!st.isFile() || st.size > MAX_BYTES) return []
      const buf = await fs.promises.readFile(abs)
      if (buf.subarray(0, 8000).includes(0)) return []
      return searchText(rel, buf.toString('utf8'), new RegExp(re.source, re.flags))
    } catch { return [] }
  }
  for (let i = 0; i < files.length; i += 16) {
    if (Date.now() > end) { truncated = true; break }
    for (const h of await Promise.all(files.slice(i, i + 16).map(one))) {
      if (!h.length) continue
      matched++
      for (const x of h) { if (hits.length >= MAX_HITS) { truncated = true; break }; hits.push(x) }
    }
    if (hits.length >= MAX_HITS) { truncated = true; break }
  }
  return { hits, files: matched, truncated }
}
