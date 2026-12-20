import type { Agent, ManifestItem } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { crewsOf } from '../crew/store.js'
import { inlinedFiles } from '../files/tools.js'
import { localEmbedCold, warmLocalEmbed } from '../local/index.js'

const MAX_CHARS = 6000, TOP = 5

const locator = (m: Record<string, unknown>): string | undefined => {
  if (typeof m.line === 'number') return String(m.line)
  if (typeof m.page === 'number') return `p. ${m.page}`
  if (typeof m.t0 === 'number') { const s = Math.max(0, Math.floor(m.t0 / 1000)); return `[${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}]` }
  return undefined
}

/**
 * Passages of the Bot's own files (and its crews' files and meetings) that match the owner's message, quoted with citations.
 * Untrusted documents (anything with a `source`) are never quoted here; search finds them, the Bot opens them on purpose.
 */
export async function notes(ctx: Ctx, agent: Agent, m: { text: string }): Promise<{ text: string; items?: ManifestItem[] } | undefined> {
  if (!ctx.settings.contextFor(agent).retrieveExcerpts || !ctx.plugins.idsFor(agent).includes('files') || m.text.trim().length < 12) return undefined
  // Never delay a turn on a cold local engine: warm it up for next time and skip the excerpts now.
  if (ctx.slots.chosen('retrieval') === 'local' && localEmbedCold(ctx)) { warmLocalEmbed(ctx); return undefined }
  let hits
  const owners = [agent.id, ...crewsOf(ctx, agent.id).map((c) => c.id)]
  try {
    const r = ctx.slots.get('retrieval', { agent })
    const ac = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timed = new Promise<never>((_, reject) => { timer = setTimeout(() => { ac.abort(); reject(new Error('excerpts timed out')) }, 1500) })
    try {
      hits = await Promise.race([
        r.search(m.text, { owners, kinds: ['file', 'meeting'], k: 8, signal: ac.signal }),
        timed,
      ])
    } finally { clearTimeout(timer) }
  } catch { return undefined } // no ready provider, the search failed, or it did not finish in time
  const out: string[] = [], items: ManifestItem[] = [], num = new Map<string, number>()
  let used = 0
  const inlined = new Set(inlinedFiles(ctx, agent, owners.slice(1)).map((f) => f.id)) // already in the prompt in full: a passage of one adds nothing
  for (const h of hits.filter((h) => !h.source && h.strong && !inlined.has(h.ref))) {
    if (out.length >= TOP) break
    const loc = locator(h.meta), where = loc ? `${h.title}:${loc}` : h.title
    const n = num.get(h.ref) ?? num.size + 1 // one number per source, in hit order
    const part = `[${n}] ${where} (${h.kind} ${h.ref})\n${h.chunk}`
    if (used + part.length > MAX_CHARS && out.length) break
    used += part.length
    out.push(part)
    if (!num.has(h.ref)) { num.set(h.ref, n); items.push({ how: 'injected', kind: h.kind, id: h.ref, label: `[${n}] ${where}`, plugin: 'retrieval' }) }
  }
  if (!out.length) return undefined
  return { text: `<excerpts>Passages from your files that may be relevant (cite as [n]; open the file for more):\n${out.join('\n\n')}</excerpts>`, items }
}
