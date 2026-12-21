import type { EntryBody } from '@boathouse/protocol'
import { inEditor } from './inEditor'
import { VIEWS } from './nav'

/** Keyboard navigation: pure key -> action mapping and list helpers. KeyNav.tsx dispatches the actions. */
export type KeyLike = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; target: EventTarget | null }

/**
 * Is this the press of the letter `l`? The typed letter wins (Dvorak, Colemak: the key that types "i" is not at KeyI), and only when the layout types no Latin letter
 * (Russian, Greek) does the key's place stand in for it, so Mod+I still works there.
 */
export const isKeyLetter = (e: { key: string; code?: string }, l: string): boolean =>
  /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === l : e.code === `Key${l.toUpperCase()}`

/** The platform's app modifier held alone: ⌘ on the Mac (no Ctrl), Ctrl elsewhere (no Win/Super key). The other platform's key never mixes in. */
export const modOnly = (e: { metaKey: boolean; ctrlKey: boolean }, mac: boolean): boolean => (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)

/** Anything the user types into: single-letter shortcuts must never fire here. */
export const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], .cm-editor, [data-md-editor], .xterm, .screen-frame'
/** Widgets that use arrows themselves. */
const OWNS_ARROWS = '[role="listbox"], [role="menu"], [role="menuitem"], [role="option"], [role="radiogroup"], [role="radio"], [role="slider"], [role="tablist"], [role="tab"], [role="tree"], [role="separator"]'
/** Elements that act on Space/Enter themselves. */
const ACTIVATES = 'button, a[href], summary, [role="button"], [role="checkbox"], [role="switch"]'

const closest = (t: EventTarget | null, s: string) => !!(t as { closest?(s: string): unknown } | null)?.closest?.(s)
export const isTypingTarget = (t: EventTarget | null): boolean => closest(t, TYPING)
/** The chat composer with nothing typed: Opt+Up/Down may still step through messages from it. */
export const emptyComposer = (t: EventTarget | null): boolean => closest(t, 'textarea[aria-label="Message"]') && (t as { value?: string }).value === ''
/** Cmd+Left/Right may switch tabs (tabArrow): not in a terminal/editor, and in a text field only when it is empty (else the OS caret motion wins). */
export function paneSwitchOk(t: EventTarget | null): boolean {
  if (closest(t, '.xterm, .cm-editor, [data-md-editor], .screen-frame')) return false
  if (!isTypingTarget(t)) return true
  const f = t as { value?: string; textContent?: string | null }
  return (f.value ?? f.textContent ?? '') === ''
}
/** An open dialog or menu: the app's global keys stand down for it. */
export const MODAL = '[aria-modal="true"]:not(.fullview), [role="menu"]'
/**
 * Cmd+Left/Right (Ctrl off the Mac) = previous/next tab in the Stage's strip, or 0. Plain: no Alt (Cmd+Opt is the coding-session tabs) or Shift (selection),
 * never the other platform's modifier. Only from a free target or an empty field (paneSwitchOk): with text the OS caret motion wins, and a terminal/editor never switches.
 */
export function tabArrow(e: KeyLike, mac: boolean, modal = false): 1 | -1 | 0 {
  if (modal || e.altKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || inWebTab(e.target)) return 0 // in a web tab ⌘←/→ are back and forward
  if (!(mac ? e.metaKey : e.ctrlKey) || (mac ? e.ctrlKey : e.metaKey)) return 0
  return paneSwitchOk(e.target) ? (e.key === 'ArrowRight' ? 1 : -1) : 0
}
/** Focus is in an owner's Browser tab (the webview element holds it while the page does): Chrome's meaning of a chord wins (shared/appChords.ts webMeaning). */
export const inWebTab = (t: EventTarget | null): boolean => closest(t, 'webview')
/** The key press as webMeaning reads it. */
export const keyInput = (e: KeyboardEvent) => ({ key: e.key, code: e.code, shift: e.shiftKey, meta: e.metaKey, control: e.ctrlKey, alt: e.altKey })
/** Entries Opt+Up/Down visits: the owner's own messages and agent replies, nothing else. */
export const isNavMessage = (b: EntryBody): boolean => (b.kind === 'user_message' ? b.initiator === 'user' && !b.from : b.kind === 'assistant_text' && !!b.text.trim())

export type RegionCtx = { zone: 'rail' | 'chat' | 'panel' | null; tabs: boolean }
export type RegionIntent = { t: 'move'; dir: 1 | -1 } | { t: 'tab'; dir: 1 | -1 } | { t: 'item'; to: 1 | -1 | 'first' | 'last' }
const NEVER = '.xterm, .cm-editor, [data-md-editor], .screen-frame, [role="slider"], [role="separator"]'

