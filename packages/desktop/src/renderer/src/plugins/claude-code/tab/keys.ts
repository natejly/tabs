import { isKeyLetter, isTypingTarget, type KeyLike } from '../../../lib/keynav'

/**
 * Keys of the coding session tab. "Mod" is ⌘ on the Mac and Ctrl elsewhere. Every chord has Shift or Alt on top of Mod, or is a bare `/`, so none of them is a key the app already
 * uses (⌘T ⌘N ⌘W ⌘U ⌘I ⌘O ⌘L ⌘K ⌘D ⌘F ⌘. ⌘\ ⌘⇧1-3 ⌘⇧B ⌘⇧T ⌘⇧I ⌘⇧C ⌘⇧E ⌘⇧N ⌘⇧M ⌘⇧P ⌘⇧[ ⌘⇧] ⌘⇧\ ⌘⌥↑ ⌘⌥↓ ⌘⌥⇧D ⌘⌥⇧. Ctrl+Tab). Approving is not here: it is ⌘↵ on the focused card itself.
 */
export type CodeKey = 'composer' | 'ask' | 'stop' | 'next' | 'prev' | 'diff' | 'terminal' | 'files' | 'dock' | 'findfile' | 'search' | 'model' | 'effort' | 'effort+' | 'effort-' | 'branch'

export const CODE_KEYS: { id: CodeKey; keys: (mac: boolean) => string; label: string }[] = [
  { id: 'composer', keys: () => '/', label: 'Focus the message box' },
  { id: 'ask', keys: (m) => (m ? '⌘⇧A' : 'Ctrl+Shift+A'), label: 'Focus the pending request' },
  { id: 'stop', keys: (m) => (m ? '⌘⇧.' : 'Ctrl+Shift+.'), label: 'Stop the current turn' },
  { id: 'prev', keys: (m) => (m ? '⌘⌥←' : 'Ctrl+Alt+←'), label: 'Previous session tab' },
  { id: 'next', keys: (m) => (m ? '⌘⌥→' : 'Ctrl+Alt+→'), label: 'Next session tab' },
  { id: 'diff', keys: (m) => (m ? '⌘⇧D' : 'Ctrl+Shift+D'), label: 'Open the diff' },
  { id: 'dock', keys: (m) => (m ? '⌘J' : 'Ctrl+J'), label: 'Show or hide the terminal' },
  { id: 'terminal', keys: (m) => (m ? '⌘⇧J' : 'Ctrl+Shift+J'), label: 'Open the terminal' },
  { id: 'findfile', keys: (m) => (m ? '⌘P' : 'Ctrl+P'), label: 'Go to file' },
  { id: 'search', keys: (m) => (m ? '⌘⇧F' : 'Ctrl+Shift+F'), label: 'Search in files' },
  { id: 'model', keys: (m) => (m ? '⌘⇧K' : 'Ctrl+Shift+K'), label: 'Choose the model' },
  { id: 'effort', keys: (m) => (m ? '⌘⌥E' : 'Ctrl+Alt+E'), label: 'Choose the effort' },
  { id: 'effort-', keys: (m) => (m ? '⌃⇧,' : 'Ctrl+Alt+,'), label: 'Lower the effort' },
  { id: 'effort+', keys: (m) => (m ? '⌃⇧.' : 'Ctrl+Alt+.'), label: 'Raise the effort' },
  { id: 'branch', keys: (m) => (m ? '⌘⌥B' : 'Ctrl+Alt+B'), label: 'Switch branch' },
  { id: 'files', keys: (m) => (m ? '⌘⇧O' : 'Ctrl+Shift+O'), label: 'Open the files' },
]
/** Held back for the card itself (not a tab key): the focused request answers to these. */
export const CARD_KEYS = (mac: boolean): { keys: string; label: string }[] => [
  { keys: mac ? '⌘↵' : 'Ctrl+↵', label: 'Approve once (the request must be focused)' },
  { keys: 'Esc', label: 'Not now (the request must be focused)' },
]

/** The tab key a keydown means, or null. */
export function codeKey(e: KeyLike & { code?: string; isComposing?: boolean; repeat?: boolean }, mac: boolean): CodeKey | null {
  if (e.isComposing) return null
  const mod = mac ? e.metaKey : e.ctrlKey
  if (mac && e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey && (e.code === 'Comma' || e.code === 'Period')) return e.code === 'Comma' ? 'effort-' : 'effort+' // T3's effort steps
  if (!mac && e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && (e.code === 'Comma' || e.code === 'Period')) return e.code === 'Comma' ? 'effort-' : 'effort+'
  const other = mac ? e.ctrlKey : e.metaKey // the other platform's modifier never mixes in
  if (other) return null
  const c = e.code ?? ''
  if (!mod) {
    if (e.altKey || e.shiftKey) return null
    if (e.key === '/' && !isTypingTarget(e.target)) return 'composer'
    return null
  }
  if (e.altKey) return e.shiftKey ? null : isKeyLetter(e, 'e') ? 'effort' : isKeyLetter(e, 'b') ? 'branch' : c === 'ArrowRight' ? 'next' : c === 'ArrowLeft' ? 'prev' : null
  if (!e.shiftKey) return isKeyLetter(e, 'j') ? 'dock' : isKeyLetter(e, 'p') ? 'findfile' : null
  return isKeyLetter(e, 'f') ? 'search' : isKeyLetter(e, 'a') ? 'ask' : c === 'Period' ? 'stop' : isKeyLetter(e, 'd') ? 'diff' : isKeyLetter(e, 'j') ? 'terminal' : isKeyLetter(e, 'o') ? 'files' : isKeyLetter(e, 'k') ? 'model' : null
}

/**
 * Does a key from `target` belong to this session tab? From inside it, from nowhere (body) while it is the front tab, or while its own Diff/Files view is in front. A chord (anything but the bare `/`)
 * also reaches the front tab from a place that isn't a field: after a strip click, Ctrl+Tab or the palette focus sits on a strip button or the previous element, not in the tab. A text field of another surface keeps its keys.
 */
export function keyReaches(k: CodeKey, t: HTMLElement | null, o: { inside: boolean; front: boolean; sibling: boolean; body: boolean }): boolean {
  if (!t) return false
  if (o.inside || (o.body && o.front)) return true
  if (isTypingTarget(t) && !(o.front && k !== 'composer' && t.closest('.top-rail'))) return false // the address bar belongs to the strip, not to another surface
  return o.sibling || (o.front && k !== 'composer')
}

/** The id of the session tab `dir` steps from `cur` among the open session tabs (wrapping), or null when there is nowhere to go. */
export function stepSession(items: { id: string; kind: string; ref: string }[], cur: string, dir: 1 | -1): string | null {
  const l = items.filter((i) => i.kind === 'code' && !i.ref.startsWith('term:'))
  const at = l.findIndex((i) => i.id === cur)
  if (l.length < 2 || at < 0) return null
  return l[(at + dir + l.length) % l.length]!.id
}
