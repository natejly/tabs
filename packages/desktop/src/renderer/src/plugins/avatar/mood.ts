import type { AgentStatus, Entry } from '@boathouse/protocol'
import type { AvatarMood } from '../../lib/avatarAnim'

export type { AvatarMood }
export const MOODS: AvatarMood[] = ['idle', 'listening', 'thinking', 'speaking', 'working', 'error', 'celebrating', 'surprised', 'sad', 'sleeping', 'approval']
export type Phase = 'listening' | 'speaking' | 'thinking'

// A window is inclusive (age <= W); `until` is the first ms the answer can differ.
export const SURPRISE_MS = 2500, ERROR_MS = 5 * 60_000, SAD_MS = 60_000, CELEBRATE_MS = 6000, SLEEP_MS = 10 * 60_000
// Lines that never say how the turn went. A halted run (loop_detected, denials_stop) adds an `error` entry, so it reads as error; a round limit or a reply-less finish adds only a notice, which must not read as a win.
const NOISE = new Set(['notice', 'event_line', 'thinking', 'digest', 'plan', 'routine_event', 'document', 'artifact'])

export type MoodInput = { status: AgentStatus; needsApproval: boolean; /** Only while a call with this Bot is active. */ voice: Phase | null; entries: Entry[]; /** When status last went busy -> idle, seen live. */ finishedAt?: number; now: number }

/** Which face the Bot wears right now. First match wins; a pending approval always wins. */
export function avatarMood({ status, needsApproval, voice, entries, finishedAt, now }: MoodInput): { mood: AvatarMood; until?: number } {
  if (needsApproval || status === 'waiting') return { mood: 'approval' }
  const last = entries.at(-1)
  const lb = last?.body
  if (last && lb?.kind === 'user_message' && lb.steering && now - last.createdAt <= SURPRISE_MS) return { mood: 'surprised', until: last.createdAt + SURPRISE_MS + 1 }
  if (voice === 'speaking') return { mood: 'speaking' }
  if (voice === 'listening') return { mood: 'listening' }
  if (lb?.kind === 'assistant_text' && lb.streaming) return { mood: 'speaking' }
  if (status === 'working') return { mood: 'working' }
  if (status === 'thinking' || voice === 'thinking') return { mood: 'thinking' }

  // Idle: one backward pass over this turn only (back to the last owner message).
  let sig: Entry | undefined, work = false
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!, k = e.body.kind
    if (k === 'tool_call' || (k === 'task_event' && e.body.event === 'finished')) work = true
    if (!sig && !NOISE.has(k)) sig = e
    if (k === 'user_message') break
  }
  const b = sig?.body
  if (sig && b) {
    if (b.kind === 'error' && now - sig.createdAt <= ERROR_MS) return { mood: 'error', until: sig.createdAt + ERROR_MS + 1 }
    const bad = (b.kind === 'approval' && (b.status === 'denied' || b.status === 'expired')) || (b.kind === 'task_event' && (b.event === 'failed' || b.event === 'cancelled')) || (b.kind === 'tool_call' && (b.status === 'cancelled' || b.status === 'denied'))
    if (bad && now - sig.createdAt <= SAD_MS) return { mood: 'sad', until: sig.createdAt + SAD_MS + 1 }
  }
  // Only a turn that did something earns a party, and only when it visibly ended well: the very newest entry (notices included) is a completed reply (stamped with `turn`; a reply the owner cut short has none) or a finished task. A missed party is fine; a false one is not.
  const done = (lb?.kind === 'assistant_text' && !lb.streaming && !!lb.turn) || (lb?.kind === 'task_event' && lb.event === 'finished')
  if (finishedAt !== undefined && work && done && now - finishedAt <= CELEBRATE_MS) return { mood: 'celebrating', until: finishedAt + CELEBRATE_MS + 1 }
  if (!last) return { mood: 'idle' }
  const wake = last.createdAt + SLEEP_MS
  return now > wake ? { mood: 'sleeping' } : { mood: 'idle', until: wake + 1 }
}

const LABEL: Record<AvatarMood, string> = { idle: 'ready', listening: 'listening', thinking: 'thinking', speaking: 'speaking', working: 'working', error: 'hit an error', celebrating: 'finished the task', surprised: 'surprised by your message', sad: 'a step was declined or failed', sleeping: 'asleep', approval: 'waiting for your approval' }
export const moodLabel = (name: string, m: AvatarMood): string => `${name}: ${LABEL[m]}`
/** Closest AgentStatus, for the photo ring and the face fallbacks. */
export const moodStatus = (m: AvatarMood): AgentStatus => (m === 'approval' ? 'waiting' : m === 'thinking' ? 'thinking' : m === 'working' ? 'working' : 'idle')
