import { useSyncExternalStore } from 'react'
import { FLOAT_KEY, parseFloat_, type FBox } from './floatGeometry'
import { isPage } from './browserTabs'
import { itemOf, stageDispatch, stageGet } from './stage'

/**
 * The floating preview: one browser tab shown as a mini player over the chat instead of in the Stage. `id` is the Stage item; `host` is the element
 * the tab's view is drawn into (set by components/FloatingPreview.tsx, read by the Stage's Item); `box` is where it was left (remembered across runs).
 */
interface Float { id: string | null; host: HTMLElement | null; box: FBox | null }
let state: Float = { id: null, host: null, box: (() => { try { return parseFloat_(localStorage.getItem(FLOAT_KEY)) } catch { return null } })() }
const subs = new Set<() => void>()
const set = (s: Float) => { state = s; subs.forEach((f) => f()) }

export const useFloat = (): Float => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => state)
export const floatId = (): string | null => state.id
export const setFloatHost = (host: HTMLElement | null): void => { if (state.host !== host) set({ ...state, host }) }
export function setFloatBox(box: FBox): void {
  set({ ...state, box })
  try { localStorage.setItem(FLOAT_KEY, JSON.stringify(box)) } catch { /* private mode */ }
}
/** Clears the float without touching the Stage (the tab was closed, or docked). */
export const unfloat = (): void => { if (state.id) set({ ...state, id: null, host: null }) }
/** Just marks `id` as the floating tab (a page a Bot opened while the setting is on: nothing in the Stage changes). */
export const floatOnly = (id: string): void => { if (state.id !== id) set({ ...state, id }) }
/** Floats a page tab. The Stage moves on to its next tab, or hides when this was the only one; one floating tab at a time (the next replaces it). */
export function floatTab(id: string): void {
  const s = stageGet(), item = itemOf(s, id)
  if (!item || !isPage(item)) return
  if (s.split?.ids.includes(id)) stageDispatch({ t: 'unsplit' })
  if (s.current === id && s.shown) {
    const next = s.mru.find((x) => x !== id && itemOf(s, x)?.botId === item.botId && x !== state.id)
    if (next) stageDispatch({ t: 'focus', id: next }); else stageDispatch({ t: 'hide' })
  }
  floatOnly(id) // after the Stage moved: while it still showed this tab the dock-back rule would undo the float
}
/** Back into the Stage as the front tab. */
export function dockFloat(): void { const id = state.id; unfloat(); if (id && itemOf(stageGet(), id)) stageDispatch({ t: 'focus', id }) }
