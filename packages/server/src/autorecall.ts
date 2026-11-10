import type { Agent, ManifestItem } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { localEmbedCold, warmLocalEmbed } from './plugins/local/index.js'
import { log } from './log.js'
import { errMsg } from './util.js'
import { injected } from './plugins/manifest.js'

const K = 5
const MAX = 2000
const KEYWORD_MS = 300

/** Memories that match this owner message. The block belongs in the user message, after the cached system prefix. */
export async function autorecall(ctx: Ctx, agent: Agent, text: string): Promise<{ text: string; items: ManifestItem[] } | undefined> {
  const q = text.trim()
  if (q.length < 12) return undefined
  let hits
  try {
    const r = ctx.slots.get('retrieval', { agent })
    const cold = ctx.slots.chosen('retrieval') === 'local' && localEmbedCold(ctx)
    if (cold) warmLocalEmbed(ctx)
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
  return { text: `<recalled>\n${lines.map((l) => `- ${l}`).join('\n')}\n</recalled>`, items }
}
