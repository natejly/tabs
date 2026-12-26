import { useSyncExternalStore } from 'react'

/**
 * Pinned-site workspaces: each pinned site is its own full-window workspace (view 'site'), like a Bot is. This is the small store behind them:
 * which site is in front, which ones have been opened this run (a pin loads lazily, only when first opened) and when each was last in front (idle discard).
 */
let active: string | null = null
const loaded = new Map<string, number>() // pin id -> last time it was in front (ms), or the time it loaded
let ver = 0
const subs = new Set<() => void>()
const bump = (): void => { ver++; subs.forEach((f) => f()) }
const sub = (f: () => void): (() => void) => (subs.add(f), () => void subs.delete(f))

export const activeSite = (): string | null => active
export const isLoaded = (id: string): boolean => loaded.has(id)
export const loadedSites = (): string[] => [...loaded.keys()]
export const useWorkspaceState = (): { active: string | null; loaded: string[] } => {
  useSyncExternalStore(sub, () => ver)
  return { active, loaded: loadedSites() }
}
/** Load a pin's workspace in the background (Ask a Bot needs the page without showing it). */
export function loadSite(id: string, at = Date.now()): void { if (!loaded.has(id)) { loaded.set(id, at); bump() } }
/** Put a pin's workspace in front (the caller switches the view to 'site'). */
export function frontSite(id: string, at = Date.now()): void { loaded.set(id, at); active = id; bump() }
/** Stamp the front workspace as in use now (it is idle only once something else is in front). */
export function touchSite(id: string, at = Date.now()): void { if (loaded.has(id)) loaded.set(id, at) }
export function unloadSite(id: string): void { const had = loaded.delete(id); if (active === id) active = null; if (had || !active) bump() }
export const idleSince = (id: string): number | undefined => loaded.get(id)
/** Test hook. */
export const resetWorkspaces = (): void => { active = null; loaded.clear(); bump() }

/**
 * A pinned site shows no toolbar: it reads as an app, not a browser tab. ⌘L brings the bar (the cursor goes to the address), and this says whether it stays:
 * while the owner is in it (the address, one of its buttons, or one of its open menus). A page that went somewhere takes it away unless an address is being typed.
 */
export function barHeld(o: { on: boolean; focus: 'address' | 'control' | null; menuOpen: boolean; navigated?: boolean }): boolean {
  if (!o.on) return false
  if (o.navigated) return o.focus === 'address'
  return o.focus !== null || o.menuOpen
}

/** The Bot workspace last in front: where a link out of a pinned site opens as a normal tab. */
let lastBot: string | null = null
export const noteBot = (id: string | null | undefined): void => { if (id) lastBot = id }
export const lastBotId = (): string | null => lastBot

/** Like Chrome's tab discarding: a workspace that has been out of front this long is unloaded (it loads again from its last address when opened). */
export const DISCARD_MS = 30 * 60_000
/** Whether the idle sweep may discard a workspace: not in front, idle long enough, and never one with unsaved form input or playing audio. */
export function discardable(o: { id: string; active: string | null; idleMs: number; dirty: boolean; audible: boolean; limit?: number }): boolean {
  return o.id !== o.active && o.idleMs >= (o.limit ?? DISCARD_MS) && !o.dirty && !o.audible
}
/** Run in a page: true when a form field holds text the owner typed and has not submitted (a field that differs from its default, or an editable region with text). */
export const DIRTY_FORM_JS = `(() => {
  for (const el of document.querySelectorAll('input, textarea, select')) {
    if (el instanceof HTMLInputElement) {
      if (['hidden', 'submit', 'button', 'reset', 'image', 'file'].includes(el.type)) continue
      if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked !== el.defaultChecked) return true; continue }
      if (el.value !== el.defaultValue) return true
    } else if (el instanceof HTMLTextAreaElement) { if (el.value !== el.defaultValue) return true }
    else if (el instanceof HTMLSelectElement) { if ([...el.options].some((o) => o.selected !== o.defaultSelected)) return true }
  }
  for (const el of document.querySelectorAll('[contenteditable=""], [contenteditable="true"]')) if ((el.textContent || '').trim()) return true
  return false
})()`
