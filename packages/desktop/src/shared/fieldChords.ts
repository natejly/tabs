// Keys that act on a focused text field (not on the window). Field-scoped keys live here and nowhere else; window-level shortcuts stay in appChords.ts.
// "Mod" is ⌘ on macOS and Ctrl elsewhere. Alt+Backslash is matched on e.code: Option changes e.key on a Mac layout ('«').
export const FIELD_CHORDS = { accept: 'Tab', word: 'Mod+ArrowRight', dismiss: 'Escape', trigger: 'Alt+Backslash' } as const
export type FieldChord = keyof typeof FIELD_CHORDS

export interface FieldKeyEvent { key: string; code: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }

const isMac = (): boolean => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')

/** Which field chord this key press is, or null. `mac`: Mod is ⌘. */
export function matchFieldChord(e: FieldKeyEvent, mac: boolean = isMac()): FieldChord | null {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  const none = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
  if (e.key === 'Tab' && none) return 'accept'
  if (e.key === 'Escape' && none) return 'dismiss'
  if (e.key === 'ArrowRight' && mod && !e.altKey && !e.shiftKey) return 'word'
  if (e.code === 'Backslash' && e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) return 'trigger'
  return null
}
