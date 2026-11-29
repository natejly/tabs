/** sileo's title is one nowrap line ~350px wide: short text is the title, longer text goes under a state word. */
export const TITLE_MAX = 40

export type ToastKind = 'error' | 'done' | 'info'

/** Long text keeps its subject in the title (a stacked older toast shows only the title): split at the first ": " when the head is short, else clip the first line and put the whole text under it. */
export function toastParts(msg: string, _kind?: ToastKind): { title: string; description?: string } {
  const text = msg.trim()
  if (text.length <= TITLE_MAX && !text.includes('\n')) return { title: text }
  const i = text.indexOf(': ')
  if (i > 0 && i <= TITLE_MAX && !text.slice(0, i).includes('\n')) return { title: text.slice(0, i), description: text.slice(i + 2) }
  const first = text.split('\n')[0]!
  return { title: first.length > TITLE_MAX ? first.slice(0, TITLE_MAX - 1).trimEnd() + '…' : first, description: text }
}

/** A session note ("Finished: Fix the login"): the state word is the title and the session title sits under it, once. The title never repeats, and the Open button sits in the toast body under that text, never in a box of its own. */
export function codeToastParts(text: string): { title: string; description?: string } {
  const i = text.indexOf(': ')
  if (i <= 0) return { title: text }
  return { title: text.slice(0, i), description: text.slice(i + 2) }
}

/** A click on a toast's body dismisses it, except a toast that carries a button (Undo, Open): a click that misses the small pill must not silently cost the owner the Undo. */
export const bodyClickDismisses = (hasButton: boolean): boolean => !hasButton
