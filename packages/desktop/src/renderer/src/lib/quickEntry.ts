export type QuickKey = 'send' | 'send-open-main' | 'newline' | 'cycle-prev' | 'cycle-next' | 'none'

export function quickKey(e: { key: string; shiftKey?: boolean; metaKey?: boolean; isComposing?: boolean }): QuickKey {
  if (e.isComposing) return 'none'
  if (e.key === 'Enter') return e.metaKey ? 'send-open-main' : e.shiftKey ? 'newline' : 'send'
  if (e.metaKey && e.key === 'ArrowUp') return 'cycle-prev'
  if (e.metaKey && e.key === 'ArrowDown') return 'cycle-next'
  return 'none'
}

export function cycleBot(ids: string[], current: string | undefined, dir: 1 | -1): string | undefined {
  if (!ids.length) return undefined
  const i = current === undefined ? -1 : ids.indexOf(current)
  if (i < 0) return dir === 1 ? ids[0] : ids[ids.length - 1]
  return ids[(i + dir + ids.length) % ids.length]
}

/** Window height from the renderer: whole pixels in 40..400, else null (ignored). */
export const clampQuickHeight = (h: unknown): number | null => (typeof h === 'number' && Number.isFinite(h) ? Math.min(400, Math.max(40, Math.round(h))) : null)

export const DRAFT_KEEP_MS = 60_000
/** Holds the unsent text across a blur-hide; dropped after 60 s. */
export function createDraftStore(now: () => number = Date.now) {
  let text = ''
  let at = 0
  return {
    save(t: string) { text = t; at = now() },
    restore(): string { const t = now() - at <= DRAFT_KEEP_MS ? text : ''; return t },
    clear() { text = '' },
  }
}
