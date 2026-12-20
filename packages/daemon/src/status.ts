import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { urlKey } from './servers.js'
import { writeAtomic } from './state.js'

// <data root>/daemon-status.json: what the live daemon is connected to, so `boathouse-daemon join/status` can say "connected" or why not
// without asking the daemon. Written by the daemon on every change; holds no secret.

export type ConnState = 'connecting' | 'connected' | 'error'
export interface ServerStatus { url: string; state: ConnState; since: number; error?: string; connectedAt?: number }
export interface DaemonStatus { pid: number; startedAt: number; supervised: boolean; machineId: string; updatedAt: number; servers: ServerStatus[] }

export const statusFile = (root: string): string => join(root, 'daemon-status.json')

export function readStatus(root: string): DaemonStatus | null {
  try {
    const j = JSON.parse(readFileSync(statusFile(root), 'utf8')) as DaemonStatus
    return typeof j?.pid === 'number' && Array.isArray(j.servers) ? j : null
  } catch { return null }
}

/** This server's line in a status, any spelling of the address. */
export const serverStatus = (s: DaemonStatus | null, url: string): ServerStatus | undefined => s?.servers.find((x) => urlKey(x.url) === urlKey(url))

/** Collects per-server state and writes the file (coalesced: a burst of changes is one write). */
export function createStatusWriter(root: string, me: { pid: number; startedAt: number; supervised: boolean; machineId: string }, delayMs = 150) {
  const servers = new Map<string, ServerStatus>()
  let timer: ReturnType<typeof setTimeout> | undefined
  const write = () => {
    timer = undefined
    const s: DaemonStatus = { ...me, updatedAt: Date.now(), servers: [...servers.values()] }
    try { writeAtomic(statusFile(root), JSON.stringify(s, null, 2)) } catch { /* best effort: status is advisory */ }
  }
  const schedule = () => { if (!timer) { timer = setTimeout(write, delayMs); timer.unref?.() } }
  schedule() // an empty list right away: "running, nothing connected yet"
  return {
    /** `null` drops the server (it was removed). */
    set(url: string, s: { state: ConnState; error?: string } | null): void {
      const k = urlKey(url), prev = servers.get(k)
      if (!s) { if (servers.delete(k)) schedule(); return }
      if (prev && prev.state === s.state && prev.error === s.error) return
      const now = Date.now()
      servers.set(k, {
        url, state: s.state, since: prev?.state === s.state ? prev.since : now,
        ...(s.error ? { error: s.error } : {}),
        ...(s.state === 'connected' ? { connectedAt: now } : prev?.connectedAt ? { connectedAt: prev.connectedAt } : {}),
      })
      schedule()
    },
    flush(): void { if (timer) { clearTimeout(timer); write() } },
  }
}
