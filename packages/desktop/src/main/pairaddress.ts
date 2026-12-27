import { isTailnetIpv4 } from '@boathouse/protocol'
import { normalizePairUrl } from '@boathouse/protocol/joinlink'
// The address half of pairing by hand: what a person types or pastes, to the address the code is sent to. Pure (the Tailscale lookup is injected) so it can be unit-tested.

const EXAMPLE = 'It looks like http://100.101.102.103:4000 or https://name.ts.net.'

/**
 * `100.99.2.50:4000` and `name.ts.net:4000` work without a scheme. Plain http still only goes to loopback or a Tailscale number: a `.ts.net` name is swapped for the number this computer's own
 * Tailscale lists for it (`ipOf`), never for what DNS says.
 */
export async function pairTarget(raw: string, ipOf: (name: string) => Promise<string | undefined>): Promise<{ url: string } | { error: string }> {
  const typed = raw.trim()
  const named = /^(?:(https?):\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net)\.?(?::(\d{1,5}))?\/*$/i.exec(typed)
  if (named) {
    const [, scheme, name, port] = named
    if (scheme?.toLowerCase() === 'http' || (!scheme && port && port !== '443')) { // Tabs' own listener has no certificate, so a port means plain http
      const ip = await ipOf(name!.toLowerCase())
      if (!ip || !isTailnetIpv4(ip)) return { error: `Tailscale on this computer does not list ${name}. Check that Tailscale is on here and there, then try again.` }
      return { url: `http://${ip}${port && port !== '80' ? `:${port}` : ''}` }
    }
  }
  const url = normalizePairUrl(typed)
  if (url) return { url }
  return { error: /^http:\/\//i.test(typed) ? 'Plain http only works with a Tailscale address (100.x.y.z or a .ts.net name). Use https for anything else.' : `That address does not look right. ${EXAMPLE}` }
}

/** Why the other computer did not answer, with what to check. fetch only says "fetch failed". */
export function unreachable(url: string): string {
  let host = url
  try { host = new URL(url).host } catch { /* show raw */ }
  return `Can't reach ${host}. Check that Tabs is open there with "Let other computers use this server" on, and that Tailscale is on here and there.`
}

/** What to say when pairing threw: the address did not answer, or what went wrong here (a pairing that could not be saved is not a network problem). */
export function pairFailure(e: unknown, url: string): string {
  const network = !(e instanceof Error) || e.name === 'TimeoutError' || e.name === 'AbortError' || (e instanceof TypeError && /fetch|network|terminated/i.test(e.message))
  return network ? unreachable(url) : e.message
}
