import { CLI_VIA, type Entry } from '@tabs/protocol'
import { isTailnetName } from '@tabs/protocol/access'
import { z } from 'zod'

/** What stands in an address where a device id does (/api/devices/me): as an id it could not be reached there. A test holds it against the routes. */
const WORDS = new Set(['me', 'pair', 'phone'])
const reachable = (id: string): boolean => !WORDS.has(id) && !/^\.*$|^~/.test(id) // dots alone are taken out of an address before it is sent
/** Another's: the `tabs` command signs in under its own word, and a Tailscale name stands for the computer that has it. */
const taken = (id: string): boolean => id === CLI_VIA || isTailnetName(id)
/** An id a caller gives for a computer. It becomes a device id, so it has to be one that Revoke can name, and that is nobody else's. */
export const machineIdIn = z.string().refine((id) => /^[A-Za-z0-9._:-]{1,200}$/.test(id) && reachable(id) && !taken(id), 'That is not a usable computer id')
/** A device id as lists show it and addresses carry it: itself, unless it was stored before ids were checked and no address can carry it. */
export const idOut = (id: string): string => (reachable(id) ? id : `~${Buffer.from(id).toString('base64url')}`)
export const idIn = (s: string): string => (s.startsWith('~') ? Buffer.from(s.slice(1), 'base64url').toString() : s)

export type PingReason = 'approval' | 'text' | 'error' | 'report' | 'task'

const ID = /^[A-Za-z0-9_-]{1,64}$/

/**
 * Which entries buzz the phone. Approvals, failures, finished background jobs, a routine report, and a finished task. The phone never gets the text itself.
 * Delivered files stay quiet.
 * Shell finishes stay quiet: every command would buzz.
 */
export function pingReason(e: Entry): PingReason | null {
  const b = e.body
  if (b.kind === 'approval' && b.status === 'pending') return 'approval'
  if (b.kind === 'routine_report' && !b.held) return 'report'
  if (b.kind === 'task_event' && b.event === 'failed') return 'error'
  if (b.kind === 'task_event' && b.event === 'finished' && b.taskKind !== 'shell') return 'task'
  if (b.kind === 'assistant_text' && b.proactive?.source === 'task' && !b.held && !b.streaming) return 'text'
  if (b.kind === 'error' && /fail|limit/i.test(b.message)) return 'error'
  return null
}

/** ntfy Click target. An https serve origin uses /open (the app link is the fallback). Ids only. */
export function phoneClick(origin: string | undefined, agentId: string, entryId: string): string {
  const app = `boathouse://chat/${agentId}?entry=${entryId}`
  if (!origin || !ID.test(agentId) || !ID.test(entryId)) return app
  let u: URL
  try { u = new URL(origin) } catch { return app }
  if (u.protocol !== 'https:') return app
  return `${u.origin}/open?agent=${agentId}&entry=${entryId}`
}