/**
 * Window-region keys (see lib/regions.ts). `ctx.zone`: where focus is (null = no regions here); `ctx.tabs`: focus is in the panel's own tab strip,
 * which switches tabs itself on plain Left/Right. Plain arrows and Cmd+Left/Right need a free target (not typing, or an empty field), except
 * Cmd+Left/Right, which is the Stage's tab switch (tabArrow), never a region move. Up/Down/Home/End move between items in the list and the panel only.
 */
export function regionKey(e: KeyLike, mac: boolean, ctx: RegionCtx, modal = false): RegionIntent | null {
  const k = e.key
  const horiz = k === 'ArrowLeft' || k === 'ArrowRight'
  if (modal || !ctx.zone || e.altKey || e.shiftKey || !(horiz || k === 'ArrowUp' || k === 'ArrowDown' || k === 'Home' || k === 'End')) return null
  const cmd = mac ? e.metaKey : e.ctrlKey
  if ((mac ? e.ctrlKey : e.metaKey) || closest(e.target, NEVER)) return null
  const typing = isTypingTarget(e.target)
  if (horiz) {
    const dir = k === 'ArrowRight' ? 1 : -1
    if (cmd) return null // tab switch (tabArrow), handled by the Stage
    if (ctx.zone === 'panel' && !ctx.tabs && paneSwitchOk(e.target) && !closest(e.target, OWNS_ARROWS)) return { t: 'tab', dir }
    if (closest(e.target, OWNS_ARROWS)) return null
    return paneSwitchOk(e.target) && !ctx.tabs ? { t: 'move', dir } : null
  }
  if (cmd || ctx.zone === 'chat' || typing) return null
  if (ctx.tabs) return k === 'ArrowDown' ? { t: 'item', to: 'first' } : null
  if (closest(e.target, OWNS_ARROWS)) return null
  return { t: 'item', to: k === 'Home' ? 'first' : k === 'End' ? 'last' : k === 'ArrowUp' ? -1 : 1 }
}

export type Action =
  | 'scroll-up' | 'scroll-down' | 'page-up' | 'page-down' | 'turn-prev' | 'turn-next' | 'list-next' | 'list-prev' | 'open' | 'back'
  | 'cheatsheet' | 'focus-composer' | 'focus-approval' | 'hide-rail' | 'files' | 'new-note' | 'agent-prev' | 'agent-next'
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
  if (mac && e.metaKey && e.ctrlKey && !e.altKey && !e.shiftKey && k.toLowerCase() === 's') return 'hide-rail' // ⌃⌘S: the macOS key for Show/Hide Sidebar (View menu)
  if (cmd) {
    if (wrong) return null
    if (k === '\\' && !e.altKey && !e.shiftKey) return 'hide-rail' // ⌘\ hides the sidebar; no editor binds it, so it works while typing
    if (inEditor(e)) return null
    if (e.altKey) return e.shiftKey ? null : k === 'ArrowUp' ? 'agent-prev' : k === 'ArrowDown' ? 'agent-next' : null
    const l = k.toLowerCase()
    if (e.shiftKey) return l === 'e' ? 'files' : l === 'n' ? 'new-note' : l === 'a' ? 'focus-approval' : null
    return l === 'l' ? 'focus-composer' : l === 'b' ? 'hide-rail' : null // ⌘B too: the editors above and the message-body box (it handles ⌘B first, defaultPrevented) keep bold
  }
  // Ctrl-<digit> jumps to a section on the Mac (off the Mac Ctrl-<digit> already picks an agent).
  if (mac && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && /^[1-9]$/.test(k) && Number(k) <= VIEWS.length) return `section:${Number(k)}`
  if (e.metaKey || e.ctrlKey) return null
  if (e.altKey && !e.shiftKey && (k === 'ArrowUp' || k === 'ArrowDown') && emptyComposer(e.target)) return k === 'ArrowUp' ? 'turn-prev' : 'turn-next'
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

/**
 * Message Opt+Up/Down goes to: -1 = scroll to top, `ids.length` = scroll to bottom. Steps from the last visited message
 * (`cur`) while it is still on screen, else from the reading line `at` (scrollTop + 16).
 */
export function msgStep(tops: number[], ids: string[], cur: string | null, curVisible: boolean, at: number, dir: 1 | -1): number {
  const ci = cur ? ids.indexOf(cur) : -1
  if (ci >= 0 && curVisible) return Math.min(ids.length, Math.max(-1, ci + dir))
  const i = turnIndex(tops, at, dir)
  return i < 0 && dir === 1 ? ids.length : i
}
