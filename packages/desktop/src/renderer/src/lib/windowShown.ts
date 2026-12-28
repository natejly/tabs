/** Can anyone see this window? The page is visible, and the main process has not said the window is hidden or minimised (`document.hidden` alone stays false for those: main/windowShown.ts). Gate polling on it. */
export const windowShown = (): boolean => !document.hidden && window.desktop?.windowShown?.() !== false

/** Calls `cb` whenever that may have changed. Returns the cleanup. */
export function onWindowShown(cb: () => void): () => void {
  document.addEventListener('visibilitychange', cb)
  const off = window.desktop?.onWindowShown?.(cb)
  return () => { document.removeEventListener('visibilitychange', cb); off?.() }
}

/** Runs `fn` now and every `ms` while the window can be seen, and at once when it comes back. Returns the stop. */
export function pollWhileShown(fn: () => void, ms: number): () => void {
  let seen = windowShown()
  if (seen) fn()
  const t = setInterval(() => { if (windowShown()) fn() }, ms)
  const off = onWindowShown(() => { const was = seen; seen = windowShown(); if (seen && !was) fn() })
  return () => { clearInterval(t); off() }
}
