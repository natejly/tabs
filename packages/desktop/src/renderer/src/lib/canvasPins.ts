import { useSyncExternalStore } from 'react'
import { parsePins, type PointPin } from './canvasPoint'

// Notes not sent yet, per canvas: kept across restarts, and shared by the chat card and the tab showing the same canvas.
const key = (canvasId: string) => `boathouse.canvasNotes.${canvasId}`
const cache = new Map<string, PointPin[]>()
const subs = new Set<() => void>()
const NONE: PointPin[] = []

export function loadPins(canvasId: string): PointPin[] {
  let v = cache.get(canvasId)
  if (!v) {
    try { v = parsePins(JSON.parse(localStorage.getItem(key(canvasId)) ?? '[]')) } catch { v = NONE }
    cache.set(canvasId, v)
  }
  return v
}
export function savePins(canvasId: string, pins: PointPin[]): void {
  cache.set(canvasId, pins)
  try { if (pins.length) localStorage.setItem(key(canvasId), JSON.stringify(pins)); else localStorage.removeItem(key(canvasId)) } catch { /* storage full or blocked: they last as long as the window */ }
  for (const f of subs) f()
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useCanvasPins = (canvasId: string): PointPin[] => useSyncExternalStore(subscribe, () => loadPins(canvasId), () => NONE)

// A card too small for the popover opens the tab instead, which starts in point mode.
let wanted: { id: string; until: number } | null = null
export const requestPointMode = (canvasId: string): void => { wanted = { id: canvasId, until: Date.now() + 5000 } }
export function takePointRequest(canvasId: string): boolean {
  if (wanted?.id !== canvasId || Date.now() > wanted.until) return false
  wanted = null
  return true
}
