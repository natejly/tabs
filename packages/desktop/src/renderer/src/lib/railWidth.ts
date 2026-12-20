import { useSyncExternalStore } from 'react'

/** The sidebar's dragged width, per Liquid Glass mode (the classic rail and the glass sidebar have different defaults). Per computer, in localStorage. */
export const RAIL_MAX = 480
/** Dragging this far under the minimum hides the sidebar, as T3 does. */
export const RAIL_HIDE_SLACK = 48
const KEY = (glass: boolean) => `boathouse.railW.${glass ? 'glass' : 'classic'}`
export const railMin = (glass: boolean): number => (glass ? 220 : 76)
export const railMax = (glass: boolean): number => (glass ? RAIL_MAX : 240)

export const clampRail = (n: number, glass: boolean): number => Math.round(Math.min(railMax(glass), Math.max(railMin(glass), n)))

/** One pointer move: the new width, or `hide` once the edge is dragged past the minimum by RAIL_HIDE_SLACK. */
export function dragRail(startW: number, dx: number, glass: boolean): { hide: boolean; width: number } {
  const raw = startW + dx
  return { hide: raw < railMin(glass) - RAIL_HIDE_SLACK, width: clampRail(raw, glass) }
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export function loadRailWidth(glass: boolean, st?: Store): number | null {
  try {
    const raw = (st ?? localStorage).getItem(KEY(glass))
    const n = raw === null ? NaN : Number(raw)
    return Number.isFinite(n) ? clampRail(n, glass) : null
  } catch { return null }
}
export function saveRailWidth(glass: boolean, w: number | null, st?: Store): void {
  try { const s = st ?? localStorage; if (w === null) s.removeItem(KEY(glass)); else s.setItem(KEY(glass), String(clampRail(w, glass))) } catch { /* private mode */ }
}

const subs = new Set<() => void>()
/** Paint the width on <html>: --rail-w sizes the sidebar and --rail-live-w shifts the window row and the main panel. null drops back to the stylesheet default. */
export function applyRailWidth(w: number | null): void {
  const s = document.documentElement.style
  if (w === null) { s.removeProperty('--rail-w'); s.removeProperty('--rail-live-w') } else { s.setProperty('--rail-w', `${w}px`); s.setProperty('--rail-live-w', `${w}px`) }
  subs.forEach((f) => f())
}
export const currentRailWidth = (): number | null => {
  const v = parseFloat(document.documentElement.style.getPropertyValue('--rail-w'))
  return Number.isFinite(v) ? v : null
}
export const useRailWidth = (): number | null => useSyncExternalStore((cb) => (subs.add(cb), () => { subs.delete(cb) }), currentRailWidth)
