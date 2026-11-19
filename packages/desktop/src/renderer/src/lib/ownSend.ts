import type { OwnSend } from './speech'

const TTL_MS = 10 * 60_000
let clock: () => number = Date.now
let last: OwnSend | null = null

export const setOwnSendClock = (c: () => number) => { clock = c }
export const recordOwnSend = (agentId: string) => { last = { agentId, at: clock() } }
/** Peek without consuming (feed to shouldSpeak). Null when absent, other Bot, or stale. */
export function peekOwnSend(agentId: string): OwnSend | null {
  return last && last.agentId === agentId && clock() - last.at <= TTL_MS ? last : null
}
/** Consume the record for this Bot. */
export function takeOwnSend(agentId: string): OwnSend | null {
  const r = peekOwnSend(agentId)
  if (r) last = null
  return r
}
export const clearOwnSend = () => { last = null }
