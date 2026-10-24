import type { MemoryScope } from '@boathouse/protocol'
import type { MemoryStore } from '../../slots.js'

export type MemoryAction = 'ADD' | 'UPDATE' | 'SUPERSEDE' | 'NOOP'

export interface DecideLine {
  id: string
  text: string
  scope: 'bot' | 'owner'
}

export interface MemoryDecision {
  action: MemoryAction
  text: string
  /** Existing line UPDATE or SUPERSEDE refers to. */
  id?: string
}

/** Item 1 replaces this via setDecider. */
export type Decider = (existing: DecideLine[], proposal: string) => MemoryDecision | Promise<MemoryDecision>

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

/** Stub. An identical line is NOOP; anything else is ADD. */
export const addDecider: Decider = (existing, proposal) => {
  const hit = existing.find((l) => norm(l.text) === norm(proposal))
  if (hit) return { action: 'NOOP', text: proposal, id: hit.id }
  return { action: 'ADD', text: proposal }
}

let current: Decider = addDecider

export function setDecider(fn: Decider | undefined): void {
  current = fn ?? addDecider
}

export async function decide(existing: DecideLine[], proposal: string): Promise<MemoryDecision> {
  return current(existing, proposal)
}

/**
 * Write a decision. SUPERSEDE appends the new line and leaves the old one.
 * ponytail: no supersededBy link until the real decider's store records one. Never delete.
 */
export async function applyDecision(store: MemoryStore, agentId: string, d: MemoryDecision, scope: MemoryScope = 'owner'): Promise<boolean> {
  if (d.action === 'NOOP') return false
  const text = d.text.trim()
  if (!text) return false
  if (d.action === 'UPDATE') return !!(d.id && store.edit && await store.edit(d.id, text))
  await store.note(agentId, text, { scope, ...(scope === 'owner' ? { source: 'owner' } : {}) })
  return true
}
