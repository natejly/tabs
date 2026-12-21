/** On-device phrase "Hey Tabby"; "Hey Boathouse" stays as a legacy alias. native/wake/main.swift mirrors this list. */
export function heardWake(text: string): boolean {
  const n = text.toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim()
  return /(?:^|\s)hey (?:tabby|boathouse|boat house)(?:\s|$)/.test(n)
}

export type WakeLine =
  | { kind: 'wake' }
  | { kind: 'armed' }
  | { kind: 'need'; why: 'mic' | 'speech' | 'ondevice' }
  | { kind: 'stats'; cpu: number; rss: number }

export function parseWakeLine(line: string): WakeLine | null {
  const s = line.trim()
  if (s === 'WAKE') return { kind: 'wake' }
  if (s === 'ARMED') return { kind: 'armed' }
  if (s === 'NEED_MIC') return { kind: 'need', why: 'mic' }
  if (s === 'NEED_SPEECH') return { kind: 'need', why: 'speech' }
  if (s === 'NEED_ONDEVICE') return { kind: 'need', why: 'ondevice' }
  const m = /^STATS cpu=([\d.]+) rss=(\d+)$/.exec(s)
  if (m) return { kind: 'stats', cpu: Number(m[1]), rss: Number(m[2]) }
  return null
}

/**
 * The wake listener runs only when the owner wants it AND the Mac is not locked, asleep or halted by Stop all. A wake heard while blocked is dropped (`heard()` is false),
 * even in the moment before the helper is stopped, so a phrase said at a locked Mac never opens a call.
 */
export function createWakeGuard(d: { start(): void; stop(): void }) {
  let wanted = false, blocked = false, running = false
  const sync = () => { const go = wanted && !blocked; if (go && !running) { running = true; d.start() } else if (!go && running) { running = false; d.stop() } }
  return {
    want(on: boolean) { wanted = on; sync() },
    block(on: boolean) { blocked = on; sync() },
    heard: () => wanted && !blocked,
  }
}
