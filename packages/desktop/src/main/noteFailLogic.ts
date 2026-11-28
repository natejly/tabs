/** Electron 42+ on macOS shows notifications through UNNotification, which needs a code-signed app: an unsigned build emits `failed` instead of showing anything.
 * Never lose the ping: fall back to what works unsigned (the notch pill, the dock bounce; the dock badge already counts pending approvals). */
export interface NoteFailDeps {
  flash(text: string, ms: number): boolean
  bounce(kind: 'critical' | 'informational'): void
}
export interface NoteInfo { title: string; body: string; approval?: boolean }

export function noteFailed(d: NoteFailDeps, info: NoteInfo): void {
  d.flash(`${info.title}: ${info.body}`.slice(0, 140), 6000)
  d.bounce(info.approval ? 'critical' : 'informational')
}

/** Hooks the fallback onto a Notification (anything with `on('failed')`). `onFail` runs first (e.g. forget that notifications are on). */
export function guardNote<N extends { on(ev: 'failed', f: (...a: unknown[]) => void): unknown }>(n: N, d: NoteFailDeps, info: NoteInfo, onFail?: () => void): N {
  n.on('failed', () => { onFail?.(); noteFailed(d, info) })
  return n
}
