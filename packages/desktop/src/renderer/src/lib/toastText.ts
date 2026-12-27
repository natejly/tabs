/** sileo's title is one nowrap line ~350px wide: short text is the title, longer text goes under a state word. */
export const TITLE_MAX = 40

export type ToastKind = 'error' | 'done' | 'info'

/** Long text keeps its subject in the title (a stacked older toast shows only the title): the part before the first ": ", the first sentence or the first line, whichever is short enough, and only the rest under it. Else the first line is clipped and the whole text goes under it. */
export function toastParts(msg: string, _kind?: ToastKind): { title: string; description?: string } {
  const text = msg.trim()
  if (text.length <= TITLE_MAX && !text.includes('\n')) return { title: text }
  const cut = /^([^\n]+?)(?:: |\. (?![a-z])|([!?]) )/.exec(text) // a full stop before a small letter is an abbreviation, not an end
  const head = cut ? cut[1]! + (cut[2] ?? '') : ''
  if (cut && head.length <= TITLE_MAX) return { title: head, description: text.slice(cut[0].length) }
  const first = text.split('\n')[0]!.trimEnd()
  if (first.length <= TITLE_MAX) return { title: first, description: text.slice(text.indexOf('\n') + 1).trimStart() }
  return { title: first.slice(0, TITLE_MAX - 1).trimEnd() + '…', description: text }
}

/** A click on a toast's body dismisses it, except a toast that carries a button (Undo, Open): a click that misses the small pill must not silently cost the owner the Undo. */
export const bodyClickDismisses = (hasButton: boolean): boolean => !hasButton
