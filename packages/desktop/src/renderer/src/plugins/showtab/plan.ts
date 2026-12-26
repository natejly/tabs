import { STAGE_OPEN_KINDS, STAGE_OPEN_PANELS, type StageOpen } from '@boathouse/protocol'
import type { OpenItem } from '../../lib/stage'

/** The Stage item for an agent's request, or null for a shape this app does not open. */
export function itemOfOpen(o: StageOpen): OpenItem | null {
  if (!o || !STAGE_OPEN_KINDS.includes(o.kind) || typeof o.ref !== 'string' || !o.ref || typeof o.agentId !== 'string') return null
  if (o.kind === 'find' || o.kind === 'layout') return null // these move what is there (surfaces.tsx)
  if (o.kind === 'pane' && !(STAGE_OPEN_PANELS as readonly string[]).includes(o.ref)) return null
  if ((o.kind === 'file' || o.kind === 'canvas') && !o.item) return null
  return { kind: o.kind, ref: o.ref, botId: o.agentId, title: o.title, ...(o.item ? { item: o.item } : {}) }
}

/** In front only when the owner is looking at that Bot and not typing in a tab; otherwise it waits in the strip with its dot. */
export const inFront = (o: { mine: boolean; chatView: boolean; typingInStage: boolean }): boolean => o.mine && o.chatView && !o.typingInStage

/** The open tab an agent means by `words`: one of its own strip whose title or address has them all, the most recently used first. */
export function findOpen<T extends { id: string; botId: string; title: string }>(items: readonly T[], agentId: string, words: string, mru: readonly string[], urlOf: (i: T) => string): T | undefined {
  const w = words.toLowerCase().split(/\s+/).filter(Boolean), age = (i: T) => { const n = mru.indexOf(i.id); return n < 0 ? mru.length : n }
  if (!w.length) return undefined
  return items.filter((i) => i.botId === agentId && w.every((x) => `${i.title} ${urlOf(i)}`.toLowerCase().includes(x))).sort((a, b) => age(a) - age(b))[0]
}
