import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cwdOf } from './candidates.js'
import { git } from './git.js'
import { CLAUDE_FILE, codexFiles, regFiles, roots, subdirs } from './nativesessions.js'

/** One git repository the owner already works in through Claude Code or Codex, offered by the Welcome step "Import projects". */
export interface ImportRow { path: string; label: string; /** owner/name of its origin remote: copies of one repository are listed together. */ repository?: string; conversations: number; lastUsedAt: number; /** Active in the last 30 days with at least three conversations: ticked by default. */ preselected: boolean }
const DAY = 86_400_000
const MAX_ROWS = 50
const MAX_FOLDERS = 120

/** First `cwd` of a Codex rollout (session_meta carries it under payload). */
function codexCwd(file: string): string | undefined {
  let fd: number | undefined
  try {
    fd = fs.openSync(file, 'r')
    const buf = Buffer.alloc(65536)
    const text = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0))
    for (const line of text.split('\n')) {
      try { const o = JSON.parse(line) as { cwd?: unknown; payload?: { cwd?: unknown } }; const c = o.payload?.cwd ?? o.cwd; if (typeof c === 'string') return c } catch { /* partial line */ }
    }
  } catch { /* unreadable */ } finally { if (fd !== undefined) fs.closeSync(fd) }
}

/** Folders that are never offered: the home folder itself, Downloads, temp, Codex's own scratch space. */
export function isScratch(p: string, home = os.homedir(), tmp = os.tmpdir()): boolean {
  const under = (base: string) => p === base || p.startsWith(base + path.sep)
  return p === home || [path.join(home, 'Downloads'), path.join(home, '.codex'), path.join(home, 'Documents', 'Codex'), tmp, '/tmp', '/private/tmp'].some(under)
}

const real = (p: string): string | undefined => { try { return fs.realpathSync(p) } catch { return undefined } }

/** Only the last two parts of the remote: its address may carry a token. */
export const repositoryOf = (url: string): string | undefined => /[/:]([^/:@\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1]

/**
 * Git repos with Claude Code or Codex conversations on this computer, newest first, minus `exclude` (projects already added). Reads only the working folder
 * and the file times of each conversation, never its messages. The roots come from CLAUDE_CONFIG_DIR / CODEX_HOME / HOME like the session lists.
 */
export async function scanImport(exclude: string[], now = Date.now(), skip: (p: string) => boolean = (p) => isScratch(p)): Promise<ImportRow[]> {
  const hits: { cwd: string; at: number }[] = []
  const claude = roots().claude
  if (claude) for (const d of subdirs(claude)) {
    const files: { file: string; at: number }[] = []
    for (const f of regFiles(path.join(claude, d.name))) {
      if (!CLAUDE_FILE.test(f.name)) continue
      const file = path.join(claude, d.name, f.name)
      try { const st = fs.lstatSync(file); if (st.size) files.push({ file, at: st.mtimeMs }) } catch { /* gone */ }
    }
    // One broken transcript must not hide its whole folder.
    let cwd: string | undefined
    for (const f of files.slice(0, 5)) { try { cwd = cwdOf(f.file) } catch { /* unreadable */ } if (cwd) break }
    if (cwd && path.isAbsolute(cwd)) for (const f of files) hits.push({ cwd, at: f.at })
  }
  for (const f of codexFiles()) {
    const cwd = codexCwd(f.file)
    if (cwd && path.isAbsolute(cwd)) try { hits.push({ cwd, at: fs.lstatSync(f.file).mtimeMs }) } catch { /* gone */ }
  }
  const byCwd = new Map<string, { n: number; at: number }>()
  for (const h of hits) { const c = byCwd.get(h.cwd) ?? { n: 0, at: 0 }; c.n++; c.at = Math.max(c.at, h.at); byCwd.set(h.cwd, c) }
  const skipSet = new Set(exclude.map(real).filter((x): x is string => !!x))
  const mains = new Map<string, { n: number; at: number }>()
  const cwds = [...byCwd].sort((a, b) => b[1].at - a[1].at).slice(0, MAX_FOLDERS)
  await Promise.all(cwds.map(async ([cwd, v]) => {
    if (!fs.existsSync(cwd)) return
    try {
      const common = path.resolve(cwd, (await git(cwd, ['rev-parse', '--git-common-dir'])).trim())
      const main = real(path.basename(common) === '.git' ? path.dirname(common) : (await git(cwd, ['rev-parse', '--show-toplevel'])).trim())
      if (!main || !fs.existsSync(path.join(main, '.git')) || skip(main) || skipSet.has(main)) return
      const c = mains.get(main) ?? { n: 0, at: 0 }; c.n += v.n; c.at = Math.max(c.at, v.at); mains.set(main, c)
    } catch { /* not a git folder any more */ }
  }))
  const rows = [...mains].map(([p, v]): ImportRow => ({ path: p, label: path.basename(p), conversations: v.n, lastUsedAt: v.at, preselected: now - v.at <= 30 * DAY && v.n >= 3 }))
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt).slice(0, MAX_ROWS)
  await Promise.all(rows.map(async (r) => { const name = repositoryOf(await git(r.path, ['remote', 'get-url', 'origin']).catch(() => '')); if (name) r.repository = name }))
  return rows
}
