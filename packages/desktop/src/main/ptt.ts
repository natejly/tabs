// stdin must be a pipe we never write: the helper's EOF watcher is how it learns we died (even by SIGKILL).
export const PTT_STDIO: ['pipe', 'ignore', 'pipe'] = ['pipe', 'ignore', 'pipe']

export type PttLine = 'ready' | 'down' | 'up' | 'need-input'

export function parsePttLine(line: string): PttLine | null {
  const s = line.trim()
  if (s === 'READY') return 'ready'
  if (s === 'DOWN') return 'down'
  if (s === 'UP') return 'up'
  if (s === 'NEED_INPUT' || s.startsWith('ERR')) return 'need-input'
  return null
}

/** fn hold when the helper can see it. Otherwise the fallback shortcut toggles: press records, press again sends. */
export function createPttController(d: {
  onPhase: (p: 'down' | 'up') => void
  register: (accel: string) => boolean
  unregister: (accel: string) => void
}) {
  let mode: 'fn' | 'shortcut' = 'shortcut'
  let held = false
  let bound: string | null = null
  const unbind = () => { if (bound) d.unregister(bound); bound = null }
  const bind = (accel: string) => {
    if (bound === accel) return true
    unbind()
    if (!d.register(accel)) return false
    bound = accel
    return true
  }
  return {
    mode: () => mode,
    bound: () => bound,
    line(raw: string) {
      const k = parsePttLine(raw)
      if (!k) return
      if (k === 'ready') { mode = 'fn'; held = false; unbind() }
      if (k === 'need-input') mode = 'shortcut'
      if (k === 'down' && !held) { held = true; d.onPhase('down') }
      if (k === 'up' && held) { held = false; d.onPhase('up') }
    },
    armShortcut(accel: string) {
      mode = 'shortcut'
      return bind(accel)
    },
    shortcutFired() {
      held = !held
      d.onPhase(held ? 'down' : 'up')
    },
    stop() { unbind(); held = false },
  }
}
