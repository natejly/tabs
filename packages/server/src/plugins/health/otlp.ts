import crypto from 'node:crypto'
import os from 'node:os'
import type { TelemetrySettings } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { recentErrors } from '../../errors.js'
import { log } from '../../log.js'
import { redact } from '../../redact.js'
import { encode, ROOT } from './otlpproto.js'
import type { Reading } from './resources.js'

/** OpenTelemetry export over OTLP/HTTP with JSON bodies (every collector accepts them at the standard paths), or protobuf when OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf. Off until an endpoint is set. Saved endpoints are read once at server start; environment variables win and may carry headers. */
export type Signal = 'traces' | 'metrics' | 'logs'
export const SIGNALS: Signal[] = ['traces', 'metrics', 'logs']
export interface Endpoint { url: string; source: 'env' | 'settings'; headers: Record<string, string>; /** OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf. */ protobuf?: boolean }
export type Endpoints = Partial<Record<Signal, Endpoint>>

const SAVED_KEY: Record<Signal, keyof TelemetrySettings> = { traces: 'tracesUrl', metrics: 'metricsUrl', logs: 'logsUrl' }

const parseHeaders = (raw: string | undefined): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const part of (raw ?? '').split(',')) {
    const i = part.indexOf('=')
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim()
    if (i > 0 && /^[\w-]+$/.test(k)) out[k] = decodeURIComponent(v)
  }
  return out
}
const isHttp = (u: string): boolean => { try { return /^https?:$/.test(new URL(u).protocol) } catch { return false } }

/** Which URL each signal goes to, and where it came from. Order: TABS_OTLP_<SIGNAL>_URL, OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT, OTEL_EXPORTER_OTLP_ENDPOINT + /v1/<signal>, then the saved setting. */
export function resolveEndpoints(saved: TelemetrySettings, env: NodeJS.ProcessEnv = process.env): Endpoints {
  const out: Endpoints = {}
  const base = env.OTEL_EXPORTER_OTLP_ENDPOINT?.replace(/\/+$/, '')
  for (const s of SIGNALS) {
    const up = s.toUpperCase()
    const headers = { ...parseHeaders(env.OTEL_EXPORTER_OTLP_HEADERS), ...parseHeaders(env[`OTEL_EXPORTER_OTLP_${up}_HEADERS`]), ...parseHeaders(env.TABS_OTLP_HEADERS) }
    const fromEnv = env[`TABS_OTLP_${up}_URL`] || env[`OTEL_EXPORTER_OTLP_${up}_ENDPOINT`] || (base ? `${base}/v1/${s}` : '')
    const proto = (env[`OTEL_EXPORTER_OTLP_${up}_PROTOCOL`] ?? env.OTEL_EXPORTER_OTLP_PROTOCOL) === 'http/protobuf'
    if (fromEnv && isHttp(fromEnv)) out[s] = { url: fromEnv, source: 'env', headers, ...(proto ? { protobuf: true } : {}) }
    else if (saved[SAVED_KEY[s]] && isHttp(saved[SAVED_KEY[s]])) out[s] = { url: saved[SAVED_KEY[s]], source: 'settings', headers: {} }
  }
  return out
}

// ---- OTLP JSON payloads ----
type Attrs = Record<string, string | number | boolean>
const val = (v: string | number | boolean) => typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { boolValue: v } : Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v }
const attrs = (a: Attrs) => Object.entries(a).map(([key, v]) => ({ key, value: val(v) }))
const nano = (ms: number): string => `${Math.round(ms)}000000`
const resource = () => ({ attributes: attrs({ 'service.name': 'tabs-server', 'process.pid': process.pid, 'os.type': os.type(), 'process.runtime.version': process.version }) })
const scope = { name: 'tabs.diagnostics' }

export function metricsPayload(r: Reading): unknown {
  const t = nano(r.t)
  const g = (name: string, unit: string, points: { v: number; a: Attrs }[]) => ({ name, unit, gauge: { dataPoints: points.map((p) => ({ asDouble: p.v, timeUnixNano: t, attributes: attrs(p.a) })) } })
  const groups: [string, Reading['total']][] = [['server_agents', r.serverAgents], ['desktop', r.desktop], ['total', r.total]]
  return { resourceMetrics: [{ resource: resource(), scopeMetrics: [{ scope, metrics: [
    g('tabs.process.cpu', '%', groups.map(([k, f]) => ({ v: f.cpu, a: { group: k } }))),
    g('tabs.process.memory.rss', 'By', groups.map(([k, f]) => ({ v: f.rssMb * 1048576, a: { group: k } }))),
    g('tabs.process.count', '{process}', groups.map(([k, f]) => ({ v: f.procs, a: { group: k } }))),
    g('tabs.monitor.duration', 'ms', [{ v: r.monitor.ms, a: {} }]),
    ...(r.io ? [g('tabs.disk.io', r.io.unit === 'bytes' ? 'By/s' : '{operation}/s', [{ v: r.io.read, a: { direction: 'read' } }, { v: r.io.write, a: { direction: 'write' } }])] : []),
  ] }] }] }
}

const SEVERITY: Record<string, number> = { silent: 5, soft: 13, loud: 17 }
export interface LogLine { ts: string; level: string; surface: string; msg: string }
export function logsPayload(lines: LogLine[]): unknown {
  return { resourceLogs: [{ resource: resource(), scopeLogs: [{ scope, logRecords: lines.map((l) => ({ timeUnixNano: nano(Date.parse(l.ts) || Date.now()), severityNumber: SEVERITY[l.level] ?? 9, severityText: l.level === 'loud' ? 'ERROR' : l.level === 'soft' ? 'WARN' : 'DEBUG', body: { stringValue: redact(l.msg).slice(0, 2000) }, attributes: attrs({ 'tabs.surface': l.surface }) })) }] }] }
}

