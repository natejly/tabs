// Pure helpers for the live meeting screen: the "Say this" field, card labels, the Bot's mood.
import type { MeetingNoteTag, MeetingNotesView, MeetingSuggestion, MeetingSuggestionKind } from '@boathouse/protocol'

/** The "Say this" field: what is in it, which card it came from (empty once edited by hand), and whether it was just copied. */
export interface SayState { say: string; picked: string; copied: boolean }
export const EMPTY_SAY: SayState = { say: '', picked: '', copied: false }
/** Clicking a card copies its text into the field, ready to edit. */
export const pickSuggestion = (s: MeetingSuggestion): SayState => ({ say: s.text, picked: s.id, copied: false })
/** Typing in the field: the text is now the owner's own. */
export const editSay = (text: string): SayState => ({ say: text, picked: '', copied: false })
/** Clicking the picked card again puts it back (clears the field). */
export const togglePick = (cur: SayState, s: MeetingSuggestion): SayState => (cur.picked === s.id ? EMPTY_SAY : pickSuggestion(s))

export const KIND_LABEL: Record<MeetingSuggestionKind, string> = { answer: 'Answer', ask: 'Ask', remind: 'Remind' }
/** CSS color per card kind (tokens only): the Bot's color, info, warn. */
export const KIND_COLOR: Record<MeetingSuggestionKind, string> = { answer: 'var(--bot-strong)', ask: 'var(--info)', remind: 'var(--warn)' }
export const TAG_COLOR: Record<MeetingNoteTag, string> = { Open: 'var(--warn)', Done: 'var(--ok)', Risk: 'var(--bad)', Action: 'var(--info)' }

export function whenLabel(now: number, at: number): string {
  const m = Math.floor((now - at) / 60_000)
  return m < 1 ? 'Just now' : `${m} min ago`
}

/** The Bot's mood on the live screen (the app's AvatarMood names): asleep while paused, working while the model is writing cards or the notes, otherwise listening (the thinking ripple). */
export function liveMood(o: { phase: string; paused: boolean; busy: boolean }): 'sleeping' | 'working' | 'listening' {
  if (o.phase === 'processing') return 'working'
  if (o.paused) return 'sleeping'
  return o.busy ? 'working' : 'listening'
}
export const liveStatus = (name: string, o: { phase: string; paused: boolean; busy: boolean }, elapsed: string): string =>
  o.phase === 'processing' ? `${name} is writing your notes` : o.paused ? `Paused · ${elapsed} in · ${name} is not listening` : `${name} is ${o.busy ? 'thinking' : 'listening'} · ${elapsed} in`


/** The message that hands an action item to the Bot (posted in its chat). */
export const actionPrompt = (title: string, a: MeetingNotesView['actions'][number]): string =>
  `From the meeting "${title}", please do this action item: ${a.owner ? `${a.owner}: ` : ''}${a.text}${a.due ? `, by ${a.due}` : ''}`
