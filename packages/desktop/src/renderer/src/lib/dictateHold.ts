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
