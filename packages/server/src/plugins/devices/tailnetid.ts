import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

// Who is a tailnet caller? Asked of this computer's own tailscaled, never of the caller. Used only by the opt-in pairing without a code.

type Run = (args: string[]) => Promise<string>
const CLIS = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale', '/usr/bin/tailscale']
const run: Run = (args) => new Promise((resolve, reject) =>
  execFile(CLIS.find((p) => existsSync(p)) ?? 'tailscale', args, { timeout: 3000, maxBuffer: 8_000_000 }, (err, out) => (err ? reject(err) : resolve(out))))

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const COMPUTER_OS = new Set(['macOS', 'linux', 'windows'])

/**
 * Is `ip` another computer signed in to the same Tailscale account as this one? No for: this computer itself (a Bot's shell here could otherwise pair itself),
 * tagged machines (no user), machines shared in, other people's, phones, and whenever Tailscale cannot say.
 */
export async function isOwnComputer(ip: string, exec: Run = run): Promise<boolean> {
  try {
    const [who, status] = (await Promise.all([exec(['whois', '--json', ip]), exec(['status', '--json'])])).map((s) => rec(JSON.parse(s)))
    const node = rec(who!.Node), self = rec(status!.Self), me = self.UserID
    if (status!.BackendState !== 'Running' || typeof me !== 'number' || me <= 0) return false
    if (!Array.isArray(self.TailscaleIPs) || self.TailscaleIPs.includes(ip)) return false
    if (node.User !== me || rec(who!.UserProfile).ID !== me || node.Sharer) return false
    if ([node.Tags, self.Tags].some((t) => Array.isArray(t) && t.length > 0)) return false
    const peer = Object.values(rec(status!.Peer)).map(rec).find((p) => Array.isArray(p.TailscaleIPs) && p.TailscaleIPs.includes(ip))
    return !!peer && peer.UserID === me && peer.ShareeNode !== true && typeof peer.OS === 'string' && COMPUTER_OS.has(peer.OS)
  } catch { return false }
}
