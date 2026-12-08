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
