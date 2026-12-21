import crypto from 'node:crypto'
import http2 from 'node:http2'

/** The phases a lock-screen run card shows (T3's Live Activity phases). Mirrors ios AgentPhase. */
export type Phase = 'starting' | 'running' | 'waiting_approval' | 'waiting_input' | 'completed' | 'failed' | 'stale'
const BUSY: Phase[] = ['starting', 'running', 'waiting_approval', 'waiting_input']
export const isBusy = (p: Phase | undefined): boolean => !!p && BUSY.includes(p)
/** Finished results stay on the lock screen this long, then iOS dismisses them. */
export const FINISHED_STAY_S = 15 * 60
/** A run card nobody has refreshed for this long reads as stale (iOS shows its stale style at `stale-date`). */
export const STALE_AFTER_S = 10 * 60

/** The Bot's status word and whether its run failed, to the phase the card shows. Idle with no prior busy phase means nothing to show. */
export function nextPhase(prev: Phase | undefined, status: string, failed: boolean): Phase | undefined {
  if (status === 'waiting') return 'waiting_approval'
  if (status === 'working') return 'running'
  if (status === 'thinking') return isBusy(prev) ? (prev === 'waiting_approval' || prev === 'waiting_input' ? 'running' : prev) : 'starting'
  return isBusy(prev) ? (failed ? 'failed' : 'completed') : undefined
}

export interface ApnsConfig { teamId: string; keyId: string; bundleId: string; sandbox: boolean }
const b64u = (b: Buffer | string): string => Buffer.from(b).toString('base64url')
/** ES256 provider token (JWT) for APNs token-based auth. `pem` is the owner's .p8 key. */
export function providerToken(c: ApnsConfig, pem: string, nowS = Math.floor(Date.now() / 1000)): string {
  const head = `${b64u(JSON.stringify({ alg: 'ES256', kid: c.keyId }))}.${b64u(JSON.stringify({ iss: c.teamId, iat: nowS }))}`
  const sig = crypto.sign('sha256', Buffer.from(head), { key: pem, dsaEncoding: 'ieee-p1363' })
  return `${head}.${b64u(sig)}`
}

/** The `aps` body of a Live Activity update (or end). The content state must match ios AgentRunAttributes.ContentState. */
export function activityBody(o: { name: string; phase: Phase; headline: string; nowS?: number; hide?: boolean }): Record<string, unknown> {
  // Hidden (the default): Apple's push carries no Bot name and no phase beyond busy or done, like the phone ping.
  if (o.hide) o = { ...o, name: 'Tabs', phase: isBusy(o.phase) ? 'running' : 'completed', headline: isBusy(o.phase) ? 'Working' : 'Done' }
  const now = o.nowS ?? Math.floor(Date.now() / 1000)
  const done = !isBusy(o.phase)
  return { aps: { timestamp: now, event: done ? 'end' : 'update', 'content-state': { name: o.name, phase: o.phase, headline: o.headline, updatedAt: now }, 'stale-date': now + STALE_AFTER_S, ...(done ? { 'dismissal-date': now + FINISHED_STAY_S } : {}) } }
}

export type Transport = (host: string, path: string, headers: Record<string, string>, body: string) => Promise<number>
/** Default transport: one HTTP/2 request. A status other than 200 is returned, not thrown. */
export const h2: Transport = (host, path, headers, body) => new Promise((resolve, reject) => {
  const s = http2.connect(`https://${host}`)
  const t = setTimeout(() => { s.destroy(); reject(new Error('APNs timeout')) }, 8000)
  s.on('error', (e) => { clearTimeout(t); reject(e) })
  const r = s.request({ ':method': 'POST', ':path': path, ...headers })
  let status = 0
  r.on('response', (h) => { status = Number(h[':status']) })
  r.on('close', () => { clearTimeout(t); s.close(); resolve(status) })
  r.on('error', (e) => { clearTimeout(t); reject(e) })
  r.end(body)
})

/** Pushes one Live Activity update. Returns the HTTP status (410 = the activity is gone, drop its token). */
export function sendActivity(c: ApnsConfig, pem: string, token: string, body: Record<string, unknown>, transport: Transport = h2): Promise<number> {
  const host = c.sandbox ? 'api.sandbox.push.apple.com' : 'api.push.apple.com'
  return transport(host, `/3/device/${token}`, {
    authorization: `bearer ${providerToken(c, pem)}`, 'apns-push-type': 'liveactivity', 'apns-topic': `${c.bundleId}.push-type.liveactivity`, 'apns-priority': '10', 'content-type': 'application/json',
  }, JSON.stringify(body))
}
