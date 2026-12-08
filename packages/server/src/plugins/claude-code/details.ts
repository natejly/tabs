import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { numstat } from './facts.js'

/** Pure and small helpers behind the details panel (routes.details.ts). */
export interface Totals { add: number; del: number; files: number }

/** Added lines of a new (untracked) text file: `diff --numstat` does not count them, but the panel's "Changes" must, or a fresh file shows +0. Binary files count nothing. */
export function linesOf(buf: Buffer): number {
  if (buf.includes(0)) return 0
  let n = 0
  for (const b of buf) if (b === 10) n++
  return buf.length && buf[buf.length - 1] !== 10 ? n + 1 : n
}

/** `git diff --numstat -z -M <merge-base> --` (merge-base to the working tree, committed or not) plus the added lines of untracked files. */
export function changeTotals(numstatZ: string, untracked: number[] = []): Totals {
  const rows = numstat(numstatZ)
  return { add: rows.reduce((x, f) => x + f.add, 0) + untracked.reduce((x, n) => x + n, 0), del: rows.reduce((x, f) => x + f.del, 0), files: rows.length + untracked.filter((n) => n > 0).length }
}

/** Line counts of up to `max` untracked files under `cwd` (symlinks and anything over 1 MB are skipped). */
export function untrackedLines(cwd: string, names: string[], max = 100): number[] {
  const out: number[] = []
  for (const n of names.slice(0, max)) {
    try {
      const p = path.join(cwd, n)
      const st = fs.lstatSync(p)
      if (st.isFile() && st.size <= 1024 * 1024) out.push(linesOf(fs.readFileSync(p)))
    } catch { /* gone since the listing */ }
  }
  return out
}

let machine: string | undefined
/** The computer's name as the Mac shows it ("Nate's MacBook Pro"), else the host name. */
export async function machineName(): Promise<string> {
  if (machine) return machine
  let name = ''
  if (process.platform === 'darwin') name = String((await promisify(execFile)('scutil', ['--get', 'ComputerName'], { timeout: 2000 }).catch(() => ({ stdout: '' }))).stdout).trim()
  return (machine = name || os.hostname())
}

/** App bundle each "Open in" target launches (`open -a`), in menu order. Finder and Terminal are always there. */
export const EDITORS: { id: string; label: string; app: string }[] = [
  { id: 'cursor', label: 'Cursor', app: 'Cursor' },
  { id: 'vscode', label: 'VS Code', app: 'Visual Studio Code' },
  { id: 'zed', label: 'Zed', app: 'Zed' },
  { id: 'xcode', label: 'Xcode', app: 'Xcode' },
  { id: 'finder', label: 'Finder', app: 'Finder' },
  { id: 'terminal', label: 'Terminal', app: 'Terminal' },
]
/** Which of them are installed (macOS: an .app in /Applications or ~/Applications). */
export function installedEditors(exists: (p: string) => boolean = fs.existsSync): { id: string; label: string }[] {
  const has = (app: string) => ['Finder', 'Terminal'].includes(app) || ['/Applications', path.join(os.homedir(), 'Applications'), '/System/Applications', '/System/Applications/Utilities'].some((d) => exists(path.join(d, `${app}.app`)))
  return EDITORS.filter((e) => has(e.app)).map(({ id, label }) => ({ id, label }))
}
