import { execFile, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { SlotError } from '../../slots.js'
import { diskFiles } from './disk.js'
import { cleanRel, foldKey, resolveIn, type OwnerRef } from './paths.js'

export interface Hit { n: number; id: string; path: string; line: number; text: string; shared: boolean; source?: string }
const MAX_HITS = 30, PER_FILE = 3, LINE_MAX = 240

let rg: string | null | undefined
/** ripgrep if this machine has one (the app bundles none: a JS scan covers its absence). BOATHOUSE_RG overrides. */
export function rgPath(): string | null {
  if (rg !== undefined) return rg
  const candidates = [process.env.BOATHOUSE_RG, 'rg', '/opt/homebrew/bin/rg', '/usr/local/bin/rg', '/usr/bin/rg'].filter((c): c is string => !!c)
  rg = candidates.find((c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0) ?? null
  return rg
}
/** Test hook: forget the cached lookup (or force "no ripgrep"). */
export const setRg = (v: string | null | undefined): void => { rg = v }

const clip = (s: string) => (s.length > LINE_MAX ? `${s.slice(0, LINE_MAX)}…` : s)
const lines = (text: string, q: string, max = PER_FILE): { line: number; text: string }[] => {
  const needle = q.toLowerCase(), out: { line: number; text: string }[] = []
  const ls = text.split('\n')
  for (let i = 0; i < ls.length && out.length < max; i++) if (ls[i]!.toLowerCase().includes(needle)) out.push({ line: i + 1, text: clip(ls[i]!.trim()) })
  return out
}

function runRg(bin: string, cwd: string, q: string, folder: string): Promise<Map<string, { line: number; text: string }[]> | undefined> {
  return new Promise((resolve) => {
    execFile(bin, ['--json', '-F', '-i', '--no-ignore', '--no-config', '--no-messages', '--max-count', String(PER_FILE), '--max-filesize', '1M', '--', q, folder || '.'], { cwd, maxBuffer: 16_000_000, timeout: 8000, killSignal: 'SIGKILL' }, (err, stdout) => {
      if (err && (err as { code?: unknown }).code !== 1 && !stdout) return resolve(undefined) // 1 = no match; anything else = rg is unusable here
      const hits = new Map<string, { line: number; text: string }[]>()
      for (const l of String(stdout).split('\n')) {
        if (!l.startsWith('{')) continue
        try {
          const j = JSON.parse(l) as { type: string; data: { path: { text: string }; line_number: number; lines: { text: string } } }
          if (j.type !== 'match') continue
          const p = j.data.path.text.replace(/^\.\//, '')
          hits.set(p, [...(hits.get(p) ?? []), { line: j.data.line_number, text: clip(j.data.lines.text.trim()) }])
        } catch { /* a partial line */ }
      }
      resolve(hits)
    })
  })
}

/**
 * Find `q` (a plain string, any case) in the owners' files: ripgrep over the folders (hidden ones such as .history and .trash are
 * skipped), a JS scan when ripgrep is missing, and the extracted text of uploads (PDF, DOCX, XLSX) in either case. Each hit is
 * mapped back to its file id, so a hit can never name something outside the index.
 */
export async function searchFiles(ctx: Ctx, owners: OwnerRef[], q: string, folder?: string): Promise<Hit[]> {
  const needle = q.trim()
  if (!needle) throw new Error('Give something to search for')
  const store = diskFiles(ctx)
  const prefix = folder ? cleanRel(folder) : ''
  const inFolder = (rel: string) => !prefix || foldKey(rel).startsWith(`${foldKey(prefix)}/`)
  const hits: Hit[] = []
  for (const ref of owners) {
    const rows = store.meta(ref.id).filter((f) => !!f.ownerKind === ref.shared)
    const dir = store.dirOf(ref)
    const add = (f: (typeof rows)[number], found: { line: number; text: string }[]) => { for (const m of found) hits.push({ n: 0, id: f.id, path: f.path ?? f.name, line: m.line, text: m.text, shared: ref.shared, ...(f.source ? { source: f.source } : {}) }) }
    let viaRg: Map<string, { line: number; text: string }[]> | undefined
    const bin = rgPath()
    if (prefix && fs.existsSync(path.join(dir, prefix))) resolveIn(dir, prefix) // a folder that is (or sits behind) a symlink is refused: ripgrep would follow it when named
    if (bin && fs.existsSync(dir)) viaRg = await runRg(bin, dir, needle, prefix)
    for (const f of rows) {
      const p = f.path ?? f.name
      if (!inFolder(p) && foldKey(p) !== foldKey(prefix)) continue
      if (f.blobId || f.kind === 'other') {
        if (f.blobId) { const text = store.get(f.id)?.text ?? ''; if (text) add(f, lines(text, needle)) }
        continue
      }
      if (viaRg) { const h = viaRg.get(p) ?? [...viaRg].find(([k]) => foldKey(k) === foldKey(p))?.[1]; if (h) add(f, h) } else { const text = store.get(f.id)?.text ?? ''; if (text) add(f, lines(text, needle)) }
    }
  }
  return hits.slice(0, MAX_HITS).map((h, i) => ({ ...h, n: i + 1 }))
}

/** One line per hit with its [n] citation; what file_search returns to the model. */
export const showHits = (hits: Hit[]): string =>
  hits.length ? hits.map((h) => `[${h.n}] ${h.shared ? '@crew/' : ''}${h.path}:${h.line}: ${h.text}  (id ${h.id})`).join('\n') : 'No matches.'

/** Search by meaning and words through the retrieval slot. undefined = no provider is ready. Hits are mapped to files that still exist. */
export async function searchHybrid(ctx: Ctx, owners: OwnerRef[], q: string, folder?: string): Promise<Hit[] | undefined> {
  let hits
  try { hits = await ctx.slots.get('retrieval').search(q, { owners: owners.map((o) => o.id), kinds: ['file'], ...(folder ? { folder: cleanRel(folder) } : {}), k: 12 }) } catch (e) { if (e instanceof SlotError) return undefined; throw e }
  const store = diskFiles(ctx), out: Hit[] = []
  for (const h of hits) {
    if (!store.get(h.ref)) continue // deleted since it was indexed
    out.push({ n: out.length + 1, id: h.ref, path: h.title, line: Number(h.meta.line ?? 1), text: clip(h.chunk.replace(/\s+/g, ' ').trim()), shared: owners.find((o) => o.id === h.owner)?.shared ?? false, ...(h.source ? { source: h.source } : {}) })
  }
  return out
}
