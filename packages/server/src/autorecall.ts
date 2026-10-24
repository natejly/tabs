import type { Agent, ManifestItem } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { localEmbedCold, warmLocalEmbed } from './plugins/local/index.js'
import { injected } from './plugins/manifest.js'

const K = 5
const MAX = 2000

/** Memories that match this owner message. The block belongs in the user message, after the cached system prefix. */
export async function autorecall(ctx: Ctx, agent: Agent, text: string): Promise<{ text: string; items: ManifestItem[] } | undefined> {
  const q = text.trim()
  if (q.length < 12) return undefined
  let hits
  try {
    const r = ctx.slots.get('retrieval', { agent })
    const ac = new AbortController()
    const cold = ctx.slots.chosen('retrieval') === 'local' && localEmbedCold(ctx)
    if (cold) warmLocalEmbed(ctx)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timed = new Promise<never>((_, reject) => { timer = setTimeout(() => { ac.abort(); reject(new Error('recall timed out')) }, 1500) })
    try {
      hits = await Promise.race([
        r.search(q, { owners: [agent.id, 'owner'], kinds: ['memory'], k: K, signal: ac.signal, ...(cold ? { only: 'keyword' as const } : {}) }),
        timed,
      ])
    } finally { clearTimeout(timer) }
  } catch { return undefined }
  const lines: string[] = []
  const items: ManifestItem[] = []
  let used = 0
  for (const h of hits) {
    if (h.source || !h.strong) continue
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
