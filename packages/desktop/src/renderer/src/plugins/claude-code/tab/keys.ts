import { isTypingTarget, type KeyLike } from '../../../lib/keynav'

/**
 * Keys of the coding session tab. "Mod" is ⌘ on the Mac and Ctrl elsewhere. Every chord has Shift or Alt on top of Mod, or is a bare `/`, so none of them is a key the app already
 * uses (⌘T ⌘W ⌘B ⌘I ⌘L ⌘N ⌘D ⌘J ⌘F ⌘. ⌘[ ⌘] ⌘\ ⌘⇧T ⌘⇧E ⌘⇧N ⌘⇧M ⌘⇧P ⌘⇧B ⌘⇧\ ⌘⌥B ⌘⌥↑ ⌘⌥↓ ⌘⌥⇧. Ctrl+Tab). Approving is not here: it is ⌘↵ on the focused card itself.
 */
export type CodeKey = 'composer' | 'ask' | 'stop' | 'next' | 'prev' | 'diff' | 'terminal' | 'files' | 'tools' | 'help'

export const CODE_KEYS: { id: CodeKey; keys: (mac: boolean) => string; label: string }[] = [
  { id: 'composer', keys: () => '/', label: 'Focus the message box' },
  { id: 'ask', keys: (m) => (m ? '⌘⇧A' : 'Ctrl+Shift+A'), label: 'Focus the pending request' },
  { id: 'stop', keys: (m) => (m ? '⌘⇧.' : 'Ctrl+Shift+.'), label: 'Stop the session' },
  { id: 'prev', keys: (m) => (m ? '⌘⌥←' : 'Ctrl+Alt+←'), label: 'Previous session tab' },
  { id: 'next', keys: (m) => (m ? '⌘⌥→' : 'Ctrl+Alt+→'), label: 'Next session tab' },
  { id: 'diff', keys: (m) => (m ? '⌘⇧D' : 'Ctrl+Shift+D'), label: 'Open the diff' },
  { id: 'terminal', keys: (m) => (m ? '⌘⇧J' : 'Ctrl+Shift+J'), label: 'Open the terminal' },
  { id: 'files', keys: (m) => (m ? '⌘⇧O' : 'Ctrl+Shift+O'), label: 'Open the files' },
  { id: 'tools', keys: (m) => (m ? '⌘⇧H' : 'Ctrl+Shift+H'), label: 'Show or hide tool calls' },
  { id: 'help', keys: (m) => (m ? '⌘/' : 'Ctrl+/'), label: 'This list' },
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
  const other = mac ? e.ctrlKey : e.metaKey // the other platform's modifier never mixes in
  if (other) return null
  const c = e.code ?? ''
  if (!mod) {
    if (e.altKey || e.shiftKey) return null
    if (e.key === '/' && !isTypingTarget(e.target)) return 'composer'
    return null
  }
  if (e.altKey) return e.shiftKey ? null : c === 'ArrowRight' ? 'next' : c === 'ArrowLeft' ? 'prev' : null
  if (!e.shiftKey) return c === 'Slash' ? 'help' : null
  return c === 'KeyA' ? 'ask' : c === 'Period' ? 'stop' : c === 'KeyD' ? 'diff' : c === 'KeyJ' ? 'terminal' : c === 'KeyO' ? 'files' : c === 'KeyH' ? 'tools' : null
}

/** The id of the session tab `dir` steps from `cur` among the open session tabs (wrapping), or null when there is nowhere to go. */
export function stepSession(items: { id: string; kind: string; ref: string }[], cur: string, dir: 1 | -1): string | null {
  const l = items.filter((i) => i.kind === 'code' && !i.ref.startsWith('term:'))
  const at = l.findIndex((i) => i.id === cur)
  if (l.length < 2 || at < 0) return null
  return l[(at + dir + l.length) % l.length]!.id
}
