import type { KeyRule } from '@boathouse/protocol'
import { chordLabel, codeDefaults } from '../../../../../shared/codeChords'
import { chordOf, effective, whenOk } from '../../../../../shared/keybindings'
import { isTypingTarget, type KeyLike } from '../../../lib/keynav'

/**
 * Keys of the coding session tab (defaults: shared/codeChords.ts). "Mod" is ⌘ on the Mac and Ctrl elsewhere. Every default has Shift or Alt on top of Mod, or is a bare `/`, so none of them is a key the app already
 * uses (⌘T ⌘N ⌘W ⌘U ⌘I ⌘O ⌘L ⌘K ⌘D ⌘F ⌘. ⌘\ ⌘⇧1-3 ⌘⇧B ⌘⇧T ⌘⇧I ⌘⇧C ⌘⇧E ⌘⇧N ⌘⇧M ⌘⇧P ⌘⇧[ ⌘⇧] ⌘⇧\ ⌘⌥↑ ⌘⌥↓ ⌘⌥⇧D ⌘⌥⇧. Ctrl+Tab). Approving is not here: it is ⌘↵ on the focused card itself.
 */
export type CodeKey = 'composer' | 'ask' | 'stop' | 'next' | 'prev' | 'diff' | 'terminal' | 'files' | 'dock' | 'findfile' | 'search' | 'model' | 'effort' | 'effort+' | 'effort-' | 'branch'

const LABEL: Record<CodeKey, string> = { composer: 'Focus the message box', ask: 'Focus the pending request', stop: 'Stop the current turn', prev: 'Previous session tab', next: 'Next session tab', diff: 'Open the diff', dock: 'Show or hide the terminal', terminal: 'Open the terminal', findfile: 'Go to file', search: 'Search in files', model: 'Choose the model', effort: 'Choose the effort', 'effort-': 'Lower the effort', 'effort+': 'Raise the effort', branch: 'Switch branch', files: 'Open the files' }
/** The tab keys with their default chords; the owner rebinds them in Settings > Keybindings. */
export const CODE_KEYS: { id: CodeKey; keys: (mac: boolean) => string; label: string }[] = (Object.keys(LABEL) as CodeKey[]).map((id) => ({ id, keys: (mac) => chordLabel(codeDefaults(mac)[`code:${id}`]!, mac), label: LABEL[id] }))
/** The key in force for a tab command, as the owner reads it ('' when unbound): for tooltips. */
export function codeKeyLabel(id: CodeKey, rules: readonly KeyRule[], mac: boolean): string {
  const b = effective(rules)[`code:${id}`]
  return b ? chordLabel(b.custom ? b.key : codeDefaults(mac)[`code:${id}`]!, mac) : ''
}
/** Held back for the card itself (not a tab key): the focused request answers to these. */
export const CARD_KEYS = (mac: boolean): { keys: string; label: string }[] => [
  { keys: mac ? '⌘↵' : 'Ctrl+↵', label: 'Approve once (the request must be focused)' },
  { keys: 'Esc', label: 'Not now (the request must be focused)' },
]

/** The tab key a keydown means, or null. */
export function codeKey(e: KeyLike & { code?: string; isComposing?: boolean; repeat?: boolean }, mac: boolean, rules: readonly KeyRule[] = []): CodeKey | null {
  if (e.isComposing) return null
  const code = e.code ?? ''
  const letter = /^Key[A-Z]$/.test(code) && !/^[a-z]$/i.test(e.key) // a non-Latin layout still means the physical letter
  const chord = chordOf({ key: letter ? code.slice(3) : e.key, code, shiftKey: !!e.shiftKey, metaKey: !!e.metaKey, ctrlKey: !!e.ctrlKey, altKey: !!e.altKey }, mac)
  if (!chord) return null
  const eff = effective(rules), defs = codeDefaults(mac)
  const at = (e.target as Element | null)?.closest?.bind(e.target) as ((q: string) => Element | null) | undefined
  const ctx = { typing: isTypingTarget(e.target), terminal: !!at?.('.xterm'), editor: !!at?.('.cm-editor, [data-md-editor]') }
  for (const k of Object.keys(LABEL) as CodeKey[]) {
    const b = eff[`code:${k}`]
    if (b && (b.custom ? b.key : defs[`code:${k}`]) === chord && whenOk(b.when, ctx)) return k
  }
  return null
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
