import type { Presentation } from '@boathouse/protocol'
import type { IconName } from '../components/icons'

/** Server icon names -> the renderer's Icon set. Unknown names get the generic tool icon. */
const ICONS: Record<string, IconName> = {
  mail: 'mail', calendar: 'calendar', file: 'file', terminal: 'terminal', globe: 'globe', key: 'lock', user: 'user',
  bot: 'sparkle', clock: 'routines', task: 'tasks', plug: 'apps', image: 'image', sheet: 'sheet',
}
export const iconFor = (name: string): IconName => ICONS[name] ?? 'tool'

/** Fields shown as a monospace block that keeps newlines. */
export const isBlockField = (label: string) => /^(command|change|code)$/i.test(label)
export const isDetailsField = (label: string) => /^details$/i.test(label)

/** Line kind for a "Change" diff line. */
export const diffKind = (line: string): 'add' | 'del' | '' => (line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : '')

/** Audit `data.presentation` is untrusted JSON; accept it only if it has the right shape. */
export function asPresentation(v: unknown): Presentation | undefined {
  if (!v || typeof v !== 'object') return undefined
  const p = v as Record<string, unknown>
  return typeof p.title === 'string' && p.title ? (v as Presentation) : undefined
}

/** Compact one-liner for Activity rows: title plus the first item. */
export function presentationLine(p: Presentation): string {
  const i = p.items?.[0]
  const first = i ? [i.primary, i.secondary].filter(Boolean).join(' · ') : ''
  const extra = p.items && p.items.length > 1 ? ` (+${p.items.length - 1} more)` : ''
  return first ? `${p.title.endsWith('?') ? p.title : `${p.title}:`} ${first}${extra}` : p.title
}
