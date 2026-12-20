import { z } from 'zod'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { uid } from '../../util.js'

/** What the desktop sends when a Bot's page offers a file: the Bot, the file's name, the site and the size (0 when unknown). */
export const DownloadBody = z.object({ agentId: z.string().min(1).max(64), name: z.string().min(1).max(200), host: z.string().max(260), size: z.number().int().min(0).max(2 ** 40) })
const WAIT_MS = 120_000
const MAX_PENDING = 2
/** Per server run, per Bot: the cards open now. A page cannot stack more than MAX_PENDING. */
const open = new CtxWeakMap<Map<string, number>>()
const size = (n: number): string => (n <= 0 ? 'size unknown' : n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`)

/**
 * One approval card in the Bot's main chat per download: "<Bot> wants to save <file> from <site>" with the size. Save or deny, nothing is remembered. The file goes to the Bot's own
 * downloads folder (desktop main) and is never opened. Expiry, a blocked browser surface, a third card or any error is a deny.
 */
export async function askDownload(ctx: Ctx, bot: (id: string) => Agent, b: z.infer<typeof DownloadBody>, signal?: AbortSignal): Promise<boolean> {
  const a = bot(b.agentId)
  if (ctx.settings.modeFor(a, 'browser') === 'blocked') return false
  const m = open.get(ctx) ?? open.set(ctx, new Map()).get(ctx)!
  if ((m.get(a.id) ?? 0) >= MAX_PENDING) return false
  const sid = a.currentSessionId
  const ac = signal ? AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]) : AbortSignal.timeout(WAIT_MS)
  const name = b.name.replace(/[\u0000-\u001f]/g, ' ')
  const from = b.host || 'a page'
  m.set(a.id, (m.get(a.id) ?? 0) + 1)
  try {
    const g = await ctx.gate.ask({
      t: { agent: a, tAgentId: a.id, tSessionId: sid, mSessionId: sid }, surface: 'browser', toolName: 'browser_download', toolUseId: uid(), toolEntryId: '',
      input: { name, host: b.host, size: b.size }, summary: `Save "${name}" from ${from} (${size(b.size)})`, detail: `File: ${name}\nSite: ${from}\nSize: ${size(b.size)}\nSaved in this Bot's downloads folder, not in your Downloads, and never opened.`,
      title: `${a.name} wants to save "${name}" from ${from}`, strict: true, signal: ac,
    })
    return g.ok
  } catch { return false } finally { const n = (m.get(a.id) ?? 1) - 1; if (n > 0) m.set(a.id, n); else m.delete(a.id) }
}