export interface SpanIn { id: string; ts: number; kind: string; agentId?: string; data: Record<string, unknown> }
const hex = (seed: string, bytes: number): string => crypto.createHash('sha256').update(seed).digest('hex').slice(0, bytes * 2)
/** Each audit event becomes a span with no duration: the trace id groups one Bot's events by day, the span id is stable per event. */
export function tracesPayload(events: SpanIn[]): unknown {
  return { resourceSpans: [{ resource: resource(), scopeSpans: [{ scope, spans: events.map((e) => {
    const a: Attrs = {}
    if (e.agentId) a['tabs.agent'] = e.agentId
    for (const [k, v] of Object.entries(e.data)) if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') a[`tabs.${k}`] = typeof v === 'string' ? redact(v).slice(0, 200) : v
    return { traceId: hex(`${e.agentId ?? 'server'}:${new Date(e.ts).toISOString().slice(0, 10)}`, 16), spanId: hex(e.id, 8), name: e.kind, kind: 1, startTimeUnixNano: nano(e.ts), endTimeUnixNano: nano(e.ts), attributes: attrs(a) }
  }) }] }] }
}

// ---- sending ----
export interface SendResult { ok: boolean; status?: number; error?: string }
export async function post(ep: Endpoint, body: unknown, signal: Signal, timeoutMs = 5000): Promise<SendResult> {
  try {
    const proto = ep.protobuf
    const r = await fetch(ep.url, { method: 'POST', headers: { 'content-type': proto ? 'application/x-protobuf' : 'application/json', ...ep.headers }, body: proto ? new Uint8Array(encode(ROOT[signal], body as Record<string, unknown>)) : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
    return { ok: r.ok, status: r.status }
  } catch (e) { return { ok: false, error: e instanceof Error ? e.name === 'TimeoutError' ? 'timed out' : e.message : String(e) } }
}

export type CheckState = 'reachable' | 'timeout' | 'unreachable' | 'invalid'
export interface CheckResult { state: CheckState; status?: number; ms: number; detail?: string }
const EMPTY: Record<Signal, unknown> = { traces: { resourceSpans: [] }, metrics: { resourceMetrics: [] }, logs: { resourceLogs: [] } }
/** The Test button: one empty export. Any HTTP answer counts as reachable (a collector may refuse the body but it is there). */
export async function checkEndpoint(signal: Signal, url: string, timeoutMs = 3000): Promise<CheckResult> {
  if (!isHttp(url)) return { state: 'invalid', ms: 0, detail: 'Use an http:// or https:// address.' }
  const t0 = Date.now()
  const r = await post({ url, source: 'settings', headers: {} }, EMPTY[signal], signal, timeoutMs)
  const ms = Date.now() - t0
  if (r.status !== undefined) return { state: 'reachable', status: r.status, ms }
  return r.error === 'timed out' ? { state: 'timeout', ms } : { state: 'unreachable', ms, ...(r.error ? { detail: r.error } : {}) }
}

// ---- the exporter the plugin runs ----
export interface ExportStatus { at: number; ok: boolean; status?: number; error?: string; sent: number }
let running: Endpoints = {}
const lastExport: Partial<Record<Signal, ExportStatus>> = {}
let logMark = Date.now()
let spanMark = Date.now()
export const runningEndpoints = (): Endpoints => running
export const exportStatus = (): Partial<Record<Signal, ExportStatus>> => ({ ...lastExport })
/** What the owner sees: URLs and sources, never header values. */
export const publicEndpoints = (e: Endpoints): Partial<Record<Signal, { url: string; source: 'env' | 'settings'; headers: number }>> => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, { url: v.url, source: v.source, headers: Object.keys(v.headers).length }]))

const note = (s: Signal, r: SendResult, sent: number) => { lastExport[s] = { at: Date.now(), ok: r.ok, ...(r.status !== undefined ? { status: r.status } : {}), ...(r.error ? { error: r.error } : {}), sent } }

/** Fix the endpoints for this run of the server (called once from start). */
export function configure(ctx: Ctx, env: NodeJS.ProcessEnv = process.env): Endpoints {
  running = resolveEndpoints(ctx.settings.get().telemetry, env)
  logMark = spanMark = Date.now()
  for (const k of Object.keys(lastExport)) delete lastExport[k as Signal]
  return running
}

/** One export round; never throws. Metrics send the reading; logs and traces send what is new since the last round. */
export async function exportRound(ctx: Ctx, reading: Reading | undefined, ep: Endpoints = running): Promise<void> {
  try {
    if (ep.metrics && reading) note('metrics', await post(ep.metrics, metricsPayload(reading), 'metrics'), 1)
    if (ep.logs) {
      const fresh = recentErrors().filter((e) => Date.parse(e.ts) > logMark).reverse()
      if (fresh.length) { logMark = Math.max(...fresh.map((e) => Date.parse(e.ts))); note('logs', await post(ep.logs, logsPayload(fresh), 'logs'), fresh.length) }
    }
    if (ep.traces) {
      const fresh = ctx.audit.list({ limit: 200 }).filter((e) => e.ts > spanMark).reverse()
      if (fresh.length) { spanMark = Math.max(...fresh.map((e) => e.ts)); note('traces', await post(ep.traces, tracesPayload(fresh), 'traces'), fresh.length) }
    }
  } catch (e) { log.warn('health', '[otlp] export failed', { extra: e instanceof Error ? e.message : e }) }
}
