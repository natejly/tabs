/** The Open box's inline completion: the suffix to select after what was typed, or '' when the completion does not extend the typed text (case aside). */
export const suffixOf = (typed: string, inline?: string): string => (inline && inline.length > typed.length && inline.toLowerCase().startsWith(typed.toLowerCase()) ? inline.slice(typed.length) : '')

/** Answers can arrive out of order (typing fast against a slow lookup): each `ask()` returns a check that stays true only until the next `ask()`. */
export function newestAsk(): () => () => boolean {
  let n = 0
  return () => { const mine = ++n; return () => mine === n }
}
