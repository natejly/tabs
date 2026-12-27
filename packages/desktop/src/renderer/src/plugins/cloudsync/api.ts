import type { CloudSession, CloudState } from '@boathouse/protocol'
import { req } from '../../api'
import { LONG_TIMEOUT_MS } from '../../lib/net'

// docs/cloud-sync.md "Server API".
export type { CloudSession, CloudState }
export type CloudSessionDetail = CloudSession & { prompt: string; lines: { who: 'owner' | 'assistant' | 'bot' | 'note'; text: string }[] }
export interface CloudBackup { repo: string; mine: boolean; bytes: number; snapshots: { id: string; at: number }[] }
export interface NeedsFolder { needsFolder: true; project: string; remote?: string }

const base = '/api/apps/cloudsync'
const enc = encodeURIComponent
/** For calls that move data between here and the cloud. */
const slow = <T>(method: string, path: string, body?: unknown) => req<T>(method, base + path, body, undefined, false, LONG_TIMEOUT_MS)

export const cloudApi = {
  get: () => req<CloudState>('GET', base),
  connect: (b: { url: string; accountId: string; passphrase: string }) => slow<CloudState>('POST', '/connect', b),
  disconnect: () => req<CloudState>('POST', `${base}/disconnect`, {}),
  save: (b: { sessions?: boolean; backup?: boolean }) => req<CloudState>('PUT', base, b),
  sync: () => slow<CloudState>('POST', '/sync', {}),
  removeDevice: (id: string) => req<CloudState>('DELETE', `${base}/devices/${enc(id)}`),
  erase: () => slow<CloudState>('POST', '/erase', { confirm: true }),
  sessions: () => req<CloudSession[]>('GET', `${base}/sessions`),
  session: (id: string) => slow<CloudSessionDetail>('GET', `/sessions/${enc(id)}`),
  continueHere: (id: string, path?: string) => slow<{ sessionId: string }>('POST', `/sessions/${enc(id)}/continue`, path ? { path } : {}),
  backups: () => req<CloudBackup[]>('GET', `${base}/backups`),
  download: (repo: string) => slow<{ files: number }>('POST', `/backups/${enc(repo)}/download`, {}),
}

const UNITS = ['B', 'KB', 'MB', 'GB']
export function sizeText(n: number): string {
  let i = 0
  while (n >= 1024 && i < UNITS.length - 1) { n /= 1024; i++ }
  return `${i && n < 10 ? Math.round(n * 10) / 10 : Math.round(n)} ${UNITS[i]}`
}
