import type { BotTab } from './nav'

/** A request to open a Bot's settings: they are the lower half of its Details tab, so the opener leaves the tab and where to land here. */
export type SettingsAim = { tab?: BotTab; more?: boolean; n: number }

let pending: (SettingsAim & { botId: string }) | null = null
let seq = 0
const subs = new Set<() => void>()

export function aimSettings(botId: string, o: { tab?: BotTab; more?: boolean } = {}): void {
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
export function onAim(f: () => void): () => void {
  subs.add(f)
  return () => { subs.delete(f) }
}
