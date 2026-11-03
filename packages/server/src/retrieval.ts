import { execFile as nodeExec } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { RetrievalHit } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { crewsOf } from './plugins/crew/store.js'
import { filesDir, type OwnerRef } from './plugins/files/paths.js'
import { diskFiles } from './plugins/files/disk.js'
import { files } from './plugins/files/tools.js'
import { SlotError } from './slots.js'
import { CtxWeakMap } from './rawctx.js'

export interface Retrieval { search(q: string, o: { agentId: string; limit?: number }): Promise<RetrievalHit[]> }
type Exec = (file: string, args: string[], opts: { cwd: string; maxBuffer: number; timeout: number }) => Promise<{ stdout: string }>

const STOP = new Set('the and for are but not you all any can had her was one our out has have this that with from they what when where which who whom why how did does about remind them then than there their will would could should been being into your just also very more some such only over its let get got say said'.split(' '))
/** Words of `q`, lowercased, minus stopwords, 3+ chars, de-duplicated, at most 6, longest first. */
export const keywords = (q: string): string[] =>
  [...new Set(q.toLowerCase().match(/[\p{L}\p{N}_'-]+/gu)?.map((w) => w.replace(/^['-]+|['-]+$/g, '')) ?? [])]
    .filter((w) => w.length >= 3 && !STOP.has(w)).sort((a, b) => b.length - a.length).slice(0, 6)

const overrides = new CtxWeakMap<Retrieval>()
/** Test seam / future slot override: pin (or with undefined, clear) the retrieval for one ctx. */
export const setRetrieval = (ctx: Ctx, r: Retrieval | undefined): void => void (r ? overrides.set(ctx, r) : overrides.delete(ctx))
// ponytail: the slot (hybrid-rag) when a provider is ready; else keyword-hit-count over ripgrep, scored by distinct keywords, not ranked.
export const getRetrieval = (ctx: Ctx): Retrieval => overrides.get(ctx) ?? slotRetrieval(ctx)

/** The retrieval slot over the Bot's files and its crews' shared files; ripgrep when no provider is ready. */
function slotRetrieval(ctx: Ctx): Retrieval {
  const rg = ripgrepRetrieval(ctx)
  return {
    async search(q, o) {
      let slot
      try { slot = ctx.slots.get('retrieval') } catch (e) { if (e instanceof SlotError) return rg.search(q, o); throw e }
      if (!ctx.agents.get(o.agentId)) return []
      const owners = [o.agentId, ...crewsOf(ctx, o.agentId).map((c) => c.id)]
      let hits
      try { hits = await slot.search(q, { owners, kinds: ['file'], k: o.limit ?? 5 }) } catch { return rg.search(q, o) } // engine error: keywords still answer
      const store = diskFiles(ctx)
      return hits.filter((h) => store.get(h.ref)).map((h) => ({
        source: 'file', title: h.title.slice(h.title.lastIndexOf('/') + 1), snippet: h.chunk.replace(/\s+/g, ' ').trim().slice(0, 300), score: h.score, strong: !!h.strong,
        agentId: h.owner, path: h.title, line: Number(h.meta.line ?? 1), fileId: h.ref,
      }))
    },
  }
}

const run = promisify(nodeExec) as unknown as Exec
const findRg = (): string | null => {
  for (const d of [...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean), '/opt/homebrew/bin', '/usr/local/bin']) {
    const p = path.join(d, 'rg')
    try { fs.accessSync(p, fs.constants.X_OK); return p } catch { /* next */ }
  }
  return null
}

interface Found { ref: OwnerRef; rel: string; lines: [number, string][] }

export function ripgrepRetrieval(ctx: Ctx, deps: { execFile?: Exec; rg?: string | null } = {}): Retrieval {
  return {
    async search(q, { agentId, limit = 5 }) {
      try {
        if (!ctx.agents.get(agentId)) return []
        const kws = keywords(q)
        if (!kws.length) return []
        // The Bot's own files, then the shared files of every crew it is in.
        const owners: OwnerRef[] = [{ id: agentId, shared: false }, ...crewsOf(ctx, agentId).map((c) => ({ id: c.id, shared: true }))]
        const rg = deps.rg === undefined ? findRg() : deps.rg
        const found: Found[] = []
        for (const ref of owners) found.push(...(rg ? await viaRg(ctx, deps.execFile ?? run, rg, ref, kws) : viaStore(ctx, ref, kws)))
        return found.map((f) => hitOf(ctx, f, kws)).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit)
      } catch { return [] }
    },
  }
}

const matched = (text: string, kws: string[]) => kws.filter((k) => text.toLowerCase().includes(k))

async function viaRg(ctx: Ctx, exec: Exec, rg: string, ref: OwnerRef, kws: string[]): Promise<Found[]> {
  const cwd = filesDir(ctx.cfg.dataRoot, ref)
  if (!fs.existsSync(cwd)) return []
  const args = ['--json', '-i', '-n', '-m', '5', '--max-filesize', '2M', ...kws.flatMap((k) => ['-e', k]), '--', '.']
  // rg exits 1 for "no match", which execFile reports as an error; its stdout is still the answer.
  const stdout = await exec(rg, args, { cwd, maxBuffer: 4 * 1024 * 1024, timeout: 10_000 }).then((r) => r.stdout, (e: { stdout?: string }) => e.stdout ?? '')
  const by = new Map<string, Found>()
  for (const l of stdout.split('\n')) {
    if (!l.includes('"match"')) continue
    try {
      const ev = JSON.parse(l) as { type: string; data: { path: { text?: string }; lines: { text?: string }; line_number: number } }
      if (ev.type !== 'match' || !ev.data.path.text || ev.data.lines.text === undefined) continue
      const rel = ev.data.path.text.replace(/^\.\//, '')
      const f = by.get(rel) ?? by.set(rel, { ref, rel, lines: [] }).get(rel)!
      f.lines.push([ev.data.line_number, ev.data.lines.text])
    } catch { /* not a match event */ }
  }
  return [...by.values()]
}

// Fallback when rg is missing: the same scan over the files store's text rows.
function viaStore(ctx: Ctx, ref: OwnerRef, kws: string[]): Found[] {
  const out: Found[] = []
  for (const f of files(ctx).list(ref.id)) {
    if (!f.text || f.text.length > 2_000_000) continue
    const lines: [number, string][] = []
    f.text.split('\n').forEach((t, i) => { if (lines.length < 5 && matched(t, kws).length) lines.push([i + 1, t]) })
    if (lines.length) out.push({ ref, rel: f.path ?? f.name, lines })
  }
  return out
}

function hitOf(ctx: Ctx, f: Found, kws: string[]): RetrievalHit {
  const title = f.rel.slice(f.rel.lastIndexOf('/') + 1)
  const all = new Set(f.lines.flatMap(([, t]) => matched(t, kws)))
  const best = f.lines.reduce((a, b) => (matched(b[1], kws).length > matched(a[1], kws).length ? b : a))
  const rec = files(ctx).byPath(f.ref, f.rel)
  return {
    source: 'file', title, snippet: best[1].trim().slice(0, 300), score: all.size + (matched(title, kws).length ? 0.5 : 0), strong: all.size >= 2,
    agentId: f.ref.id, path: f.rel, line: best[0], ...(rec ? { fileId: rec.id } : {}),
  }
}
