import type { BotTab } from './nav'

/** A request to open a Bot's settings: they are the lower half of its Details tab, so the opener leaves the tab and where to land here. */
export type SettingsAim = { tab?: BotTab; n: number }

let pending: (SettingsAim & { botId: string }) | null = null
let seq = 0
const subs = new Set<() => void>()

export function aimSettings(botId: string, o: { tab?: BotTab } = {}): void {
  pending = { botId, ...o, n: ++seq }
  subs.forEach((f) => f())
}
/** The waiting request for this Bot, once. */
export function takeAim(botId: string): SettingsAim | null {
  if (pending?.botId !== botId) return null
  const a = pending
  pending = null
  return a
}
/** Puts `el` at the top of its panel and keeps it there while the rest is still loading (four seconds at most), until the owner scrolls, clicks or types. Returns the stop. */
export function landOn(el: HTMLElement, panel: HTMLElement): () => void {
  const end = performance.now() + 4000, taps = ['wheel', 'pointerdown', 'keydown'] as const
  let was = '', raf = 0
  const tick = () => {
    const now = `${el.offsetTop} ${panel.scrollHeight}`
    // Only when something moved: a panel that has settled is left alone. Not scrollIntoView: while the panel slides in, that scrolls the whole window sideways too.
    if (now !== was) { was = now; panel.scrollTop += el.getBoundingClientRect().top - panel.getBoundingClientRect().top }
    if (performance.now() < end) raf = requestAnimationFrame(tick)
    else stop()
  }
  const stop = () => { cancelAnimationFrame(raf); for (const k of taps) window.removeEventListener(k, stop, true) }
  for (const k of taps) window.addEventListener(k, stop, { capture: true, passive: true })
  tick()
  return stop
}
export function onAim(f: () => void): () => void {
  subs.add(f)
  return () => { subs.delete(f) }
}
