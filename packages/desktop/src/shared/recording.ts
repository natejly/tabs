// Pure helpers of the tab screen recorder (renderer lib/tabRecorder.ts and main/webRecording.ts). No Electron, no DOM.

/** The recorder stops itself at this size: a recording is assembled in memory and handed to the main process in one message, so this is what that can carry (about half an hour at 4 Mbit/s), not a policy. */
export const REC_MAX_BYTES = 1024 ** 3
/** Newest first: MP4 (H.264) where the browser can write it, else WebM. */
export const REC_MIMES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'] as const
export const recMime = (supported: (m: string) => boolean): { mime: string; ext: 'mp4' | 'webm' } | null => {
  const m = REC_MIMES.find(supported)
  return m ? { mime: m, ext: m.startsWith('video/mp4') ? 'mp4' : 'webm' } : null
}

/** A key as the overlay shows it, or null for a key that is not worth a chip (a bare modifier). Printable keys show as typed; with ⌘/Ctrl/Alt they show as a shortcut. */
export function keyLabel(key: string, mods: { meta?: boolean; control?: boolean; alt?: boolean; shift?: boolean }): string | null {
  if (['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Fn'].includes(key)) return null
  const names: Record<string, string> = { Enter: '↩', Escape: 'Esc', Backspace: '⌫', Delete: '⌦', Tab: '⇥', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ' ': 'Space' }
  const k = names[key] ?? (key.length === 1 ? key.toUpperCase() : key)
  const m = `${mods.control ? '⌃' : ''}${mods.alt ? '⌥' : ''}${mods.shift && (mods.meta || mods.control || mods.alt || key.length > 1) ? '⇧' : ''}${mods.meta ? '⌘' : ''}`
  return m + k
}

/** The cursor between two points `t` (0 to 1) into a glide: ease in and out. */
export function glide(from: { x: number; y: number }, to: { x: number; y: number }, t: number): { x: number; y: number } {
  const c = Math.min(1, Math.max(0, t)), e = c < 0.5 ? 2 * c * c : 1 - (-2 * c + 2) ** 2 / 2
  return { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e }
}

/** The ext main accepts for a saved recording, or null. */
export const recExt = (ext: unknown): 'mp4' | 'webm' | null => (ext === 'mp4' || ext === 'webm' ? ext : null)
