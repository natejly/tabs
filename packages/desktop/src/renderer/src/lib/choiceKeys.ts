/** Number keys answer the newest open choice card (1 picks the first option). Not while typing, not with a modifier, not past the list. */
export function choiceIndex(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; isComposing?: boolean }, count: number, typing: boolean): number | null {
  if (typing || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return null
  if (!/^[1-9]$/.test(e.key)) return null
  const i = Number(e.key) - 1
  return i < count ? i : null
}

/** The newest of `els` the owner can see: a kept-alive chat, or the whole chat view behind Settings, sits in a `[hidden]` wrapper and must not answer a window-level key. Nor does a card folding away (`[inert]`): the one under it is next. */
export const lastShown = <T extends { closest(sel: string): unknown }>(els: Iterable<T>): T | undefined => {
  let last: T | undefined
  for (const e of els) if (!e.closest('[hidden]') && !e.closest('[inert]')) last = e
  return last
}

/** Focus is in a field (input, textarea, select or contenteditable): its keys are text, not shortcuts. */
export const isTyping = (el: Element | null): boolean =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable)

/** ⌘↵ (Ctrl+Enter off the Mac) approves the focused or waiting card. Never with the other platform's modifier (Super+Enter is not it). */
export const isApproveKey = (e: { key: string; metaKey: boolean; ctrlKey: boolean }, mac: boolean): boolean =>
  e.key === 'Enter' && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)

/** How an Enter in the message box sends: the platform's ⌘/Ctrl sends now (with Alt: as a separate request); the other platform's modifier is not it (Ctrl+Enter on a Mac is a plain Enter). */
export const enterSend = (e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, mac: boolean, devMode: boolean): 'parallel' | 'now' | 'queue' | 'steer' =>
  isApproveKey(e, mac) ? (e.altKey ? 'parallel' : 'now') : devMode && e.altKey ? 'queue' : 'steer'
