import { useEffect, useState } from 'react'
import type { HostPressure, MachinePressure } from '@boathouse/protocol'
import { api } from '../api'
import { useViewActive } from '../components/KeepAlive'

export interface Diagnostics {
  pid: number
  processes: { pid: number; ppid: number; depth: number; cpu: number; rssMb: number; command: string }[]
  history: { t: number; cpu: number; rssMb: number; procs: number }[]
  logsDir: string
  failures: { latest: { ts: string; surface: string; msg: string }[]; common: { msg: string; n: number }[] }
}

/** How long a "Hide" lasts: until the trouble clears, an hour, or until tomorrow's first minute. */
export type HideFor = 'clears' | 'hour' | 'tomorrow'
/** Hidden notices by `machineId:kinds`; the value is when the hide ends (Infinity: until it clears). */
export type Hidden = Record<string, number>

export const issueKey = (m: MachinePressure): string => `${m.machineId}:${m.issues.map((i) => i.kind).sort().join('+')}`
export function hideUntil(how: HideFor, now = Date.now()): number {
  if (how === 'clears') return Infinity
  if (how === 'hour') return now + 3_600_000
  const t = new Date(now); t.setHours(24, 0, 0, 0)
  return t.getTime()
}
/** Machines whose trouble should show now. A hide covers exactly the set of troubles it was made for: a new kind of trouble shows again. */
export function visibleMachines(machines: MachinePressure[], hidden: Hidden, now = Date.now()): MachinePressure[] {
  return machines.filter((m) => m.issues.length > 0 && !((hidden[issueKey(m)] ?? 0) > now))
}
/** Drop hides whose trouble is gone (for "until it clears") or whose time has passed. */
export function pruneHidden(machines: MachinePressure[], hidden: Hidden, now = Date.now()): Hidden {
  const live = new Set(machines.filter((m) => m.issues.length).map(issueKey))
  return Object.fromEntries(Object.entries(hidden).filter(([k, until]) => until > now && live.has(k)))
}

let shared: { at: number; p: Promise<HostPressure> } | undefined
/** One request serves every component asking within 5 s (the sidebar, Details and the session list all read it). */
const fetchPressure = (): Promise<HostPressure> => { if (!shared || Date.now() - shared.at > 5000) shared = { at: Date.now(), p: api.hostPressure() }; return shared.p }

const KEY = 'tabs.hostPressure.hidden'
const read = (): Hidden => { try { return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Hidden).map(([k, v]) => [k, v === null ? Infinity : v])) } catch { return {} } }
const write = (h: Hidden): void => { try { localStorage.setItem(KEY, JSON.stringify(h, (_k, v) => (v === Infinity ? null : v))) } catch { /* private mode */ } }

/** The pressure of every computer, refreshed every 15 s while the view is showing. */
export function useHostPressure(): { data: HostPressure | null; hidden: Hidden; hide(m: MachinePressure, how: HideFor): void; refresh(): void } {
  const [data, setData] = useState<HostPressure | null>(null)
  const [hidden, setHidden] = useState<Hidden>(read)
  const [n, setN] = useState(0)
  const active = useViewActive()
  useEffect(() => {
    if (!active) return
    let live = true
    const load = () => { if (!document.hidden) fetchPressure().then((d) => { if (live) { setData(d); setHidden((h) => { const p = pruneHidden(d.machines, h); if (Object.keys(p).length !== Object.keys(h).length) write(p); return p }) } }).catch(() => {}) }
    load()
    const t = setInterval(load, 15_000)
    return () => { live = false; clearInterval(t) }
  }, [active, n])
  return { data, hidden, refresh: () => setN((x) => x + 1), hide: (m, how) => setHidden((h) => { const next = { ...h, [issueKey(m)]: hideUntil(how) }; write(next); return next }) }
}
