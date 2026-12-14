import { isKeyLetter } from './keynav'
import type { Layout } from './stage'

type KeyEv = { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; target: EventTarget | null }

/**
 * ⌘U Chat only, ⌘I Split, ⌘O Full (⌘⌥1/2/3 the same three), or null. The window's width plays no part: a narrow window maps the pick with narrowView.
 * `modal`: a dialog or menu is open (the chords stand down). ⌘U and ⌘I stay out of the editors (underline, italic); the letter is the typed one, not the key's place.
 */
export function layoutChord(e: KeyEv, mac: boolean, modal: boolean): Layout | null {
  const mod = (mac ? e.metaKey : e.ctrlKey) && !(mac ? e.ctrlKey : e.metaKey) && !modal
  if (!mod || e.shiftKey) return null
  if (e.altKey) return ({ Digit1: 'hidden', Digit2: 'split', Digit3: 'full' } as const)[e.code as 'Digit1'] ?? null
  const letter = (['u', 'i', 'o'] as const).find((l) => isKeyLetter(e, l))
  if (!letter) return null
  if (letter !== 'o' && (e.target as HTMLElement | null)?.closest?.('.cm-editor, [data-md-editor]')) return null
  return ({ u: 'hidden', i: 'split', o: 'full' } as const)[letter]
}

/**
 * What a window too narrow for Split shows for a picked layout, so each key still changes what is on screen: Chat only is the chat; Split (the chat and the Stage together)
 * is the Stage with the chat over it as a drawer; Full is the Stage alone.
 */
export function narrowView(l: Layout): { layout: Layout; chatOver: boolean } {
  return { layout: l, chatOver: l === 'split' }
}
