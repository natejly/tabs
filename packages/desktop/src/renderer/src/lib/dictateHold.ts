/** Hold-to-dictate: recording starts after `delay` ms of holding; any other key while held cancels (Fn+arrow etc.). */
export function createDictateHold(d: { delay?: number; start: () => void; stop: () => void; cancel: () => void; setTimer?: typeof setTimeout; clearTimer?: typeof clearTimeout }) {
  const set = d.setTimer ?? setTimeout, clear = d.clearTimer ?? clearTimeout
  let held = false, recording = false, dead = false
  let t: ReturnType<typeof setTimeout> | null = null
  return {
    down() {
      if (held) return
      held = true; dead = false
      t = set(() => { t = null; if (held && !dead) { recording = true; d.start() } }, d.delay ?? 200)
    },
    key() { // another key pressed
      if (!held || dead) return
      dead = true
      if (t) { clear(t); t = null }
      if (recording) { recording = false; d.cancel() }
    },
    up() {
      if (!held) return
      held = false
      if (t) { clear(t); t = null }
      if (recording) { recording = false; d.stop() }
    },
  }
}

/** Settings copy for the composer dictation keys (same keys as dictateShortcut). */
export const dictateLabel = (mac: boolean) => `${mac ? '⌘D' : 'Ctrl+D'} in the composer · Esc cancels`

/** ⌘D (Ctrl+D off the Mac) toggles composer dictation; Esc cancels while recording. */
export function dictateShortcut(e: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean }, mac: boolean, recording: boolean): 'toggle' | 'cancel' | null {
  if (e.key.toLowerCase() === 'd' && !e.altKey && !e.shiftKey && !e.repeat && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return 'toggle'
  if (recording && e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return 'cancel'
  return null
}
