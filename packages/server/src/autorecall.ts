import type { Agent, ManifestItem } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { log } from './log.js'
import { errMsg } from './util.js'
import { engineCold } from './slots.js'
import { injected } from './plugins/manifest.js'

const K = 5
const MAX = 2000
const KEYWORD_MS = 300

export interface Recalled { text: string; items: ManifestItem[]; lines: string[] }

/** Memories that match this owner message. The block belongs in the user message, after the cached system prefix. */
export async function autorecall(ctx: Ctx, agent: Agent, text: string): Promise<Recalled | undefined> {
  const q = text.trim()
  if (q.length < 12) return undefined
  let hits
  try {
    const r = ctx.slots.get('retrieval', { agent })
    const cold = engineCold(ctx)
    const go = async (only: 'keyword' | undefined, ms: number) => {
      const ac = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      const timed = new Promise<never>((_, reject) => { timer = setTimeout(() => { ac.abort(); reject(new Error('recall timed out')) }, ms) })
      try {
        return await Promise.race([r.search(q, { owners: [agent.id, 'owner'], kinds: ['memory'], k: K, signal: ac.signal, ...(only ? { only } : {}) }), timed])
      } finally { clearTimeout(timer) }
    }
    try { hits = await go(cold ? 'keyword' : undefined, 1500) } catch (e) {
      if (cold) throw e
      // Slow embedding must not cost the whole recall: keyword search is local SQLite.
      log.warn('autorecall', `[autorecall] semantic recall timed out, retrying on keyword: ${errMsg(e)}`)
      hits = await go('keyword', KEYWORD_MS)
    }
  } catch { return undefined }
  const lines: string[] = []
  const items: ManifestItem[] = []
  let used = 0
  for (const h of hits) {
    if ((h.source && h.source !== 'owner') || !h.strong) continue // 'owner' = the owner's own note; anything else is untrusted content
    const line = h.chunk.replace(/\s+/g, ' ').replaceAll('</recalled>', '').trim()
    if (!line) continue
    if (used + line.length > MAX && lines.length) break
    used += line.length
    lines.push(line)
    items.push(injected('retrieval', 'memory', h.ref, line))
    if (lines.length >= K) break
  }
  if (!lines.length) return undefined
  return { text: render(lines), items, lines }
}
const render = (lines: string[]): string => `<recalled>\n${lines.map((l) => `- ${l}`).join('\n')}\n</recalled>`

/** Lines the system prompt already carries (the pinned wake) are not repeated in the stored message. */
export function dropKnown(r: Recalled | undefined, system: string): Recalled | undefined {
  if (!r) return r
  const keep = r.lines.map((l) => !system.includes(l))
  if (keep.every(Boolean)) return r
  const lines = r.lines.filter((_, i) => keep[i]), items = r.items.filter((_, i) => keep[i])
  return lines.length ? { text: render(lines), items, lines } : undefined
}
