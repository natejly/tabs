import { isAppChord } from '../../../../shared/appChords'
import { isCloseKey } from '../../lib/closeKey'
import { isKeyLetter } from '../../lib/keynav'

type TermKey = { type?: string; key: string; code: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }

/** Linux/Windows terminal convention: Ctrl+Shift+C copies the selection, Ctrl+Shift+V pastes. Never the app's (⌃⇧C starts a coding session). Off the Mac only. */
export function termClipboardKey(e: TermKey, mac: boolean): 'copy' | 'paste' | null {
  if (mac || !e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey) return null
  return isKeyLetter(e, 'c') ? 'copy' : isKeyLetter(e, 'v') ? 'paste' : null
}

/**
 * Does the terminal let this key bubble out to the app instead of the shell? Always: the close key and Mod+J (the coding tab's dock toggle).
 * Off the Mac also every app chord that has Shift or Alt on top of Ctrl: the shell has no use for them. Plain Ctrl+letter stays with the shell (readline), as in VS Code's terminal.
 * On the Mac Cmd chords never reach the shell anyway.
 */
export function termPassesToApp(e: TermKey, mac: boolean): boolean {
  if (isCloseKey(e, mac)) return true
  if ((e.type ?? 'keydown') === 'keydown' && isKeyLetter(e, 'j') && !e.shiftKey && !e.altKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return true
  if (mac || !(e.shiftKey || e.altKey) || termClipboardKey(e, mac)) return false
  return isAppChord({ key: e.key, code: e.code, shift: e.shiftKey, meta: e.metaKey, control: e.ctrlKey, alt: e.altKey }, false)
}

/** What a prompt-editing chord sends to the shell (T3 on the Mac): ⌥←/⌥→ by word, ⌘←/⌘→ to the line's start and end, ⌘⌫ deletes to the line start, ⌘K clears the screen. Null for any other key. Off the Mac the shell already has these (Ctrl+L, Alt+B/F). */
export function termPromptKey(e: TermKey, mac: boolean): { send: string; clear?: true } | null {
  if (!mac || (e.type ?? 'keydown') !== 'keydown' || e.ctrlKey || e.shiftKey) return null
  if (e.altKey && !e.metaKey) return e.code === 'ArrowLeft' ? { send: '\x1bb' } : e.code === 'ArrowRight' ? { send: '\x1bf' } : null
  if (!e.metaKey || e.altKey) return null
  if (e.code === 'ArrowLeft') return { send: '\x01' }
  if (e.code === 'ArrowRight') return { send: '\x05' }
  if (e.code === 'Backspace') return { send: '\x15' }
  return isKeyLetter(e, 'k') ? { send: '\f', clear: true } : null
}

/** The find chord of a focused terminal: ⌘F on the Mac, Ctrl+Shift+F elsewhere (plain Ctrl+F is the shell's). */
export const isTermFindKey = (e: TermKey, mac: boolean): boolean => (e.type ?? 'keydown') === 'keydown' && !e.altKey && isKeyLetter(e, 'f') && (mac ? e.metaKey && !e.ctrlKey && !e.shiftKey : e.ctrlKey && e.shiftKey && !e.metaKey)

/** Terminal-manager chords (T3): new ⌘N, close ⌘W, split ⌘D (⌘⇧D stacked), previous/next ⌘⇧[ and ⌘⇧] on the Mac; Ctrl+Alt+[ ] to cycle elsewhere, where Ctrl+N/W/D belong to the shell and are not taken. */
export type TermCmd = 'new' | 'close' | 'split' | 'stack' | 'prev' | 'next'
export function termCmdKey(e: TermKey, mac: boolean): TermCmd | null {
  if ((e.type ?? 'keydown') !== 'keydown') return null
  if (!mac) return e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey ? (e.code === 'BracketLeft' ? 'prev' : e.code === 'BracketRight' ? 'next' : null) : null
  if (!e.metaKey || e.ctrlKey || e.altKey) return null
  if (e.shiftKey) return e.code === 'BracketLeft' ? 'prev' : e.code === 'BracketRight' ? 'next' : isKeyLetter(e, 'd') ? 'stack' : null
  return isKeyLetter(e, 'n') ? 'new' : isKeyLetter(e, 'w') ? 'close' : isKeyLetter(e, 'd') ? 'split' : null
}

/** T3's scrollback chords: ⌘A / Ctrl+Shift+A selects all (Ctrl+A stays the shell's line start), ⌘⇧Home/End (Ctrl+Shift off the Mac) jump to the start and the latest output. Shift+PageUp/Down is xterm's own. */
export type TermNav = 'selectAll' | 'start' | 'latest'
export function termNavKey(e: TermKey, mac: boolean): TermNav | null {
  if ((e.type ?? 'keydown') !== 'keydown' || e.altKey || !(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return null
  if (isKeyLetter(e, 'a')) return e.shiftKey === !mac ? 'selectAll' : null
  return !e.shiftKey ? null : e.key === 'Home' ? 'start' : e.key === 'End' ? 'latest' : null
}
