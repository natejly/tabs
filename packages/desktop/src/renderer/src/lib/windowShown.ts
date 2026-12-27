// Whether this window is on screen, as main reports it. Not `document.hidden`: that stays false in the app's windows even when they are minimized or hidden (main/windowShown.ts).
let shown = true
const back = new Set<() => void>()
if (typeof window !== 'undefined') window.desktop?.onWindowShown?.((on) => {
  const came = on && !shown
  shown = on
  if (came) for (const f of [...back]) f()
})

/** Runs `fn` now and every `ms` while the window is on screen, and at once when it comes back. Returns the stop. */
export function pollWhileShown(fn: () => void, ms: number): () => void {
  const tick = () => { if (shown) fn() }
  tick()
  const t = setInterval(tick, ms)
  back.add(tick)
  return () => { clearInterval(t); back.delete(tick) }
}
