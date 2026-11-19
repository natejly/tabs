import type { EntryBody } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'

export type EventOpen = NonNullable<Extract<EntryBody, { kind: 'event_line' }>['open']>

/** One quoted name for a chat line, curly quotes, no line breaks. */
export const quoted = (s: string): string => `“${s.replace(/[“”"\n]/g, '').trim().slice(0, 80)}”`

/** Persist one system line on the chat. Not an assistant message. */
export function eventLine(ctx: Ctx, agentId: string, sessionId: string, text: string, open?: EventOpen, items?: string[]): void {
  if (!agentId || !sessionId || !text.trim()) return
  ctx.tx.add(agentId, sessionId, { kind: 'event_line', text, ...(open ? { open } : {}), ...(items?.length ? { items } : {}) })
}
