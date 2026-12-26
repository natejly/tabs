import type { Presentation } from '@boathouse/protocol'
import { linePatch } from '../packages/diff.js'

const MAX_LINES = 12

/** A "Change" field: the added/removed lines of `a` -> `b` (no context), at most 12 plus a "… N more lines" tail. */
export function changeField(a: string, b: string): { label: string; value: string } {
  a = a.replace(/\n$/, ''); b = b.replace(/\n$/, '') // a final newline is not a line of its own
  const empty = (l: string) => (a === '' && l === '-') || (b === '' && l === '+') // '' splits to one blank line
  const lines = linePatch(a, b).split('\n').filter((l) => (/^[+-]/.test(l) || l.startsWith('(changed')) && !empty(l))
  const shown = lines.slice(0, MAX_LINES).map((l) => (l.length > 160 ? `${l.slice(0, 159)}…` : l))
  if (lines.length > MAX_LINES) shown.push(`… ${lines.length - MAX_LINES} more lines`)
  return { label: 'Change', value: shown.join('\n') || '(no change)' }
}

/** The thing could not be resolved or the edit does not apply: still show the id (and why) so nothing is hidden. */
export const unavailable = (noun: string, id: string, why?: string): Presentation => ({
  title: `Details unavailable for 1 ${noun}?`,
  warning: "Couldn't confirm what this will change. Check the id in Details before you approve.",
  fields: [{ label: 'Details', value: why ? `${id} (${why})` : id }],
})
