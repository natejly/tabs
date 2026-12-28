// Check connection (staged report) and multi-route racing for one backend. No electron imports: the probes are injected.
import { randomBytes } from 'node:crypto'
import { isTailnetBindHost, type Backend, type DiagReport, type DiagStage, type RouteProbe, type TailscaleStatus } from '@boathouse/protocol'
import { deviceProof, verifyDevice, type DeviceProof } from '@boathouse/protocol/proof'
import { shortHost } from './pairaddress'
import { probeUrl, type ProbeResult } from './probe'

export { deviceProof, verifyDevice }

/** A faster route wins unless the preferred (earlier) one is within this many ms of it: a route a hair slower is not worth leaving. */
export const ROUTE_SLACK_MS = 50

export type Probe = (url: string, o: { token?: string; timeoutMs: number }) => Promise<ProbeResult>
export const defaultProbe: Probe = (url, o) => probeUrl(url, o)

/** Probes every address at once. `best`: the first (most preferred) answering one whose latency is within ROUTE_SLACK_MS of the fastest. With `verify`, an answering address that fails it is not up (the token goes only to a verified server). */
export async function raceRoutes(urls: readonly string[], probe: Probe = defaultProbe, timeoutMs = 3000, verify?: (url: string) => Promise<boolean>): Promise<{ probes: RouteProbe[]; best?: string }> {
  const probes = await Promise.all(urls.map(async (url): Promise<RouteProbe> => {
    const r = await probe(url, { timeoutMs })
    if (r.ok && verify && !(await verify(url))) return { url, ok: false, rttMs: r.rttMs, reason: 'other', stranger: true }
    return { url, ok: r.ok, rttMs: r.rttMs, ...(r.reason && { reason: r.reason }) }
  }))
  const up = probes.filter((p) => p.ok)
  if (!up.length) return { probes }
  const fastest = Math.min(...up.map((p) => p.rttMs))
  return { probes, best: up.find((p) => p.rttMs <= fastest + ROUTE_SLACK_MS)!.url }
}

/**
 * Why a server's edited address list may not be saved, or undefined. Its token goes to the first address as it is and to the others once they prove themselves, so a new first one has to prove itself now.
 * A new one further down that answers without the proof is another server; one that is silent now may wait in the list.
 */
export async function checkAddresses(b: Pick<Backend, 'url' | 'routes'>, list: readonly string[], prove: (url: string) => Promise<DeviceProof>): Promise<string | undefined> {
  const key = (u: string) => { try { const x = new URL(u); return x.origin + x.pathname.replace(/\/+$/, '') } catch { return u } }
  const had = new Set([b.url, ...(b.routes ?? [])].map(key))
  const said = await Promise.all(list.map(async (u, i): Promise<string | undefined> => {
    if (i ? had.has(key(u)) : key(u) === key(b.url)) return undefined
    const p = await prove(u)
    if (p === 'stranger') return `${shortHost(u)} answers, but not as this server. Check the address. If it is right, update Tabs on that computer first.`
    return p === 'silent' && !i ? `${shortHost(u)} does not answer now, so it can't be the first address. Move it down, or try again when it answers.` : undefined
  }))
  return said.find(Boolean)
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
