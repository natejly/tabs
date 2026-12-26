import { chordOf, effective } from '../../../../../shared/keybindings'
import type { KeyRule } from '@boathouse/protocol'

/** Everything the arrows stop on, in the order drawn: rows, folder and group headers, the Settled and Snoozed toggles. */
export const LIST_STOPS = '.ss-row, .ss-head-main, .ss-settled'

export interface ListKeyOpts {
  rules: readonly KeyRule[]
  mac: boolean
  rename(sessionId: string): void
}

/** T3's keys on the thread list: Up/Down/Home/End move without opening, Right/Left open and close a section, F2 (or the owner's key for Rename) renames. True when the key was taken. */
export function listKey(e: KeyboardEvent, root: HTMLElement, o: ListKeyOpts): boolean {
  const at = (e.target as HTMLElement).closest<HTMLElement>(LIST_STOPS)
  if (!at || !root.contains(at)) return false // the search box and the composer keep their keys
  const session = at.dataset.session
  if (session && chordOf(e, o.mac) === effective(o.rules).rename?.key) { o.rename(session); return true }
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false
  const stops = [...root.querySelectorAll<HTMLElement>(LIST_STOPS)].filter((x) => x.offsetParent !== null)
  const i = stops.indexOf(at)
  const go = (n: number) => { const el = stops[Math.max(0, Math.min(stops.length - 1, n))]; el?.focus(); el?.scrollIntoView({ block: 'nearest' }) }
  const open = at.getAttribute('aria-expanded')
  if (e.key === 'ArrowDown') go(i + 1)
  else if (e.key === 'ArrowUp') go(i - 1)
  else if (e.key === 'Home') go(0)
  else if (e.key === 'End') go(stops.length - 1)
  else if (e.key === 'ArrowRight' && open === 'false') at.click()
  else if (e.key === 'ArrowRight' && open === 'true') go(i + 1)
  else if (e.key === 'ArrowLeft' && open === 'true') at.click()
  else if (e.key === 'ArrowLeft' && session) at.closest('section')?.querySelector<HTMLElement>('.ss-head-main, .ss-settled')?.focus()
  else return false
  return true
}
