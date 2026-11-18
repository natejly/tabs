import { z } from 'zod'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { uid } from '../../util.js'

const KINDS = { camera: 'camera', microphone: 'microphone', geolocation: 'location' } as const
const originOk = (v: string): boolean => { try { const u = new URL(v); return (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === v && !u.username } catch { return false } }
/** What the desktop sends when a Bot's tab asks for a device: the Bot, the page's origin, and only the kinds a Bot may ask for. */
export const PermissionBody = z.object({ agentId: z.string().min(1).max(64), origin: z.string().max(300).refine(originOk, 'Not an origin'), kinds: z.array(z.enum(['camera', 'microphone', 'geolocation'])).min(1).max(3) })
const WAIT_MS = 120_000

/**
 * One approval card in the Bot's main chat: "<Bot> wants to use your camera on <origin>". Allow once or deny, nothing is remembered and no Always is offered
 * (strict: Skip permissions and the surface's mode cannot waive it). Expiry, a closed page (the request is aborted), a blocked browser surface or any error is a deny.
 */
export async function askPermission(ctx: Ctx, bot: (id: string) => Agent, b: z.infer<typeof PermissionBody>, signal?: AbortSignal): Promise<boolean> {
  const a = bot(b.agentId)
  if (ctx.settings.modeFor(a, 'browser') === 'blocked') return false
  const kinds = [...new Set(b.kinds)]
  const names = kinds.map((k) => KINDS[k])
  const what = `use your ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]}`
  const sid = a.currentSessionId
  const ac = signal ? AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]) : AbortSignal.timeout(WAIT_MS)
  try {
    const g = await ctx.gate.ask({
      t: { agent: a, tAgentId: a.id, tSessionId: sid, mSessionId: sid }, surface: 'browser', toolName: 'browser_permission', toolUseId: uid(), toolEntryId: '',
      input: { origin: b.origin, kinds }, summary: `${what[0]!.toUpperCase()}${what.slice(1)} on ${b.origin}`, detail: `Site: ${b.origin}\nAllows this one request. Nothing is remembered.`,
      title: `${a.name} wants to ${what} on ${b.origin}`, strict: true, skip: false, signal: ac,
    })
    return g.ok
  } catch { return false }
}
