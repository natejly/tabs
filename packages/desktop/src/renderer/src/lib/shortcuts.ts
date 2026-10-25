/** ⌘ shortcut registry: the single source for badge labels. Elements opt in with data-shortcut="<id>"; ⌘1-9 are `agent:1`..`agent:9`. */
export const SHORTCUTS: Record<string, { key: string; shift?: boolean }> = {
  switcher: { key: 'K' },
  new: { key: 'N' },
  settings: { key: ',' },
  stop: { key: '.' },
  details: { key: 'I' },
  tweaker: { key: 'T', shift: true },
}

/** Badge text for a registry id ("I", "⇧T", "3"), or null when unknown. */
export function shortcutLabel(id: string): string | null {
  const n = /^agent:([1-9])$/.exec(id)?.[1]
  if (n) return n
  const s = SHORTCUTS[id]
  return s ? (s.shift ? '⇧' : '') + s.key : null
}

/** The agent ⌘<digit> opens, in sidebar order. */
export function agentForDigit(key: string, ids: string[]): string | undefined {
  return /^[1-9]$/.test(key) ? ids[Number(key) - 1] : undefined
}
