import { req } from '../../api'

export type Autonomy = 'report' | 'workspace' | 'full'
export interface HostChoice { id: string; label: string; online: boolean; server: boolean; alwaysOn: boolean; canHost: boolean; reason?: string }
export interface ProcView { id: string; pid: number; command: string; startedAt: number; status: string; bg: boolean; tail?: string }
export interface ComputerInfo {
  settings: { autonomy: Autonomy; dailyUsd: number; dailyMinutes: number; quotaMb: number; dailySummary: boolean; paused?: { reason: 'usd' | 'minutes' | 'disk' } }
  status: { home: string; isolation: 'sandbox' | 'policy'; diskMb: number; quotaMb: number; minutesToday: number; dailyMinutes: number; spentUsd: number; processes: ProcView[]; pending: number }
  levels: Record<Autonomy, { label: string; says: string }>
  hosts: HostChoice[]
  hostId: string
  hostLabel: string
  actions: { id: string; title: string; why: string; command: string; risk: string; tainted: boolean; status: string; createdAt: number; result?: string }[]
  log: { id: string; at: number; kind: string; text: string; notable: boolean }[]
}
export const loadComputer = (id: string) => req<ComputerInfo>('GET', `/api/botcomputer/${encodeURIComponent(id)}`)
export const saveComputer = (id: string, patch: Record<string, unknown>) => req<unknown>('PUT', `/api/botcomputer/${encodeURIComponent(id)}/settings`, patch)
export const stopAllProcs = (id: string) => req<{ stopped: number }>('POST', `/api/botcomputer/${encodeURIComponent(id)}/stop-all`, {})
export const wipeComputer = (id: string) => req<unknown>('POST', `/api/botcomputer/${encodeURIComponent(id)}/wipe`, { confirm: 'wipe' })
export const postDigestNow = (id: string) => req<{ posted: boolean }>('POST', `/api/botcomputer/${encodeURIComponent(id)}/digest`, {})
export const decide = (actionId: string, d: 'approve' | 'deny') => req<unknown>('POST', `/api/botcomputer/actions/${encodeURIComponent(actionId)}/${d}`, {})
export const setAlwaysOn = (machineId: string, on: boolean) => req<unknown>('PUT', `/api/botcomputer/hosts/${encodeURIComponent(machineId)}/always-on`, { on })
