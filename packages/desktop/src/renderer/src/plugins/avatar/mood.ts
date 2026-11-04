import type { AgentStatus, Entry } from '@boathouse/protocol'
import type { AvatarMood } from '../../lib/avatarAnim'

export type { AvatarMood }
export const MOODS: AvatarMood[] = ['idle', 'listening', 'thinking', 'speaking', 'working', 'error', 'celebrating', 'surprised', 'sad', 'sleeping', 'approval']
export type Phase = 'listening' | 'speaking' | 'thinking'

// A window is inclusive (age <= W); `until` is the first ms the answer can differ.
export const SURPRISE_MS = 2500, ERROR_MS = 5 * 60_000, SAD_MS = 60_000, CELEBRATE_MS = 6000, SLEEP_MS = 10 * 60_000
// Lines that never say how the turn went. A halted run (loop_detected, denials_stop) adds an `error` entry, so it reads as error; a round limit or a reply-less finish adds only a notice, which must not read as a win.
const NOISE = new Set(['notice', 'event_line', 'thinking', 'digest', 'plan', 'routine_event', 'document', 'artifact'])

export type MoodInput = { status: AgentStatus; needsApproval: boolean; /** Only while a call with this Bot is active. */ voice: Phase | null; entries: Entry[]; /** When status last went busy -> idle, seen live. */ finishedAt?: number; /** When the steering flag was first seen live (the server sets it after triage, so createdAt is too old). */ steeredAt?: number; now: number }

/** Which face the Bot wears right now. First match wins; a pending approval always wins. */
export function avatarMood({ status, needsApproval, voice, entries, finishedAt, steeredAt, now }: MoodInput): { mood: AvatarMood; until?: number } {
  if (needsApproval || status === 'waiting') return { mood: 'approval' }
  const last = entries.at(-1)
  const lb = last?.body
  if (last && lb?.kind === 'user_message' && lb.steering && steeredAt !== undefined && now - steeredAt <= SURPRISE_MS) return { mood: 'surprised', until: steeredAt + SURPRISE_MS + 1 }
  if (voice === 'speaking') return { mood: 'speaking' }
  if (voice === 'listening') return { mood: 'listening' }
  if (lb?.kind === 'assistant_text' && lb.streaming) return { mood: 'speaking' }
  if (status === 'working') return { mood: 'working' }
  if (status === 'thinking' || voice === 'thinking') return { mood: 'thinking' }

  // Idle: one backward pass over this turn only (back to the last owner message).
  let sig: Entry | undefined, badAt: number | undefined, work = false, toolErr = false
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!, k = e.body.kind, x = e.body
    if ((x.kind === 'tool_call' && x.status === 'done') || (x.kind === 'task_event' && x.event === 'finished')) work = true
    if (x.kind === 'tool_call' && x.status === 'error') toolErr = true
    // The model always replies after a deny, so the newest entry alone would hide it: remember when the newest bad one of the turn happened. An approval card is created long before the owner decides, so a denied/cancelled call counts from its `endedAt` (the decision), else a slow denial would never show.
    if ((x.kind === 'approval' && (x.status === 'denied' || x.status === 'expired')) || (x.kind === 'task_event' && (x.event === 'failed' || x.event === 'cancelled')) || (x.kind === 'tool_call' && (x.status === 'cancelled' || x.status === 'denied'))) badAt = Math.max(badAt ?? 0, x.kind === 'tool_call' ? (x.endedAt ?? e.createdAt) : e.createdAt)
    if (!sig && !NOISE.has(k)) sig = e
    if (k === 'user_message') break
  }
  if (sig?.body.kind === 'error' && now - sig.createdAt <= ERROR_MS) return { mood: 'error', until: sig.createdAt + ERROR_MS + 1 }
  if (badAt !== undefined && now - badAt <= SAD_MS) return { mood: 'sad', until: badAt + SAD_MS + 1 }
  // Only a turn with a successful step, no bad entry (any age) and no failed tool earns a party, and only when it visibly ended well: the very newest entry (notices included) is a completed reply (stamped with `turn`; a reply the owner cut short has none) or a finished task. A missed party is fine; a false one is not.
  const done = (lb?.kind === 'assistant_text' && !lb.streaming && !!lb.turn) || (lb?.kind === 'task_event' && lb.event === 'finished')
  if (finishedAt !== undefined && work && badAt === undefined && !toolErr && done && now - finishedAt <= CELEBRATE_MS) return { mood: 'celebrating', until: finishedAt + CELEBRATE_MS + 1 }
  if (!last) return { mood: 'idle' }
  const wake = last.createdAt + SLEEP_MS
  return now > wake ? { mood: 'sleeping' } : { mood: 'idle', until: wake + 1 }
}

const LABEL: Record<AvatarMood, string> = { idle: 'ready', listening: 'listening', thinking: 'thinking', speaking: 'speaking', working: 'working', error: 'hit an error', celebrating: 'finished the task', surprised: 'surprised by your message', sad: 'a step was declined or failed', sleeping: 'asleep', approval: 'waiting for your approval' }
export const moodLabel = (name: string, m: AvatarMood): string => `${name}: ${LABEL[m]}`
/** Closest AgentStatus, for the photo ring and the face fallbacks. */
export const moodStatus = (m: AvatarMood): AgentStatus => (m === 'approval' ? 'waiting' : m === 'thinking' ? 'thinking' : m === 'working' ? 'working' : 'idle')
