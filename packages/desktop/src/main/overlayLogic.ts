import { DEFAULT_OVERLAY_SETTINGS, type OverlaySettings, type OverlayShortcutKey } from '@boathouse/protocol'
import { validateAccelerator } from './shortcuts'

type Rect = { x: number; y: number; width: number; height: number }
export const OVERLAY_KEYS: OverlayShortcutKey[] = ['toggle', 'say', 'screen']

/** Bottom-right of the work area; a window larger than the area is pinned to its top-left. */
export const overlayBounds = (wa: Rect, size: { width: number; height: number }, margin = 24): Rect => ({
  x: Math.max(wa.x, wa.x + wa.width - size.width - margin),
  y: Math.max(wa.y, wa.y + wa.height - size.height - margin),
  ...size,
})

/** Content protection follows the opt-in setting exactly (default off). */
export const protectionFor = (s: Pick<OverlaySettings, 'hideFromShare'>): boolean => s.hideFromShare === true

/** New size with the current bottom-right corner fixed. */
export const keepBottomRight = (cur: Rect, size: { width: number; height: number }): Rect => ({
  x: cur.x + cur.width - size.width, y: cur.y + cur.height - size.height, ...size,
})

/** Valid string accelerators only; bad stored values fall back per key. */
export function overlayWithDefaults(raw: unknown): OverlaySettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out = { ...DEFAULT_OVERLAY_SETTINGS }
  for (const k of OVERLAY_KEYS) if (typeof r[k] === 'string' && validateAccelerator(r[k] as string).ok) out[k] = (r[k] as string).trim()
  out.hideFromShare = r.hideFromShare === true
  return out
}

export function validateOverlayPatch(p: unknown): { patch: Partial<OverlaySettings> } | { error: string } {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { error: 'Invalid settings' }
  const patch: Partial<OverlaySettings> = {}
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined) continue
    if (k === 'hideFromShare') {
      if (typeof v !== 'boolean') return { error: 'Invalid value' }
      patch.hideFromShare = v
      continue
    }
    if (!(OVERLAY_KEYS as string[]).includes(k)) return { error: `Unknown setting ${k}` }
    if (typeof v !== 'string') return { error: 'Invalid shortcut' }
    const r = validateAccelerator(v)
    if (!r.ok) return { error: r.error }
    patch[k as OverlayShortcutKey] = v.trim()
  }
  return { patch }
}
