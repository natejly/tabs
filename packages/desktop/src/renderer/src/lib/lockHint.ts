// "Press Esc to exit" for the Browser tab: Electron draws no bubble for pointer lock or a page's fullscreen. State logic is pure so a test can load it.
export const LOCK_HINT_MS = 4000 // ponytail: Electron has no pointer-lock-ended signal for a webview, so the lock hint is timed like Chrome's bubble
export interface LockHint { fs: boolean; lock: boolean }
export type LockHintEvent = 'lock' | 'lock-end' | 'enter-fs' | 'leave-fs' | 'navigate'
export const hintOn = (s: LockHint): boolean => s.fs || s.lock
export function lockHintStep(s: LockHint, ev: LockHintEvent): LockHint {
  switch (ev) {
    case 'lock': return { ...s, lock: true }
    case 'lock-end': return { ...s, lock: false }
    case 'enter-fs': return { ...s, fs: true }
    case 'leave-fs': return { ...s, fs: false }
    case 'navigate': return { fs: false, lock: false }
  }
}
