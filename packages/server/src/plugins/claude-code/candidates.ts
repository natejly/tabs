import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { git } from './git.js'

export interface Candidate { path: string; label: string; lastUsedAt: number }

/** The cwd recorded in a transcript's first lines (only the first 64KB is read). */
export function cwdOf(file: string): string | undefined {
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(65536)
    const text = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0))
    for (const line of text.split('\n')) {
      try { const c = (JSON.parse(line) as { cwd?: unknown }).cwd; if (typeof c === 'string') return c } catch { /* partial or non-JSON line */ }
    }
  } finally { fs.closeSync(fd) }
}

/** Main checkouts of git repos recent Claude Code sessions ran in, newest first, minus `exclude` paths. */
export async function candidates(exclude: string[], limit = 8, configDirs: (string | undefined)[] = [undefined]): Promise<Candidate[]> { // configDirs: the default and each engine account's folder
  const roots = [...new Set(configDirs.map((d) => path.join(d ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects')))]
  const real = (p: string): string | undefined => { try { return fs.realpathSync(p) } catch { return undefined } }
  const found: { cwd: string; at: number }[] = []
  for (const root of roots) try {
    for (const d of fs.readdirSync(root)) {
      try {
        const dir = path.join(root, d)
        let best: { f: string; at: number } | undefined
        for (const f of fs.readdirSync(dir)) {
          if (!f.endsWith('.jsonl')) continue
          const at = fs.statSync(path.join(dir, f)).mtimeMs
          if (!best || at > best.at) best = { f, at }
        }
        const cwd = best && cwdOf(path.join(dir, best.f))
        if (cwd && path.isAbsolute(cwd)) found.push({ cwd, at: best!.at })
      } catch { /* unreadable project dir: skip */ }
    }
  } catch { /* no projects folder here */ }
  const skip = new Set(exclude.map(real).filter((x): x is string => !!x))
  const mains = await Promise.all(found.sort((a, b) => b.at - a.at).slice(0, 40).map(async ({ cwd, at }) => {
    if (!fs.existsSync(cwd)) return
    try {
      const common = path.resolve(cwd, (await git(cwd, ['rev-parse', '--git-common-dir'])).trim())
      const main = real(path.basename(common) === '.git' ? path.dirname(common) : (await git(cwd, ['rev-parse', '--show-toplevel'])).trim())
      return main && fs.existsSync(path.join(main, '.git')) ? { main, at } : undefined
    } catch { return }
  }))
  const seen = new Set(skip)
  const out: Candidate[] = []
  for (const m of mains) {
    if (!m || seen.has(m.main)) continue
    seen.add(m.main)
    out.push({ path: m.main, label: path.basename(m.main), lastUsedAt: m.at })
  }
  return out.slice(0, limit)
}
