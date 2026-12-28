import type { PairCompleteResponse, PairGrant } from '@tabs/protocol'
import { normalizePairCode, normalizePairUrl, parseJoin } from '@tabs/protocol/joinlink'
import { verifyDevice } from '@tabs/protocol/proof'
import { runningDaemon } from './control.js'
import { describeError, explain } from './errors.js'
import { machineId } from './machine-id.js'
import { checkDevice, joinedNow, loadServers, saveServer, serversFileError, urlKey } from './servers.js'
import { readStatus, serverStatus } from './status.js'

// `tabs-daemon join`: redeem a pairing code as this computer, store the device token in daemon-servers.json, then prove the daemon connected.

export interface Target { url: string; code: string; name?: string }

/** `<url> <code>` or one boathouse://join link. The code may instead come from BH_JOIN_CODE with just `<url>`: the SSH setup sends it that way so it never sits in a command line another user of the host can read with `ps`. */
export function parseTargets(pos: readonly string[], env: NodeJS.ProcessEnv = process.env): Target[] | { error: string } {
  if (pos.length === 1 && !pos[0]!.startsWith('boathouse://') && env.BH_JOIN_CODE) pos = [pos[0]!, env.BH_JOIN_CODE]
  if (pos[0]?.startsWith('boathouse://')) {
    if (pos.length !== 1) return { error: 'Give the boathouse://join link alone.' }
    const nodes = parseJoin(pos[0])
    return nodes ? nodes.map((n) => ({ url: n.url, code: n.code, name: n.name })) : { error: 'That is not a valid boathouse://join link.' }
  }
  if (pos.length !== 2) return { error: 'join needs the server address and a pairing code.' }
  const url = normalizePairUrl(pos[0]!)
  if (!url) return { error: `"${pos[0]}" is not a server address this can pair with: use https://..., or http:// to a Tailscale (100.x.y.z) address, e.g. http://100.99.2.50:4000` }
  const code = normalizePairCode(pos[1]!)
  if (!code) return { error: `"${pos[1]}" is not a pairing code: it is 6 or 8 digits (on the server: Settings > Serving > Add a computer).` }
  return [{ url, code }]
}

export type JoinResult =
  | { url: string; ok: true; already: boolean; /** A server joined before, now also at this address. */ moved?: boolean; grant?: PairGrant }
  | { url: string; ok: false; error: string; hint?: string }

export interface EnrollOpts { targets: readonly Target[]; label: string; dataRoot: string }

/**
 * Each target, one at a time (each server has one live code and a rate limit); one failure never stops the rest.
 * Already joined with a token the server still accepts: nothing is redeemed (the code stays unspent). So too at an address that is new here but proves it gave a stored token: the server moved, and would refuse the code.
 */
