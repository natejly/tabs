/** Shapes and helpers of Diagnostics > Resource monitor and OpenTelemetry export (server: plugins/health/resources.ts and otlp.ts). */
export type Category = 'server' | 'provider' | 'terminal' | 'desktop-main' | 'renderer' | 'desktop-helper' | 'other'
export interface Footprint { cpu: number; rssMb: number; procs: number }
export interface ProcCat { pid: number; ppid: number; depth: number; category: Category; side: 'server' | 'desktop'; cpu: number; rssMb: number; command: string }
export interface IoRate { read: number; write: number; unit: 'bytes' | 'ops' }
export interface ReadingLite { t: number; total: Footprint; serverAgents: Footprint; desktop: Footprint; monitor: { ms: number; cpu: number }; io?: IoRate }
export interface Resources {
  latest: (ReadingLite & { tree: ProcCat[] }) | null
  history: ReadingLite[]
  health: { ok: boolean; lastOkAt?: number; lastError?: string; failures: number }
  host: { platform: string; cores: number; load1: number; memFreePct: number; uptimeSec: number }
  operations: { op: string; calls: number; readBytes: number; writeBytes: number }[]
  labels: Record<Category, string>
  sampleMs: number
}
export type Signal = 'traces' | 'metrics' | 'logs'
export interface OtlpInfo {
  saved: { tracesUrl: string; metricsUrl: string; logsUrl: string }
  running: Partial<Record<Signal, { url: string; source: 'env' | 'settings'; headers: number }>>
  status: Partial<Record<Signal, { at: number; ok: boolean; status?: number; error?: string; sent: number }>>
}
export interface OtlpCheck { state: 'reachable' | 'timeout' | 'unreachable' | 'invalid'; status?: number; ms: number; detail?: string }

export const mbText = (n: number): string => (n >= 1024 ? `${(n / 1024).toFixed(1)} GB` : `${n} MB`)
export const rateText = (n: number, unit: 'bytes' | 'ops'): string => {
  if (unit === 'ops') return `${n}/s`
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB/s` : n >= 1024 ? `${(n / 1024).toFixed(0)} KB/s` : `${n} B/s`
}
export const bytesText = (n: number): string => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(0)} KB` : `${n} B`)

/** The process tree grouped by category, biggest memory first; each group sums its own rows. */
export function groupByCategory(tree: ProcCat[]): { category: Category; cpu: number; rssMb: number; rows: ProcCat[] }[] {
  const by = new Map<Category, ProcCat[]>()
  for (const p of tree) (by.get(p.category) ?? by.set(p.category, []).get(p.category)!).push(p)
  return [...by].map(([category, rows]) => ({ category, rows, cpu: Math.round(rows.reduce((n, p) => n + p.cpu, 0) * 10) / 10, rssMb: rows.reduce((n, p) => n + p.rssMb, 0) })).sort((a, b) => b.rssMb - a.rssMb)
}

export function checkText(r: OtlpCheck): string {
  if (r.state === 'reachable') return `Reachable (${r.status}, ${r.ms} ms)`
  if (r.state === 'timeout') return 'Timed out'
  if (r.state === 'invalid') return r.detail ?? 'Not an address'
  return `Unreachable${r.detail ? `: ${r.detail}` : ''}`
}
