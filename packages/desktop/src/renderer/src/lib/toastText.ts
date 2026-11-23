/** sileo's title is one nowrap line ~350px wide: short text is the title, longer text goes under a state word. */
export const TITLE_MAX = 40

export type ToastKind = 'error' | 'done' | 'info'

export function toastParts(msg: string, kind: ToastKind): { title: string; description?: string } {
  const text = msg.trim()
  if (text.length <= TITLE_MAX && !text.includes('\n')) return { title: text }
  return { title: kind === 'error' ? 'Failed' : kind === 'done' ? 'Done' : 'Note', description: text }
}

/** A session note ("Finished: Fix the login") as a title that still says which session when it is the only line shown (cut to fit sileo's one-line title) and the whole session title under it, so the Open button sits inside the toast with text above it, never alone in an empty box. */
export function codeToastParts(text: string): { title: string; description?: string } {
  const i = text.indexOf(': ')
  if (i <= 0) return { title: text }
  const title = text.length <= TITLE_MAX ? text : `${text.slice(0, TITLE_MAX - 1).trimEnd()}\u2026`
  return { title, description: text.slice(i + 2) }
}
