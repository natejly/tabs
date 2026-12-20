import { z } from 'zod'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { uid } from '../../util.js'

const KINDS = { camera: 'camera', microphone: 'microphone', geolocation: 'location' } as const
const originOk = (v: string): boolean => { try { const u = new URL(v); return (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === v && !u.username } catch { return false } }
/** What the desktop sends when a Bot's tab asks for a device: the Bot, the page's origin, and only the kinds a Bot may ask for. */
export const PermissionBody = z.object({ agentId: z.string().min(1).max(64), origin: z.string().max(300).refine(originOk, 'Not an origin'), kinds: z.array(z.enum(['camera', 'microphone', 'geolocation'])).min(1).max(3) })
const WAIT_MS = 120_000
const MAX_DENIALS = 3
/** Per server run: the Bots with a card open, and how often the owner said no to a Bot+origin. Memory only: a restart forgets them. */
const state = new CtxWeakMap<{ pending: Set<string>; denied: Map<string, number> }>()

/**
 * One approval card in the Bot's main chat: "<Bot> wants to use your camera on <origin>". Allow once or deny, nothing is remembered and no Always is offered
 * (strict: the surface's mode cannot waive it, but the Bot's Skip permissions does: owner decision 9e4264914, stated in the Skip dialog). Expiry, a closed page (the request is aborted), a blocked browser surface or any error is a deny.
 */
export async function askPermission(ctx: Ctx, bot: (id: string) => Agent, b: z.infer<typeof PermissionBody>, signal?: AbortSignal): Promise<boolean> {
  const a = bot(b.agentId)
  if (ctx.settings.modeFor(a, 'browser') === 'blocked') return false
  const st = state.get(ctx) ?? state.set(ctx, { pending: new Set(), denied: new Map() }).get(ctx)!
  const key = `${a.id}|${b.origin}`
  if (st.pending.has(a.id) || (st.denied.get(key) ?? 0) >= MAX_DENIALS) return false // one card at a time per Bot; a thrice-refused site stops asking
  const kinds = [...new Set(b.kinds)]
  const names = kinds.map((k) => KINDS[k])
  const what = `use your ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]}`
  const sid = a.currentSessionId
  const ac = signal ? AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]) : AbortSignal.timeout(WAIT_MS)
  st.pending.add(a.id)
  try {
    const g = await ctx.gate.ask({
      t: { agent: a, tAgentId: a.id, tSessionId: sid, mSessionId: sid }, surface: 'browser', toolName: 'browser_permission', toolUseId: uid(), toolEntryId: '',
      input: { origin: b.origin, kinds }, summary: `${what[0]!.toUpperCase()}${what.slice(1)} on ${b.origin}`, detail: `Site: ${b.origin}\nAllows this one request. Nothing is remembered.`,
      title: `${a.name} wants to ${what} on ${b.origin}`, strict: true, signal: ac,
    })
    if (!g.ok && !ac.aborted) st.denied.set(key, (st.denied.get(key) ?? 0) + 1)
    return g.ok
  } catch { return false } finally { st.pending.delete(a.id) }
}
