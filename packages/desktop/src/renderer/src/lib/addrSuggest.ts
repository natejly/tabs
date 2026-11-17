/** The Open box's inline completion: the suffix to select after what was typed, or '' when the completion does not extend the typed text (case aside). */
export const suffixOf = (typed: string, inline?: string): string => (inline && inline.length > typed.length && inline.toLowerCase().startsWith(typed.toLowerCase()) ? inline.slice(typed.length) : '')
