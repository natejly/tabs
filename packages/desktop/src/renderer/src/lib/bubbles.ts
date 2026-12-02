import type { RenderItem } from './groupEntries'

/** Resolve the "Message bubbles" setting; a settings file without it counts as on (Bot replies are text bubbles; off is prose). */
export const bubblesOn = (setting: 'auto' | 'on' | 'off' | undefined, devMode: boolean) =>
  setting === undefined || setting === 'on' || (setting === 'auto' && !devMode)

/** A Bot's name shows again when its reply follows its previous message by more than this. */
export const BOT_NAME_GAP_MS = 15 * 60_000

export type Side = 'user' | 'agent' | null

/** Which side of the chat an item's bubble sits on; null = not a bubble (cards, notices, system lines). */
export function sideOf(it: RenderItem): Side {
  if (it.type !== 'entry') return null
  const b = it.entry.body
  if (b.kind === 'user_message') return !b.from && b.initiator === 'user' ? 'user' : null
  return b.kind === 'assistant_text' || b.kind === 'routine_report' ? 'agent' : null
}

/**
 * Per item: its side and whether it carries the tail (last bubble of a run). Tool folds and thinking rows sit
 * inside a run without breaking it; any other card or a change of side ends it.
 */
export function bubbleRuns(items: RenderItem[]): { side: Side; tail: boolean }[] {
  const quiet = (it: RenderItem) => it.type !== 'entry' || it.entry.body.kind === 'thinking'
  return items.map((it, i) => {
    const side = sideOf(it)
    if (!side) return { side, tail: false }
    for (let j = i + 1; j < items.length; j++) {
      if (quiet(items[j])) continue
      return { side, tail: sideOf(items[j]) !== side }
    }
    return { side, tail: true }
  })
}

/**
 * Group chats: per item, the Bot that sent it and whether it opens or closes a run of that Bot's messages
 * (iMessage style: name above the first bubble, avatar beside the last). Owner messages and cards have no sender.
 * `gapMs` also starts a new run when the same Bot's previous message is older than that (Show Bot names in a one-Bot chat).
 */
export function senderRuns(items: RenderItem[], gapMs?: number): { sender: string | null; first: boolean; last: boolean }[] {
  const quiet = (it: RenderItem) => it.type !== 'entry' || it.entry.body.kind === 'thinking'
  const senderOf = (it: RenderItem): string | null => (it.type === 'entry' && sideOf(it) === 'agent' ? it.entry.authorAgentId ?? it.entry.agentId : null)
  const nearAt = (i: number, step: 1 | -1): number => {
    for (let j = i + step; j >= 0 && j < items.length; j += step) if (!quiet(items[j])) return j
    return -1
  }
  const near = (i: number, step: 1 | -1): string | null | undefined => { const j = nearAt(i, step); return j < 0 ? undefined : senderOf(items[j]) }
  const at = (it: RenderItem) => (it.type === 'entry' ? it.entry.createdAt : 0)
  return items.map((it, i) => {
    const sender = senderOf(it)
    if (!sender) return { sender: null, first: false, last: false }
    const p = nearAt(i, -1)
    const stale = gapMs !== undefined && p >= 0 && at(it) - at(items[p]) > gapMs
    return { sender, first: near(i, -1) !== sender || stale, last: near(i, 1) !== sender }
  })
}

/** Prose layout: per item, is it the first Bot message after the owner's last one (the 24px character sits beside it)? */
export function turnStarts(items: RenderItem[]): boolean[] {
  let open = false
  return items.map((it) => {
    const side = sideOf(it)
    if (side === 'user') { open = false; return false }
    if (side === 'agent' && !open) { open = true; return true }
    return false
  })
}
