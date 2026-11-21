import { useSyncExternalStore } from 'react'
import type { DownloadRow } from '@boathouse/protocol'
import type { IconName } from '../components/icons'
import { extOf } from '../../../shared/downloads'

/** The owner's download list as main keeps it (main/downloads.ts): one subscription for every Browser toolbar. */
let rows: DownloadRow[] = []
const subs = new Set<() => void>()
let started = false
const set = (r: DownloadRow[]) => { rows = r; subs.forEach((f) => f()) }
function start(): void {
  if (started) return
  const d = window.desktop?.downloads
  if (!d) return
  started = true
  d.onChange(set)
  void d.list().then(set).catch(() => { started = false })
}
const subscribe = (f: () => void) => { subs.add(f); start(); return () => void subs.delete(f) }
export const useDownloads = (): DownloadRow[] => useSyncExternalStore(subscribe, () => rows)

const SEEN = 'boathouse.downloads.seen'
export const readSeen = (): number => { try { return Number(localStorage.getItem(SEEN)) || 0 } catch { return 0 } }
export const markSeen = (now = Date.now()): void => { try { localStorage.setItem(SEEN, String(now)) } catch { /* private mode */ } }

export const activeOf = (r: DownloadRow[]): DownloadRow[] => r.filter((x) => x.state === 'progress')
/** Finished since the owner last opened the list. */
export const unseenOf = (r: DownloadRow[], seen: number): number => r.filter((x) => x.state === 'done' && x.ended > seen).length
/** 0..1 across the running downloads, or null when a size is unknown (the ring then spins). */
export function progressOf(r: DownloadRow[]): number | null {
  const a = activeOf(r)
  const total = a.reduce((n, x) => n + x.total, 0)
  return a.length && a.every((x) => x.total > 0) ? Math.min(1, a.reduce((n, x) => n + x.received, 0) / total) : null
}

export function sizeLabel(n: number): string {
  if (!n) return ''
  const u = ['B', 'KB', 'MB', 'GB']
  let i = 0, v = n
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`
}

const KIND: [RegExp, IconName][] = [
  [/^(png|jpe?g|gif|webp|avif|bmp|ico|svg|heic|tiff?)$/, 'image'],
  [/^(csv|tsv|xlsx?|numbers|ods)$/, 'sheet'],
  [/^(pptx?|key|odp)$/, 'slides'],
  [/^(mp3|wav|ogg|m4a|flac|opus|aac)$/, 'speaker'],
  [/^(mp4|m4v|webm|mov|mkv|avi|ogv)$/, 'play'],
  [/^(zip|gz|tgz|tar|7z|rar|dmg|pkg|iso)$/, 'folder'],
  [/^(js|mjs|ts|tsx|jsx|py|rb|go|rs|c|h|cpp|java|swift|sh|json|html?|css|xml|ya?ml|toml)$/, 'code'],
]
export const fileIconOf = (name: string): IconName => { const e = extOf(name); return KIND.find(([re]) => re.test(e))?.[1] ?? 'file' }

/** The line under a name: size and where it came from, or the state when it is not a finished file. */
export function detailOf(d: DownloadRow, now: number): string {
  const size = sizeLabel(d.state === 'progress' ? d.total : d.received || d.total)
  const when = d.state === 'progress' ? '' : formatWhen(d.ended || d.started, now)
  const lead = d.state === 'progress' ? `${sizeLabel(d.received) || '0 B'}${d.total ? ` of ${size}` : ''}`
    : d.state === 'failed' ? 'Failed' : d.state === 'cancelled' ? 'Cancelled' : d.state === 'deleted' ? 'Deleted' : size
  return [lead, d.site, when].filter(Boolean).join(' · ')
}
const formatWhen = (ts: number, now: number): string => {
  const diff = now - ts
  if (diff < 45_000) return 'just now'
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))}m ago`
  const d = new Date(ts), t = new Date(now)
  if (d.toDateString() === t.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
