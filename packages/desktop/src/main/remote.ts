// Pure helpers (no electron imports) so they can be unit-tested.
export interface RemoteServer { url: string; token: string }
/** PORT overrides the default so a test instance never collides with a running app on 4000. The address and not `localhost`: that name is ::1 too, where another program can have the same port, and the window tries ::1 first. */
export const LOCAL_URL = `http://127.0.0.1:${process.env.PORT ?? 4000}`

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Validates and canonicalises a user-typed server URL (http/https only, no trailing slash, no query/hash). */
export function normalizeServerUrl(raw: string): { url: string; warning?: string } | { error: string } {
  let u: URL
  try { u = new URL(raw.trim()) } catch { return { error: 'Not a valid URL' } }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'URL must start with http:// or https://' }
  const url = u.origin + u.pathname.replace(/\/+$/, '')
  const warning = u.protocol === 'http:' && !LOCAL_HOSTS.has(u.hostname) ? 'Plain http to a non-local host: traffic is not encrypted' : undefined
  return warning ? { url, warning } : { url }
}

/** Cookies leave this Mac for the server, so a remote one must be https. The login-share error to show, or undefined when fine. */
export function shareRefusal(remoteUrl: string | undefined): string | undefined {
  return remoteUrl && !remoteUrl.startsWith('https:') ? 'Your server is remote and not on https, so a login is not sent to it. Use an https address for it in Settings first.' : undefined
}

/** Pairing target: https anywhere, plain http only to loopback or a Tailscale (100.64.0.0/10) address. Shared with the daemon CLI. */
import { isPairableUrl } from '@boathouse/protocol/joinlink'
export { isPairableUrl }

/** Which server main talks to: the remote one when configured, else the local server and its server.json token. */
export function resolveServer(remote: RemoteServer | null, localToken: () => string): RemoteServer {
  return remote ?? { url: LOCAL_URL, token: localToken() }
}

/** Page CSP; connect-src varies (self + local + remote origin). In dev (devUrl) vite's inline refresh script and HMR websocket are allowed. */
export function pageCsp(remoteUrl?: string, devUrl?: string): string {
  const origins = [LOCAL_URL]
  if (remoteUrl) origins.push(new URL(remoteUrl).origin)
  // The live view websocket: an http(s) origin does not cover ws(s) in connect-src, so list the same server origins as ws(s).
  origins.push(...origins.map((o) => o.replace(/^http/, 'ws')))
  if (devUrl) origins.push(`ws://${new URL(devUrl).host}`)
  const inline = devUrl ? " 'unsafe-inline'" : ''
  return `default-src 'self'${inline}; script-src 'self'${inline}; connect-src 'self' ${origins.join(' ')}; img-src 'self' data: blob:; media-src blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; font-src 'self'; frame-src canvas:`
}

/** boathouse://pair?url=<https url, or http to loopback/tailnet>&code=<6 or 8 digits> -> its parts (owner codes are 8); anything else is undefined. */
export function parsePairLink(link: string): { url: string; code: string } | undefined {
  try {
    const u = new URL(link)
    const url = u.searchParams.get('url') ?? '', code = u.searchParams.get('code') ?? ''
    if (u.protocol === 'boathouse:' && u.host === 'pair' && isPairableUrl(url) && /^(\d{6}|\d{8})$/.test(code)) return { url, code }
  } catch { /* not a URL */ }
}


/** boathouse://code/<agentId>/<sessionId> (the `tabs` command) -> the navigate target `code:<agent>/<session>`; anything else is undefined. */
export function parseCodeLink(link: string): string | undefined {
  const m = /^boathouse:\/\/code\/([\w-]{1,64})\/([\w-]{1,80})\/?$/.exec(link)
  return m ? `code:${m[1]}/${m[2]}` : undefined
}

/** boathouse://chat/<agentId> -> the id; junk (other hosts, odd characters, extra path) is undefined. */
export function parseChatLink(link: string): string | undefined {
  const m = /^boathouse:\/\/chat\/([\w-]{1,64})\/?(?:\?thread=[\w~.-]{1,100})?$/.exec(link)
  return m?.[1]
}
