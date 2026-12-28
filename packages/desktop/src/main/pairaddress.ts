import { isTailnetIpv4 } from '@tabs/protocol'
import { normalizePairUrl } from '@tabs/protocol/joinlink'
import { t } from '../shared/i18n'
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

/** The host as a message shows it: the app shows a text over 160 characters as "Something went wrong." (lib/visibility.ts), and a Tailscale name can take 80. */
export function shortHost(url: string): string {
  let host = url
  try { host = new URL(url).host } catch { /* show raw */ }
  return host.length > 45 ? `${host.slice(0, 44)}…` : host
}

/** Why the other computer did not answer, with what to check. fetch only says "fetch failed". */
export const unreachable = (url: string): string => `Can't reach ${shortHost(url)}. Is Tabs open there with "Let other computers use this server" on? Tailscale must be on here too.`

const PAIRED = 'That computer is already paired.'
/** The server refused the code because it has this computer, and this app does not hold that pairing. Its own advice stands; the plain answer gets the way out. `own`: the address is this computer's. `held`: this app does hold it; it was made without a code, and goes on. */
export function alreadyPaired(said: string | undefined, own: boolean, held = false): string {
  if (own) return 'That is the address of this computer. Use the address of the other one.'
  if (held && said === PAIRED) return t('The two stay paired as they were. Only a code with full control changes that: press Add a computer on the other one and use its code.')
  return said && said !== PAIRED ? said : 'That computer still has this one as paired. To pair again, press Revoke next to it there (Settings > Serving > Paired devices), then use a new code.'
}

/** Whether this computer's own server is reached at `url`: its port at one of this computer's addresses, or the https name Tailscale publishes for it. */
export function isOwnAddress(url: string, own: { localUrl: string; ips: readonly string[]; serveUrl?: string }): boolean {
  try {
    const u = new URL(url)
    if (own.serveUrl && u.origin === new URL(own.serveUrl).origin) return true
    return u.protocol === 'http:' && u.port === new URL(own.localUrl).port && ['localhost', '127.0.0.1', '[::1]', ...own.ips].includes(u.hostname)
  } catch { return false }
}

/** What to say when pairing threw: the address did not answer, or what went wrong here (a pairing that could not be saved is not a network problem). */
export function pairFailure(e: unknown, url: string): string {
  const network = !(e instanceof Error) || e.name === 'TimeoutError' || e.name === 'AbortError' || (e instanceof TypeError && /fetch|network|terminated/i.test(e.message))
  return network ? unreachable(url) : e.message
}
