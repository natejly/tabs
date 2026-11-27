import type { RecoveryItem } from '@boathouse/protocol'
import { useEffect, useSyncExternalStore } from 'react'
import { api } from '../api'

export type { RecoveryItem }
export type RecoveryKind = RecoveryItem['kind']
export type AutoResume = 'ask' | 'auto'
export interface RecoveryState { items: RecoveryItem[]; autoResume: AutoResume }
export interface ResumeResult { id: string; ok: boolean; error?: string }

export const KIND_LABEL: Record<RecoveryKind, string> = { 'claude-code': 'Claude Code', turn: 'Bot turn', worker: 'Background worker', task: 'Task', routine: 'Routine' }

/** Only items still waiting on the owner; the server may keep finished rows around. */
export const pending = (items: RecoveryItem[]): RecoveryItem[] => items.filter((i) => i.status === 'interrupted')
/** Banner shows when something is pending and the owner has not said "Later" this launch. */
export const bannerVisible = (items: RecoveryItem[], later: boolean): boolean => !later && pending(items).length > 0
/** Rows leave the list once acted on; failed ones stay (with their error). */
export const without = (items: RecoveryItem[], ids: Iterable<string>): RecoveryItem[] => { const s = new Set(ids); return items.filter((i) => !s.has(i.id)) }
export const bannerText = (n: number): string => `${n} ${n === 1 ? 'item was' : 'items were'} interrupted.`

// One shared copy so the banner, the Routines page and the tab badge never disagree.
let state: RecoveryState = { items: [], autoResume: 'auto' }
let later = false // per launch: a reload/restart clears it
const subs = new Set<() => void>()
const set = (s: RecoveryState) => { state = s; subs.forEach((f) => f()) }

export async function refreshRecovery(): Promise<void> {
  try { set(await api.recovery()) } catch { /* old server or offline: stay hidden */ }
}
export const resumeItem = async (id: string) => { await api.recoveryResume(id); set({ ...state, items: without(state.items, [id]) }) }
export const dismissItem = async (id: string) => { await api.recoveryDismiss(id); set({ ...state, items: without(state.items, [id]) }) }
export async function resumeAll(): Promise<ResumeResult[]> {
  const { results } = await api.recoveryResumeAll()
  set({ ...state, items: without(state.items, results.filter((r) => r.ok).map((r) => r.id)) })
  return results
}
export async function setAutoResume(autoResume: AutoResume): Promise<void> {
  await api.recoverySettings({ autoResume })
  set({ ...state, autoResume })
}
export const snoozeBanner = () => { later = true; subs.forEach((f) => f()) }

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const snap = () => state
const laterSnap = () => later

/** Live state; refetches on mount, window focus and every 30 s while anything is subscribed. */
export function useRecovery(): RecoveryState & { later: boolean } {
  const s = useSyncExternalStore(subscribe, snap)
  const l = useSyncExternalStore(subscribe, laterSnap)
  useEffect(() => {
    void refreshRecovery()
    const go = () => void refreshRecovery()
    const t = setInterval(go, 30_000)
    window.addEventListener('focus', go)
    return () => { clearInterval(t); window.removeEventListener('focus', go) }
  }, [])
  return { ...s, later: l }
}
