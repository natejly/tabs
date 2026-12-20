import { stepPhrase, type Entry } from '@boathouse/protocol'
import { useSyncExternalStore } from 'react'

export type SrLevel = 'status' | 'messages' | 'everything'
export type SrStatus = 'idle' | 'working' | 'approval'
export interface SrSnap {
  status: SrStatus
  /** The Bot's messages in the latest turn that it finished and went on working after: oldest first. A turn's closing reply is never in here (a screen-reader user reads it). */
  messages: { id: string; text: string }[]
  /** What it is doing right now, or null. */
  step: string | null
}
export interface SrMemory { status: SrStatus; said: string[]; step: string | null }

const MESSAGE_MAX = 2000
export const statusWord = (s: SrStatus): string | null => (s === 'working' ? 'Working' : s === 'approval' ? 'Needs approval' : null)

/** Markdown to what a screen reader should say: no fences, markers or link targets. */
export function spoken(md: string): string {
  const t = md.replace(/```[\s\S]*?```/g, ' code block. ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_#>~|]/g, '').replace(/\s+/g, ' ').trim()
  return t.length > MESSAGE_MAX ? `${t.slice(0, MESSAGE_MAX)}…` : t
}

/** What the open chat looks like to a screen reader right now (the latest turn only). */
export function snapshotOf(entries: readonly Entry[], status: SrStatus): SrSnap {
  let from = entries.length - 1
  while (from >= 0 && entries[from]!.body.kind !== 'user_message') from--
  const turn = entries.slice(from + 1)
  const messages: SrSnap['messages'] = []
  turn.forEach((e, i) => {
    const b = e.body
    if (b.kind !== 'assistant_text' || b.streaming || !b.text.trim()) return
    if (turn.slice(i + 1).some((x) => x.body.kind === 'tool_call' || x.body.kind === 'approval')) messages.push({ id: e.entryId, text: spoken(b.text) }) // went on working after it: not the closing reply
  })
  const last = turn.at(-1)?.body
  const step = status === 'working' && last?.kind === 'tool_call' && last.status === 'running' ? stepPhrase(last.name, last.input)?.doing ?? null : null
  return { status, messages, step }
}

/** The one sentence to say after `prev` became `snap` (null = nothing), and what to remember. The first look says nothing: history is not news. */
export function nextAnnouncement(prev: SrMemory | null, snap: SrSnap, level: SrLevel): { text: string | null; memory: SrMemory } {
  const said = snap.messages.map((m) => m.id)
  const memory: SrMemory = { status: snap.status, said, step: level === 'everything' ? snap.step : null }
  if (!prev) return { text: null, memory }
  const parts: string[] = []
  if (level !== 'status') for (const m of snap.messages) if (!prev.said.includes(m.id)) parts.push(m.text)
  if (level === 'everything' && snap.step && snap.step !== prev.step) parts.push(snap.step)
  if (snap.status !== prev.status) {
    const w = statusWord(snap.status) ?? (prev.status === 'working' || prev.status === 'approval' ? 'Done' : null)
    if (w) parts.push(w)
  }
  const text = parts.map((p, i) => (i < parts.length - 1 && !/[.!?:…]$/.test(p) ? `${p}.` : p)).join(' ')
  return { text: text || null, memory }
}

/** "Needs approval: Ada - Tabs" while the setting is on and the chat has a status; the plain title otherwise. */
export const titleWithStatus = (title: string, name: string | undefined, status: SrStatus | undefined, on: boolean): string => {
  const w = on && status ? statusWord(status) : null
  return w && name ? `${w}: ${title}` : title
}

// The open chat's status, shared with the window title (App.tsx). One entry: the chat on screen.
let current: { agentId: string; status: SrStatus } | null = null
const subs = new Set<() => void>()
export function publishThreadStatus(agentId: string, status: SrStatus | null): void {
  const same = status ? current?.agentId === agentId && current.status === status : current?.agentId !== agentId
  if (same) return
  current = status ? { agentId, status } : null
  subs.forEach((f) => f())
}
export const useThreadStatus = (): { agentId: string; status: SrStatus } | null => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => current)
