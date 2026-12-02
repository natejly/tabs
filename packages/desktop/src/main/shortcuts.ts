// Global-shortcut helpers and the microphone session rule (no electron imports) so they can be unit-tested with fakes.
import { permissionAllowed, type PermDetails } from './permissions'

const SHORTCUT_MAX = 64

// ---- accelerators ----
export const STOP_ALL_ACCELERATOR = 'CommandOrControl+Alt+Shift+.'
const MOD_ALIAS: Record<string, 'mod' | 'alt' | 'shift' | 'super'> = {
  cmd: 'mod', command: 'mod', ctrl: 'mod', control: 'mod', commandorcontrol: 'mod', cmdorctrl: 'mod',
  alt: 'alt', option: 'alt', shift: 'shift', super: 'super', meta: 'super',
}

/** Canonical form: sorted modifier set + case-folded key; null when there is no single key. */
export function normalizeAccelerator(accel: string): { mods: string[]; key: string } | null {
  const parts = accel.split('+').map((s) => s.trim())
  // a literal "+" key is written "Plus"; an empty part means malformed input.
  if (parts.length < 1 || parts.some((s) => !s)) return null
  const key = parts[parts.length - 1].toLowerCase()
  if (key in MOD_ALIAS) return null
  const mods = new Set<string>()
  for (const m of parts.slice(0, -1)) {
    const a = MOD_ALIAS[m.toLowerCase()]
    if (!a) return null
    mods.add(a)
  }
  return { mods: [...mods].sort(), key }
}

export function validateAccelerator(accel: string): { ok: true } | { error: string; ok: false } {
  if (typeof accel !== 'string' || accel.length > SHORTCUT_MAX) return { ok: false, error: 'Not a valid shortcut' }
  const n = normalizeAccelerator(accel)
  if (!n) return { ok: false, error: 'Not a valid shortcut' }
  // Shift alone still types the character, so it does not count.
  if (!n.mods.some((m) => m !== 'shift')) return { ok: false, error: 'Use at least one modifier such as Command, Option or Control' }
  const stop = normalizeAccelerator(STOP_ALL_ACCELERATOR)!
  if (n.key === stop.key && n.mods.join() === stop.mods.join()) return { ok: false, error: 'That shortcut is reserved for Stop all' }
  return { ok: true }
}

/** Minimal slice of Electron's globalShortcut. */
export interface ShortcutApi { register(accel: string, cb: () => void): boolean; unregister(accel: string): void }

/** Owns exactly one binding; never touches other registrations (no unregisterAll). */
export function createQuickShortcut(gs: ShortcutApi, onTrigger: () => void) {
  let current: string | null = null
  return {
    get current() { return current },
    register(accel: string): { ok: boolean; error?: string } {
      const v = validateAccelerator(accel)
      if (!v.ok) return { ok: false, error: v.error }
      if (accel === current) return { ok: true }
      let done = false
      try { done = gs.register(accel, onTrigger) } catch { done = false }
      if (!done) return { ok: false, error: 'in use' }
      if (current) gs.unregister(current)
      current = accel
      return { ok: true }
    },
    release(): void {
      if (current) gs.unregister(current)
      current = null
    },
  }
}

// ---- microphone permission ----
/**
 * The one shared session rule (permissions.ts: clipboard write, audio-only media, the app's own main frame, never canvas: frames
 * or remote content) plus: the microphone only for our own windows (main + quick entry), since file:// can't tell windows apart.
 */
export function mediaAllowed(permission: string, wcId: number | null | undefined, d: PermDetails | undefined, trustedIds: Iterable<number>, devUrl?: string): boolean {
  if (!permissionAllowed(permission, d, wcId != null, devUrl)) return false
  if (permission !== 'media') return true
  if (d!.mediaTypes && (d!.mediaTypes.length !== 1 || d!.mediaTypes[0] !== 'audio')) return false
  return [...trustedIds].includes(wcId!)
}
