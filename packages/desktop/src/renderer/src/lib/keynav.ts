import { inEditor } from './inEditor'

/** Keyboard navigation: pure key -> action mapping and list helpers. KeyNav.tsx dispatches the actions. */
export type KeyLike = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; target: EventTarget | null }

/** Anything the user types into: single-letter shortcuts must never fire here. */
export const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], .cm-editor, [data-md-editor], .xterm, .screen-frame'
/** Widgets that use arrows themselves. */
const OWNS_ARROWS = '[role="listbox"], [role="menu"], [role="menuitem"], [role="option"], [role="radiogroup"], [role="radio"], [role="slider"], [role="tablist"], [role="tab"], [role="tree"], [role="separator"]'
/** Elements that act on Space/Enter themselves. */
const ACTIVATES = 'button, a[href], summary, [role="button"], [role="checkbox"], [role="switch"]'

const closest = (t: EventTarget | null, s: string) => !!(t as { closest?(s: string): unknown } | null)?.closest?.(s)
export const isTypingTarget = (t: EventTarget | null): boolean => closest(t, TYPING)

export type Action =
  | 'scroll-up' | 'scroll-down' | 'page-up' | 'page-down' | 'turn-prev' | 'turn-next' | 'list-next' | 'list-prev' | 'open' | 'back'
  | 'cheatsheet' | 'search' | 'focus-composer' | 'toggle-sidebar' | 'files' | 'new-note' | 'agent-prev' | 'agent-next' | 'mru-next' | 'mru-prev'
  | `section:${number}`

/**
 * The action a keydown means, or null. `mac`: Cmd is the app modifier (else Ctrl). `modal`: a dialog/menu is open.
 * Cmd keys skip document editors (bold/italic/find belong to them); bare keys skip every text input, the terminal and modals.
 */
export function keyAction(e: KeyLike, mac: boolean, modal: boolean): Action | null {
  const k = e.key
  const cmd = mac ? e.metaKey : e.ctrlKey
  const wrong = mac ? e.ctrlKey : e.metaKey // the other platform's modifier: ours never mixes with it
  if (modal) return null
  // Ctrl-Tab cycles recent agents on every platform, typing or not.
  if (k === 'Tab' && e.ctrlKey && !e.metaKey && !e.altKey) return e.shiftKey ? 'mru-prev' : 'mru-next'
  if (cmd) {
    if (wrong || inEditor(e)) return null
    if (e.altKey) return e.shiftKey ? null : k === 'ArrowUp' ? 'agent-prev' : k === 'ArrowDown' ? 'agent-next' : null
    const l = k.toLowerCase()
    if (e.shiftKey) return l === 'e' ? 'files' : l === 'n' ? 'new-note' : null
    return l === 'f' ? 'search' : l === 'l' ? 'focus-composer' : l === 'b' ? 'toggle-sidebar' : null
  }
  // Ctrl-<digit> jumps to a section on the Mac (off the Mac Ctrl-<digit> already picks an agent).
  if (mac && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && /^[1-9]$/.test(k)) return `section:${Number(k)}`
  if (e.metaKey || e.ctrlKey) return null
  if (isTypingTarget(e.target)) return null
  if (k === '?' && !e.altKey) return 'cheatsheet'
  const arrows = !closest(e.target, OWNS_ARROWS)
  if (e.altKey) return e.shiftKey || !arrows ? null : k === 'ArrowUp' ? 'turn-prev' : k === 'ArrowDown' ? 'turn-next' : null
  if (k === ' ') return closest(e.target, ACTIVATES) ? null : e.shiftKey ? 'page-up' : 'page-down'
  if (e.shiftKey) return null
  const l = k.length === 1 ? k.toLowerCase() : k
  if (arrows && (l === 'ArrowUp' || l === 'w')) return 'scroll-up'
  if (arrows && (l === 'ArrowDown' || l === 's')) return 'scroll-down'
  if (l === 'j') return 'list-next'
  if (l === 'k') return 'list-prev'
  if (l === 'Backspace') return 'back'
  if (l === 'Enter') return closest(e.target, '[data-nav-item]') && !closest(e.target, ACTIVATES) ? 'open' : null
  return null
}

/** The Ctrl-<digit> section, 0-based (or null). */
export const sectionIndex = (a: Action | null): number | null => (a?.startsWith('section:') ? Number(a.slice(8)) - 1 : null)

/** Recently selected ids, newest first. */
export const pushMru = (list: string[], id: string, max = 20): string[] => [id, ...list.filter((x) => x !== id)].slice(0, max)

/** Next position while Ctrl is held: walks the frozen MRU snapshot (0 = current), wrapping. */
export const cycleIndex = (idx: number, len: number, dir: 1 | -1): number => (len ? (idx + dir + len) % len : 0)

/** Neighbour of `cur` in `ids`, wrapping (the first id when `cur` is unknown). */
export function stepId(ids: string[], cur: string | null, dir: 1 | -1): string | undefined {
  const i = cur ? ids.indexOf(cur) : -1
  return i < 0 ? ids[0] : ids[(i + dir + ids.length) % ids.length]
}

/** Index J/K moves to: first item when nothing is current, otherwise clamped. */
export const listIndex = (cur: number, len: number, dir: 1 | -1): number => (cur < 0 ? 0 : Math.min(len - 1, Math.max(0, cur + dir)))

/** First element at or after `top` (next) or the last one before it (prev); used for message turns. */
export function turnIndex(tops: number[], at: number, dir: 1 | -1): number {
  if (dir === 1) return tops.findIndex((t) => t > at + 8)
  for (let i = tops.length - 1; i >= 0; i--) if (tops[i]! < at - 8) return i
  return -1
}
