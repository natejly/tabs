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
