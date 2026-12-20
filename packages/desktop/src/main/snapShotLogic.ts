// SnapShots logic with no electron import, so it is unit-tested with fakes.
import { DEFAULT_SNAPSHOT_SETTINGS, type SnapShotSettings } from '@boathouse/protocol'
import { validateAccelerator } from './shortcuts'

export const MAX_W = 2560
export const MAX_H = 1600
const SOUNDS = ['off', 'pop', 'shutter']

/** One window from `boathouse-snap windows` (front to back). */
export interface SnapWindow { id: number; pid: number; app: string; title: string; bundlePath: string; x: number; y: number; w: number; h: number }

/** The frontmost window that is not ours: the one the owner was looking at when they pressed the shortcut. */
export const pickWindow = (list: SnapWindow[], ownPids: Set<number>): SnapWindow | undefined => list.find((w) => !ownPids.has(w.pid))

/** Largest size inside MAX_W x MAX_H that keeps the aspect ratio; never scales up. */
export function fitSize(w: number, h: number): { width: number; height: number } {
  const k = Math.min(1, MAX_W / w, MAX_H / h)
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) }
}

/** Stored values that are not valid fall back to the defaults, key by key. */
export function snapShotWithDefaults(raw: unknown): SnapShotSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SNAPSHOT_SETTINGS
  return {
    enabled: r.enabled === true,
    shortcut: typeof r.shortcut === 'string' && validateAccelerator(r.shortcut).ok ? r.shortcut.trim() : d.shortcut,
    includeText: r.includeText === true,
    sound: typeof r.sound === 'string' && SOUNDS.includes(r.sound) ? (r.sound as SnapShotSettings['sound']) : d.sound,
    flash: typeof r.flash === 'boolean' ? r.flash : d.flash,
    animation: typeof r.animation === 'boolean' ? r.animation : d.animation,
  }
}

export function validateSnapShotPatch(p: unknown): { patch: Partial<SnapShotSettings> } | { error: string } {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { error: 'Invalid settings' }
  const patch: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined) continue
    if (k === 'shortcut') {
      if (typeof v !== 'string') return { error: 'Invalid shortcut' }
      const r = validateAccelerator(v)
      if (!r.ok) return { error: r.error }
      patch[k] = v.trim()
    } else if (k === 'sound') {
      if (typeof v !== 'string' || !SOUNDS.includes(v)) return { error: 'Invalid sound' }
      patch[k] = v
    } else if (k === 'enabled' || k === 'includeText' || k === 'flash' || k === 'animation') {
      if (typeof v !== 'boolean') return { error: 'Invalid value' }
      patch[k] = v
    } else return { error: `Unknown setting ${k}` }
  }
  return { patch: patch as Partial<SnapShotSettings> }
}

/** Runs jobs one at a time. A trigger that arrives while one is running waits (up to `max` waiting; more are dropped) and runs after it. */
export function createCaptureQueue(run: () => Promise<void>, max = 3) {
  let busy = false
  let waiting = 0
  const drain = async (): Promise<void> => {
    busy = true
    try { await run() } catch { /* run reports its own errors */ }
    if (waiting > 0) { waiting--; return drain() }
    busy = false
  }
  return { trigger(): void { if (!busy) void drain(); else if (waiting < max) waiting++ }, get busy() { return busy } }
}

/** What the helper printed, capped at the same limits the helper uses (10,000 nodes ~ 32,000 characters). */
export const capText = (out: string, max = 32_000): string => (out.length > max ? out.slice(0, max) : out).trim()

/** The drag-helper's pseudo-URLs: only these two actions exist. */
export const helperAction = (url: string): 'drag' | 'reveal' | null => (url === 'tabs-helper://drag' ? 'drag' : url === 'tabs-helper://reveal' ? 'reveal' : null)

/** The helper window sits just under the Settings window, centred; flush to the screen bottom when there is no room. */
export function helperBounds(settings: { x: number; y: number; width: number; height: number } | null, work: { x: number; y: number; width: number; height: number }, size = { width: 340, height: 92 }): { x: number; y: number; width: number; height: number } {
  if (!settings) return { x: Math.round(work.x + (work.width - size.width) / 2), y: Math.round(work.y + work.height - size.height - 24), ...size }
  const x = Math.round(settings.x + (settings.width - size.width) / 2)
  const below = settings.y + settings.height + 8
  const y = below + size.height <= work.y + work.height ? below : work.y + work.height - size.height - 8
  return { x: Math.min(Math.max(x, work.x), work.x + work.width - size.width), y, ...size }
}
