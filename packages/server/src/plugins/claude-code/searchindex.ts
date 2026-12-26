import fs from 'node:fs'
import path from 'node:path'
import { git } from './git.js'
import { ignoredBy, parseIgnore, type IgnoreRule } from './ignorerules.js'

/** The most entries a search looks at, how long an unused index lives, how long a scan may run, and how long an index without a watcher stays fresh. */
export const MAX_INDEX = 25_000, IDLE_MS = 15 * 60_000, SCAN_MS = 15_000, WARM_MS = 5000
const KEEP = 6 // worktrees indexed at once; the least recently used one is dropped

interface Entry { files: string[]; set: Set<string>; /** Files a `.ignore` `!` line brought back from .gitignore: git's own file lists do not have them. */ back: string[]; at: number; dirty: boolean; watcher?: fs.FSWatcher; idle?: NodeJS.Timeout }
const index = new Map<string, Entry>()
const pending = new Map<string, Promise<Entry>>()

const drop = (cwd: string): void => { const e = index.get(cwd); if (!e) return; clearTimeout(e.idle); e.watcher?.close(); index.delete(cwd) }

/** The worktree's files (tracked and new, not ignored by .gitignore or .ignore, not secret), without nested repos. */
async function scan(cwd: string, secret: (rel: string) => boolean): Promise<{ files: string[]; back: string[] }> {
  const list = async (args: string[]): Promise<string[]> => (await git(cwd, args, { timeout: SCAN_MS, maxBuffer: 64 * 1024 * 1024 })).split('\0').filter(Boolean)
  let files = (await list(['ls-files', '--cached', '--others', '--exclude-standard', '-z'])).filter((f) => !f.endsWith('/') && !secret(f))
  const rules: IgnoreRule[] = []
  for (const f of files.filter((x) => path.basename(x) === '.ignore').sort((a, b) => a.split('/').length - b.split('/').length)) {
    try {
      const abs = path.join(cwd, f), st = await fs.promises.lstat(abs)
      if (st.isFile() && st.size < 256 * 1024) rules.push(...parseIgnore(await fs.promises.readFile(abs, 'utf8'), path.dirname(f) === '.' ? '' : `${path.dirname(f)}/`))
    } catch { /* an unreadable .ignore is no rule */ }
  }
  if (!rules.length) return { files, back: [] }
  files = files.filter((f) => ignoredBy(rules, f) !== true)
  if (rules.some((r) => r.neg)) { // a `!` line brings back a file .gitignore hid
    try {
      const back = (await list(['ls-files', '-o', '-i', '--exclude-standard', '-z'])).filter((f) => !f.endsWith('/') && ignoredBy(rules, f) === false && !secret(f))
      files = files.concat(back)
      return { files, back }
    } catch { /* the ignored list is too long or git is slow: keep the plain list */ }
  }
  return { files, back: [] }
}

function watch(cwd: string, e: Entry): void {
  if (process.platform === 'linux') return // Node watches every single file here, node_modules too: seconds of blocking and most of the account's inotify watches for one search. WARM_MS covers it.
  try {
    e.watcher = fs.watch(cwd, { recursive: true }, (_k, f) => { if (!f || !/^(?:\.git[\\/](?!index$)|node_modules[\\/])/.test(String(f))) e.dirty = true })
    e.watcher.on('error', () => { e.watcher?.close(); e.watcher = undefined })
    e.watcher.unref()
  } catch { /* no watcher here: the index goes stale after WARM_MS instead */ }
}

/** The worktree's file list from the per-worktree index: kept while it is used, refreshed when a watched change dirties it, dropped after 15 idle minutes. `fresh` always re-reads. */
export async function indexedFiles(cwd: string, fresh: boolean, secret: (rel: string) => boolean): Promise<{ files: string[]; set: Set<string>; back: string[] }> {
  let e = index.get(cwd)
  if (!e || fresh || e.dirty || (!e.watcher && Date.now() - e.at > WARM_MS)) {
    let p = fresh ? undefined : pending.get(cwd)
    if (!p) {
      p = scan(cwd, secret).then(({ files, back }) => {
        drop(cwd)
        const n: Entry = { files, back, set: new Set(files), at: Date.now(), dirty: false }
        watch(cwd, n)
        index.set(cwd, n)
        for (const k of [...index.keys()]) { if (index.size <= KEEP) break; if (k !== cwd) drop(k) } // Map order: least recently used first
        return n
      }).finally(() => { pending.delete(cwd) })
      pending.set(cwd, p)
    }
    e = await p
  }
  clearTimeout(e.idle)
  e.idle = setTimeout(() => drop(cwd), IDLE_MS)
  e.idle.unref()
  index.delete(cwd); index.set(cwd, e)
  return e
}
