import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

// Who is a tailnet caller? Asked of this computer's own tailscaled, never of the caller. Used only by pairing without a code.

type Run = (args: string[]) => Promise<string>
const CLIS = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale', '/usr/bin/tailscale']
const run: Run = (args) => new Promise((resolve, reject) =>
  // TAILSCALE_BE_CLI: started outside a terminal, the Mac app's binary may open its window instead of answering.
  execFile(CLIS.find((p) => existsSync(p)) ?? 'tailscale', args, { timeout: 5000, maxBuffer: 8_000_000, env: { ...process.env, TAILSCALE_BE_CLI: '1' } }, (err, out) => (err ? reject(err) : resolve(out))))

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const COMPUTER_OS = new Set(['macOS', 'linux', 'windows'])

/** One of the owner's own computers, with what Tailscale calls it: the only answer that may pair. `names`: its node id, addresses and DNS name. */
export interface OwnComputer { name: string; names: string[] }
/** `unknown`: Tailscale here could not say, so the owner is told that instead of "not yours". */
export type Caller = OwnComputer | 'other' | 'unknown'

/**
 * Is `ip` another computer signed in to the same Tailscale account as this one? `other` for: this computer itself (a Bot's shell here could otherwise pair itself),
 * tagged machines (no user), machines shared in, other people's and phones.
 */
export async function callerAt(ip: string, exec: Run = run): Promise<Caller> {
  try {
    const [who, status] = (await Promise.all([exec(['whois', '--json', ip]), exec(['status', '--json'])])).map((s) => rec(JSON.parse(s)))
    const node = rec(who!.Node), self = rec(status!.Self), me = self.UserID
    if (status!.BackendState !== 'Running' || typeof me !== 'number' || me <= 0 || !Array.isArray(self.TailscaleIPs)) return 'unknown'
    if (self.TailscaleIPs.includes(ip)) return 'other'
    if (node.User !== me || rec(who!.UserProfile).ID !== me || node.Sharer) return 'other'
    if ([node.Tags, self.Tags].some((t) => Array.isArray(t) && t.length > 0)) return 'other'
    const peer = Object.values(rec(status!.Peer)).map(rec).find((p) => Array.isArray(p.TailscaleIPs) && p.TailscaleIPs.includes(ip))
    if (!peer || peer.UserID !== me || peer.ShareeNode === true || typeof peer.OS !== 'string' || !COMPUTER_OS.has(peer.OS)) return 'other'
    const dns = typeof peer.DNSName === 'string' ? peer.DNSName.replace(/\.$/, '').toLowerCase() : ''
    return { name: dns.split('.')[0] || String(peer.HostName || ip), names: [peer.ID, ...(peer.TailscaleIPs as unknown[]), dns].filter((x): x is string => typeof x === 'string' && !!x) }
  } catch { return 'unknown' }
}
