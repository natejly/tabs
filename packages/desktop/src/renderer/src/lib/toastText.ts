/** sileo's title is one nowrap line ~350px wide: short text is the title, longer text goes under a state word. */
export const TITLE_MAX = 40

export type ToastKind = 'error' | 'done' | 'info'

export function toastParts(msg: string, kind: ToastKind): { title: string; description?: string } {
  const text = msg.trim()
  if (text.length <= TITLE_MAX && !text.includes('\n')) return { title: text }
  return { title: kind === 'error' ? 'Failed' : kind === 'done' ? 'Done' : 'Note', description: text }
}
