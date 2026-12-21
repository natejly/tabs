// Check connection (staged report) and multi-route racing for one backend. No electron imports: the probes are injected.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { isTailnetBindHost, type DiagReport, type DiagStage, type RouteProbe, type TailscaleStatus } from '@boathouse/protocol'
import { probeUrl, type ProbeResult } from './probe'

/** A faster route wins unless the preferred (earlier) one is within this many ms of it: a route a hair slower is not worth leaving. */
export const ROUTE_SLACK_MS = 50

export type Probe = (url: string, o: { token?: string; timeoutMs: number }) => Promise<ProbeResult>
export const defaultProbe: Probe = (url, o) => probeUrl(url, o)

/**
 * Is `url` the server this device token was issued by? The server answers HMAC(sha256(token), nonce) at /device-proof, asked with only a 12-character prefix of that hash and a fresh nonce, so nothing sent can be turned into the answer
 * and a stranger on a saved LAN address (cafe Wi-Fi, a hotel) cannot give it. An older server has no such route: unproven, so never chosen.
 */
export async function verifyDevice(url: string, token: string, fetchFn: typeof fetch = fetch, timeoutMs = 3000): Promise<boolean> {
  const key = createHash('sha256').update(token).digest('hex'), nonce = randomBytes(16).toString('hex')
  try {
    const r = await fetchFn(`${url}/device-proof?k=${key.slice(0, 12)}&nonce=${nonce}`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' })
    if (!r.ok) return false
    const got = String(((await r.json()) as { proof?: unknown }).proof ?? ''), want = createHmac('sha256', key).update(nonce).digest('hex')
    return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want))
  } catch { return false }
}

/** Probes every address at once. `best`: the first (most preferred) answering one whose latency is within ROUTE_SLACK_MS of the fastest. With `verify`, an answering address that fails it is not up (the token goes only to a verified server). */
export async function raceRoutes(urls: readonly string[], probe: Probe = defaultProbe, timeoutMs = 3000, verify?: (url: string) => Promise<boolean>): Promise<{ probes: RouteProbe[]; best?: string }> {
  const probes = await Promise.all(urls.map(async (url): Promise<RouteProbe> => {
    const r = await probe(url, { timeoutMs })
    if (r.ok && verify && !(await verify(url))) return { url, ok: false, rttMs: r.rttMs, reason: 'other' }
    return { url, ok: r.ok, rttMs: r.rttMs, ...(r.reason && { reason: r.reason }) }
  }))
  const up = probes.filter((p) => p.ok)
  if (!up.length) return { probes }
  const fastest = Math.min(...up.map((p) => p.rttMs))
  return { probes, best: up.find((p) => p.rttMs <= fastest + ROUTE_SLACK_MS)!.url }
}

const REASONS: Record<string, string> = { refused: 'connection refused', timeout: 'no answer in time', dns: 'name not found', tls: 'certificate problem', unauthorized: 'sign-in rejected', other: 'unexpected answer' }
export const reasonText = (r?: string): string => REASONS[r ?? 'other'] ?? 'unexpected answer'

export interface DiagTarget { name: string; url: string; token: string }
export interface DiagDeps {
  probe?: Probe
  tailscale: () => Promise<TailscaleStatus>
  /** GET /api/devices with the token: the list, or the HTTP status that refused it. */
  devices: (url: string, token: string) => Promise<{ list: { kind?: string; online?: boolean }[] } | { status: number }>
  now?: () => number
  traceId?: () => string
}

const onTailnet = (url: string): boolean => { try { const h = new URL(url).hostname; return isTailnetBindHost(h) || h.endsWith('.ts.net') } catch { return false } }

/** Tailnet, then /health, then the token, then the daemon link; each later step is skipped once one fails. */
export async function diagnose(t: DiagTarget, d: DiagDeps): Promise<DiagReport> {
  const probe = d.probe ?? defaultProbe
  const now = d.now ?? Date.now
  const stages: DiagStage[] = []
  const stage = (id: DiagStage['id'], label: string, status: DiagStage['status'], detail: string, ms?: number) => { stages.push({ id, label, status, detail, ...(ms !== undefined && { ms }) }) }
  const failed = () => stages.some((s) => s.status === 'fail')
  const skip = (id: DiagStage['id'], label: string) => stage(id, label, 'skip', 'Skipped: an earlier step failed.')

  if (!onTailnet(t.url)) stage('tailnet', 'Private network', 'skip', 'This address is not on your tailnet, so no private-network check is needed.')
  else {
    const ts = await d.tailscale().catch((): TailscaleStatus => ({ installed: false, connected: false, funnel: false }))
    if (!ts.installed) stage('tailnet', 'Private network', 'fail', 'The private-network app is not installed on this computer.')
    else if (!ts.connected) stage('tailnet', 'Private network', 'fail', 'The private-network app is installed but not signed in.')
    else stage('tailnet', 'Private network', 'ok', 'Connected.')
  }

  const label = { health: 'Server answers', token: 'Sign-in accepted', daemon: 'Linked computers' } as const
  if (failed()) skip('health', label.health)
  else {
    const h = await probe(t.url, { timeoutMs: 4000 })
    stage('health', label.health, h.ok ? 'ok' : 'fail', h.ok ? `Answered in ${h.rttMs} ms.` : `No answer: ${reasonText(h.reason)}${h.status ? ` (HTTP ${h.status})` : ''}.`, h.rttMs)
  }
  if (failed()) skip('token', label.token)
  else {
    const a = await probe(t.url, { token: t.token, timeoutMs: 4000 })
    stage('token', label.token, a.ok ? 'ok' : 'fail', a.ok ? 'This computer is signed in.' : a.reason === 'unauthorized' ? 'The server rejected this computer’s sign-in. Pair it again.' : `Could not check: ${reasonText(a.reason)}.`, a.rttMs)
  }
  if (failed()) skip('daemon', label.daemon)
  else {
    const r = await d.devices(t.url, t.token).catch(() => ({ status: 0 }))
    if ('status' in r) stage('daemon', label.daemon, 'fail', r.status ? `The server refused the device list (HTTP ${r.status}).` : 'The device list did not load.')
    else {
      const comps = r.list.filter((x) => x.kind === 'computer')
      stage('daemon', label.daemon, 'ok', comps.length ? `${comps.filter((x) => x.online).length} of ${comps.length} linked computers online.` : 'No other computers are linked.')
    }
  }
  const report = { traceId: (d.traceId ?? (() => randomBytes(4).toString('hex')))(), at: now(), target: t.name, ok: !failed(), stages }
  return { ...report, text: formatReport(report, t.url) }
}

const MARK = { ok: 'OK', fail: 'FAILED', skip: 'skipped' } as const
/** Plain text to paste into a message. Holds the address and results only, never the token. */
export function formatReport(r: Omit<DiagReport, 'text'>, url: string): string {
  return [
    'Tabs connection report',
    `Trace: ${r.traceId}`,
    `Time: ${new Date(r.at).toISOString()}`,
    `Server: ${r.target} (${url})`,
    `Result: ${r.ok ? 'everything checked is fine' : 'a step failed'}`,
    ...r.stages.map((s, i) => `${i + 1}. ${s.label}: ${MARK[s.status]}. ${s.detail}`),
  ].join('\n')
}
