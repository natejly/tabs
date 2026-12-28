import { useEffect, useSyncExternalStore } from 'react'
import { engineLabel, type CodeSession } from '@tabs/protocol'
import { req } from '../api'
import { useDesktopPlugins } from './useDesktopPlugins'
import { terminalsApi, type CodingTerminal } from '../plugins/coding/api'

/** One row of the Computer tab's session list: a Claude Code run or a terminal session. */
export interface SessionRow { id: string; kind: 'code' | 'terminal'; title: string; /** The coding engine's name when it is not Claude Code. */ engine?: string; live: boolean; /** queued, running, waiting, idle, stopped, failed (terminals: running or ended). */ state: string; step?: string; files: number; at: number }

export const rowOfCode = (s: CodeSession): SessionRow => ({ id: s.id, kind: 'code', title: s.title || s.prompt.slice(0, 60) || engineLabel(s), ...(s.engine && s.engine !== 'claude-code' ? { engine: engineLabel(s) } : {}), live: s.live, state: s.state, ...(s.step ? { step: s.step } : {}), files: s.files.length, at: s.startedAt ?? s.createdAt })
export const rowOfTerminal = (t: CodingTerminal): SessionRow => ({ id: t.id, kind: 'terminal', title: `${t.cli} · ${t.title}`, live: t.live, state: t.live ? 'running' : 'ended', files: 0, at: t.startedAt })
/** Running ones first, then newest first. */
export const sortSessions = (rows: readonly SessionRow[]): SessionRow[] => [...rows].sort((a, b) => Number(b.live) - Number(a.live) || b.at - a.at)
/** Terminal sessions that are not already a Claude Code run's own terminal (a run lists once). */
export const sessionRows = (code: readonly CodeSession[], terms: readonly CodingTerminal[], agentId: string): SessionRow[] => {
  const ids = new Set(code.map((c) => c.id))
  return sortSessions([...code.filter((c) => c.agentId === agentId).map(rowOfCode), ...terms.filter((t) => t.agentId === agentId && !ids.has(t.id)).map(rowOfTerminal)])
}

/** Sessions doing something now, whatever the engine: running, queued or waiting on the owner. One that is idle between turns is not "running". */
export const activeSessions = (rows: readonly SessionRow[]): SessionRow[] => rows.filter((r) => r.kind === 'code' && r.live && (r.state === 'running' || r.state === 'queued' || r.state === 'waiting'))

// One poll per Bot while something shows the list or the rail asks whether the Computer tab has anything.
const lists = new Map<string, SessionRow[]>()
const subs = new Map<string, Set<() => void>>()
const timers = new Map<string, ReturnType<typeof setInterval>>()
const EMPTY: SessionRow[] = []
const refs = new Map<string, number>()
const load = (agentId: string): void => {
  // A failed fetch keeps the old list: an outage must not blank the Coding list or the active count.
  void Promise.all([req<CodeSession[]>('GET', '/api/claude-code/sessions?light=1'), terminalsApi.list(agentId)]).then(([c, t]) => {
    const next = sessionRows(c, t, agentId), prev = lists.get(agentId)
    if (!prev || JSON.stringify(prev) !== JSON.stringify(next)) { lists.set(agentId, next); subs.get(agentId)?.forEach((f) => f()) }
  }, () => {})
}
/** The Bot's coding and terminal sessions (empty when the plugins are off). `watch` false: no polling. */
export function useCodingSessions(agentId: string | null | undefined, watch = true): readonly SessionRow[] {
  const on = useDesktopPlugins().enabled.includes('coding') // off: the route is gone (404 on every poll), so stop and show nothing
  useEffect(() => {
    if (!on) { timers.forEach(clearInterval); timers.clear(); refs.clear(); return }
    if (!agentId || !watch) return
    refs.set(agentId, (refs.get(agentId) ?? 0) + 1)
    if (!timers.has(agentId)) { load(agentId); timers.set(agentId, setInterval(() => load(agentId), 4000)) }
    return () => { // ref-counted: the last watcher out stops the Bot's poll
      const n = (refs.get(agentId) ?? 1) - 1
      if (n > 0) { refs.set(agentId, n); return }
      refs.delete(agentId); clearInterval(timers.get(agentId)); timers.delete(agentId)
    }
  }, [agentId, watch, on])
  return useSyncExternalStore((f) => { if (!agentId) return () => {}; (subs.get(agentId) ?? subs.set(agentId, new Set()).get(agentId)!).add(f); return () => void subs.get(agentId)?.delete(f) }, () => (agentId && on ? lists.get(agentId) ?? EMPTY : EMPTY))
}
