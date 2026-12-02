import fs from 'node:fs/promises'
import path from 'node:path'
import type { CodeResult } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { capMessage } from './facts.js'
import { remoteExec, shq } from './machines.js'
import type { Rec } from './store.js'

/** What a plain (non-git) folder gets in place of git facts: a cheap before/after file listing, compared when a turn ends. */
export const CAP = 20_000
export const LIST_CAP = 50
/** Dependency, build and cache folders: huge, regenerated, and never the work the owner asked for. */
export const SKIP_DIRS = ['node_modules', '.venv', 'venv', '__pycache__', '.git', '.next', '.nuxt', 'dist', 'build', 'target', '.cache', '.gradle', 'Pods', '.tox', '.idea', '.terraform', 'DerivedData'] as const
export interface Snap { files: Map<string, string>; capped: boolean }
const sig = (size: number, mtimeSec: number): string => `${size}:${mtimeSec}`

/** The server's own folder, walked with lstat (symlinks are not followed). */
export async function snapLocal(root: string, cap = CAP): Promise<Snap> {
  const files = new Map<string, string>()
  const skip = new Set<string>(SKIP_DIRS)
  const stack = ['']
  while (stack.length) {
    const rel = stack.pop()!
    let ents: import('node:fs').Dirent[]
    try { ents = await fs.readdir(path.join(root, rel), { withFileTypes: true }) } catch { continue }
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) { if (!skip.has(e.name)) stack.push(r); continue }
      if (!e.isFile()) continue
      if (files.size >= cap) return { files, capped: true }
      try { const st = await fs.lstat(path.join(root, r)); files.set(r, sig(st.size, Math.floor(st.mtimeMs / 1000))) } catch { /* gone mid-walk */ }
    }
  }
  return { files, capped: false }
}

/** Another computer's folder through its daemon: one `find`, then `stat` in batches. macOS `find` has no -printf, so stat is asked in GNU form (-c) and, failing that, BSD form (-f): same `size mtime path` lines either way. */
export function remoteCmd(cap = CAP): string {
  const prune = SKIP_DIRS.map((d) => `-name ${shq(d)}`).join(' -o ')
  const stat = `stat -c "%s %Y %n" "$@" 2>/dev/null || stat -f "%z %m %N" "$@" 2>/dev/null`
  return `find . \\( ${prune} \\) -prune -o -type f -exec sh -c ${shq(stat)} _ {} + 2>/dev/null | head -n ${cap + 1}`
}
export function parseRemote(out: string, cap = CAP): Snap {
  const files = new Map<string, string>()
  for (const l of out.split('\n')) {
    const m = /^(\d+) (\d+) \.\/(.+)$/.exec(l)
    if (m) files.set(m[3]!, sig(Number(m[1]), Number(m[2])))
  }
  if (files.size > cap) { for (const k of [...files.keys()].slice(cap)) files.delete(k); return { files, capped: true } }
  return { files, capped: false }
}
export async function snapRemote(ctx: Ctx, machineId: string, cwd: string): Promise<Snap> {
  const r = await remoteExec(ctx, machineId, remoteCmd(), cwd)
  return parseRemote(r.stdout)
}

export type Diff = { added: string[]; changed: string[]; deleted: string[]; capped: boolean }
export function diffSnaps(a: Snap, b: Snap): Diff {
  const added: string[] = [], changed: string[] = [], deleted: string[] = []
  for (const [p, s] of b.files) { const o = a.files.get(p); if (o === undefined) added.push(p); else if (o !== s) changed.push(p) }
  for (const p of a.files.keys()) if (!b.files.has(p)) deleted.push(p)
  return { added: added.sort(), changed: changed.sort(), deleted: deleted.sort(), capped: a.capped || b.capped }
}

/** Baselines live in memory: a server restart mid-turn leaves that one turn unmeasured, never wrongly measured. ponytail: persist if restarts mid-turn matter. */
const before = new Map<string, Promise<Snap | undefined>>()
const take = (ctx: Ctx, s: Rec): Promise<Snap> => (s.remote ? snapRemote(ctx, s.machineId!, s.cwd) : snapLocal(s.cwd))
/** A turn begins in a plain folder: list the files now (the worker has not been sent the message yet). */
export function snapStart(ctx: Ctx, s: Rec): void { before.set(s.id, take(ctx, s).catch(() => undefined)) }
export const forget = (id: string): void => void before.delete(id)

/** Facts for a plain-folder session: the files this turn added, changed and deleted. Never throws; a listing that could not be read leaves the counts out. */
export async function measurePlain(ctx: Ctx, s: Rec, message?: string): Promise<CodeResult> {
  const r: CodeResult = { ...s.result, at: Date.now(), ...(message !== undefined ? { message: capMessage(message) } : {}), reviewOn: 'local' }
  for (const k of ['plain', 'filesChanged', 'insertions', 'deletions', 'files', 'commitsAhead', 'dirty'] as const) delete r[k]
  const a = await before.get(s.id)
  const b = a ? await take(ctx, s).catch(() => undefined) : undefined
  if (!a || !b) return r
  before.set(s.id, Promise.resolve(b)) // the next turn compares from here if it never gets its own start
  const d = diffSnaps(a, b)
  const n = d.added.length + d.changed.length + d.deleted.length
  r.plain = { added: d.added.length, changed: d.changed.length, deleted: d.deleted.length, ...(d.capped ? { capped: true } : {}) }
  r.filesChanged = n; r.commitsAhead = 0; r.dirty = n > 0 // phaseOf: nothing changed reads "no changes"
  r.files = [...d.added.map((p) => ({ path: p, status: 'A' })), ...d.changed.map((p) => ({ path: p, status: 'M' })), ...d.deleted.map((p) => ({ path: p, status: 'D' }))].slice(0, LIST_CAP).map((f) => ({ ...f, add: 0, del: 0 }))
  return r
}
