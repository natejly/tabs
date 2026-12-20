import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'

/**
 * The voice thread: a short, owner-visible record of what a Bot said to a live Talk call out of band (voice_handback), plus whether a call is open.
 * The conversation itself stays in the Bot's own chat; this only holds the one-line updates, so a reload or a second window can show them.
 */
export interface VoiceLine { text: string; at: number }
const MAX_LINES = 24
const keyOf = (id: string) => `voice.thread.${id}`
/** ponytail: in-memory set of open calls. Lost on restart; the desktop marks the call again on its next start. */
const live = new Set<string>()

export const setVoiceLive = (agentId: string, on: boolean): void => { if (on) live.add(agentId); else live.delete(agentId) }
export const voiceCallLive = (agentId: string): boolean => live.has(agentId)

/** One line for saying: the first sentence, at most 30 words, markdown and code dropped. */
export function summaryOf(text: string): string {
  const t = text.replace(/```[\s\S]*?```/g, ' ').replace(/[`*_#>]/g, '').replace(/\s+/g, ' ').trim()
  if (!t) return ''
  const sentence = t.split(/(?<=[.!?])\s/)[0] ?? t
  const words = sentence.split(' ')
  return (words.length > 30 ? `${words.slice(0, 30).join(' ')}.` : sentence).slice(0, 240)
}

export function voiceThread(ctx: Ctx, agentId: string): VoiceLine[] {
  try {
    const raw = kvGet(ctx.db, keyOf(agentId))
    const v = raw ? JSON.parse(raw) as unknown : []
    return Array.isArray(v) ? v.filter((l): l is VoiceLine => !!l && typeof (l as VoiceLine).text === 'string' && typeof (l as VoiceLine).at === 'number') : []
  } catch { return [] }
}

/** Adds one short line to the thread; returns it (empty text adds nothing). */
export function pushVoiceLine(ctx: Ctx, agentId: string, text: string, now = Date.now()): string {
  const line = summaryOf(text)
  if (!line) return ''
  kvSet(ctx.db, keyOf(agentId), JSON.stringify([...voiceThread(ctx, agentId), { text: line, at: now }].slice(-MAX_LINES)))
  return line
}

export function clearVoiceThread(ctx: Ctx, agentId: string): void {
  kvSet(ctx.db, keyOf(agentId), '')
  live.delete(agentId)
}
