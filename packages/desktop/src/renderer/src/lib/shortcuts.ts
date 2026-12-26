import { APP_CHORDS, OWNER_TAB_CHORDS } from '../../../shared/appChords'

/** ⌘ shortcut badge labels, derived from the one chord list (shared/appChords.ts). Elements opt in with data-shortcut="<id>"; ⌘1-9 are `agent:1`..`agent:9`. */
export const SHORTCUTS: Record<string, { key: string; shift?: boolean }> = Object.fromEntries(
  Object.entries(APP_CHORDS).filter(([, c]) => c.startsWith('Mod+') && !c.includes('Alt+')).map(([id, c]) => [id, { key: c.split('+').pop()!.toUpperCase(), ...(c.includes('Shift+') ? { shift: true } : {}) }]),
)

/** Badge text for a registry id ("I", "⇧T", "3"), or null when unknown. */
export function shortcutLabel(id: string): string | null {
  const n = /^agent:([1-9])$/.exec(id)?.[1]
  if (n) return n
  const s = SHORTCUTS[id]
  return s ? (s.shift ? '⇧' : '') + s.key : null
}

/** A chord as the owner reads it ("⌘⌥\\" on a Mac, "Ctrl+Alt+\\" elsewhere), for chords the badges skip (Alt ones). Null when the id is unknown. */
export function chordText(id: string, mac: boolean): string | null {
  const c = APP_CHORDS[id] ?? OWNER_TAB_CHORDS[id]
  if (!c) return null
  const parts = c.split('+')
  return mac ? parts.map((x) => ({ Mod: '⌘', Alt: '⌥', Shift: '⇧', Ctrl: '⌃' } as Record<string, string>)[x] ?? x).join('') : parts.map((x) => (x === 'Mod' ? 'Ctrl' : x)).join('+')
}

/** The Settings > Shortcuts line for the thread keys. */
export const threadKeysLabel = (mac: boolean) => `${mac ? '⌘T' : 'Ctrl+T'} New tab (a web address, search, file or Library item) · ${mac ? '⌘W' : 'Ctrl+W'} close it · ${mac ? '⌘⇧T' : 'Ctrl+Shift+T'} reopen the last closed tab`

/** The Settings > Shortcuts line for hiding the sidebar. */
export const sidebarKeyLabel = (mac: boolean) => `${mac ? '⌘B (or ⌘\\ or ⌃⌘S)' : 'Ctrl+B (or Ctrl+\\)'} hides or shows the sidebar (also View menu, ⌘K > Toggle sidebar, and the button beside the window controls)`

/** The agent ⌘<digit> opens, in sidebar order. */
export function agentForDigit(key: string, ids: string[]): string | undefined {
  return /^[1-9]$/.test(key) ? ids[Number(key) - 1] : undefined
}

// The user-facing list (CHEAT_SHEET, cheatText) lives in protocol so the server's shortcuts skill reads the same one.
export { CHEAT_SHEET, cheatText } from '@boathouse/protocol'