export async function enroll(o: EnrollOpts, f: typeof fetch = fetch): Promise<JoinResult[]> {
  const id = machineId(o.dataRoot)
  const out: JoinResult[] = []
  const bad = serversFileError(o.dataRoot) // before a one-time code is used up
  if (bad) return o.targets.map((t) => ({ url: t.url, ok: false, error: bad, hint: 'It holds the servers this computer joined. Fix the file, or move it away and join them again.' }))
  for (const target of o.targets) {
    const t = { ...target, url: target.url.replace(/\/+$/, '') }
    const fail = (error: string, hint = explain(error, t.url)) => out.push({ url: t.url, ok: false, error, ...(hint ? { hint } : {}) })
    const all = loadServers(o.dataRoot), here = all.filter((e) => urlKey(e.url) === urlKey(t.url)), rest = all.filter((e) => !here.includes(e))
    const works = (l: typeof all) => Promise.all(l.map((e) => checkDevice(t.url, e.deviceToken, f).then((c) => c.ok && (!c.deviceId || c.deviceId === id))))
    const ok = await works(here), live = here.find((_, i) => ok[i])
    if (live) { joinedNow(o.dataRoot, live.deviceToken); out.push({ url: t.url, ok: true, already: true }); continue }
    const proved = await Promise.all(rest.map((e) => verifyDevice(t.url, e.deviceToken, f))), moved = rest.find((_, i) => proved[i])
    if (moved && (await works([moved])).includes(true)) {
      saveServer(o.dataRoot, { url: t.url, deviceToken: moved.deviceToken, ...(moved.label ? { label: moved.label } : {}) })
      joinedNow(o.dataRoot, moved.deviceToken)
      out.push({ url: t.url, ok: true, already: true, moved: true })
      continue
    }
    try {
      const h = await f(`${t.url}/health`, { signal: AbortSignal.timeout(8000) }) // reachable at all? A clear "can't reach" beats a pairing error
      await h.body?.cancel().catch(() => {})
    } catch (e) { fail(`can't reach the server: ${describeError(e)}`); continue }
    let r: Response
    try {
      r = await f(`${t.url}/pair/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: t.code, label: o.label, platform: process.platform, machineId: id }), signal: AbortSignal.timeout(15_000) })
    } catch (e) { fail(`can't reach the server: ${describeError(e)}`); continue }
    const j = (await r.json().catch(() => null)) as (Partial<PairCompleteResponse> & { error?: string }) | null
    if (!r.ok || !j?.deviceToken) {
      const error = j?.error ?? `HTTP ${r.status}`
      if (r.status === 409) { fail(error, 'This computer is paired there already, but no token stored here works at this address. On the server, remove it in Settings > Serving > Paired devices, get a new code, and join again.'); continue }
      if (r.status === 404) { fail(error, 'That address answers but is not a Tabs server (or a very old one). Check the port.'); continue }
      const said = r.status === 400 || r.status === 429 || (r.status === 403 && j?.error) // the server's own reason; the general advice for a 403 can contradict it
      fail(error, said ? undefined : explain(`HTTP ${r.status}`, t.url))
      continue
    }
    saveServer(o.dataRoot, { url: t.url, deviceToken: j.deviceToken, label: t.name ?? o.label, joinedAt: Date.now() })
    out.push({ url: t.url, ok: true, already: false, ...(j.grant ? { grant: j.grant } : {}) })
  }
  return out
}

export type VerifyResult =
  | { ok: true; via: 'daemon' | 'server'; serverOnline?: boolean }
  | { ok: false; reason: 'no-daemon' | 'rejected' | 'timeout'; error?: string; hint?: string }

export interface VerifyOpts {
  dataRoot: string
  url: string
  token: string
  timeoutMs?: number
  fetch?: typeof fetch
  alive?: (pid: number) => boolean
  pollMs?: number
}

/**
 * Proof that this computer is usable from the server: the daemon's status file says connected (the server answered its hello and opened the stream),
 * or the server itself says this computer is online. Gives up with the last reason the daemon recorded.
 */
export async function verifyConnected(o: VerifyOpts): Promise<VerifyResult> {
  const f = o.fetch ?? fetch, pollMs = o.pollMs ?? 1000
  let lastError: string | undefined
  for (const end = Date.now() + (o.timeoutMs ?? 30_000); ;) {
    const d = runningDaemon(o.dataRoot, o.alive)
    if (!d) return { ok: false, reason: 'no-daemon' }
    const st = readStatus(o.dataRoot)
    const line = st && st.pid === d.pid ? serverStatus(st, o.url) : undefined
    if (line?.error) lastError = line.error
    const c = await checkDevice(o.url, o.token, f)
    if (!c.ok && (c.status === 401 || c.status === 403)) return { ok: false, reason: 'rejected', error: `HTTP ${c.status}`, hint: 'The server no longer accepts this computer\'s token (removed in Settings > Serving > Paired devices, or expired). Get a new code and join again.' }
    if (line?.state === 'connected') return { ok: true, via: 'daemon', ...(c.ok && c.online !== undefined ? { serverOnline: c.online } : {}) }
    if (c.ok && c.online === true) return { ok: true, via: 'server', serverOnline: true }
    if (Date.now() + pollMs > end) {
      const hint = lastError ? explain(lastError, o.url) : st && st.pid === d.pid ? undefined : 'The running daemon writes no status (it may be an older version): restart it or update this computer.'
      return { ok: false, reason: 'timeout', ...(lastError ? { error: lastError } : {}), ...(hint ? { hint } : {}) }
    }
    await new Promise((r) => setTimeout(r, pollMs))
  }
}
