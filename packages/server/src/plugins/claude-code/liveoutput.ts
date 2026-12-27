// A running command's latest output, for the open tab only: pushed on the session's live stream, never stored (the finished result is what the log keeps).
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { codeBus } from './store.js'

const KEEP = 16_000 // raw, so a secret is redacted whole before the shown part is cut from it
export const LIVE_SHOWN = 4000
const EVERY_MS = 150

interface Tail { sid: string; raw: string; at: number; timer?: ReturnType<typeof setTimeout> }
const tails = new Map<string, Tail>()

const drop = (key: string): void => { clearTimeout(tails.get(key)?.timer); tails.delete(key) }
codeBus.on('event', (sid: string, e: { kind: string; toolUseId?: string }) => {
  if (e.kind === 'tool_result') drop(`${sid}\n${e.toolUseId}`)
  else if (e.kind === 'result') for (const [k, t] of tails) if (t.sid === sid) drop(k)
})

export function liveOutput(ctx: Ctx, sessionId: string, callId: string, delta: string): void {
  const key = `${sessionId}\n${callId}`
  const t = tails.get(key) ?? tails.set(key, { sid: sessionId, raw: '', at: 0 }).get(key)!
  t.raw = (t.raw + delta.slice(-KEEP)).slice(-KEEP)
  if (t.timer) return
  const send = (): void => {
    delete t.timer
    t.at = Date.now()
    codeBus.emit('output', sessionId, { id: callId, text: redactSecrets(ctx.vault?.scrubAll?.(t.raw) ?? t.raw).slice(-LIVE_SHOWN) })
  }
  const wait = EVERY_MS - (Date.now() - t.at)
  if (wait <= 0) send()
  else (t.timer = setTimeout(send, wait)).unref?.() // the last lines before a quiet spell still arrive
}
