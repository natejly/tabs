import type { Ctx } from '../../ctx.js'
import { dataTitle } from '../versioned.js'
import { relayOf } from './relay.js'

/** One of the owner's open tabs as the app reports it: title and address, never page content. `handedTo`: 'you' or 'another Bot' while it is driven. */
export interface OwnerTab { id: string; title: string; url: string; handedTo?: 'you' | 'another Bot' }
const ID = /^o\d{1,9}$/

/** The owner's open website tabs, asked of the desktop (an empty list when it is not connected or does not answer in time). Bounded and sanitized: the page controls the title. */
export async function ownerTabs(ctx: Ctx, agentId: string, ms = 1500): Promise<OwnerTab[]> {
  const relay = relayOf(ctx)
  if (!relay.connected()) return []
  let timer: NodeJS.Timeout | undefined
  try {
    const r = await Promise.race([relay.call(agentId, 'Boathouse.ownerTabs'), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('slow')), ms) })]) as { tabs?: unknown }
    return (Array.isArray(r?.tabs) ? r.tabs : []).flatMap((t): OwnerTab[] => {
      const x = t as Record<string, unknown>
      if (typeof x?.id !== 'string' || !ID.test(x.id) || typeof x.url !== 'string') return []
      return [{ id: x.id, title: dataTitle(typeof x.title === 'string' ? x.title : '', 80), url: x.url.slice(0, 2000), ...(x.handedTo === 'you' || x.handedTo === 'another Bot' ? { handedTo: x.handedTo } : {}) }]
    })
  } catch { return [] } finally { clearTimeout(timer) }
}
