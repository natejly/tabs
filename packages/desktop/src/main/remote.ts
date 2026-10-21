// Pure helpers (no electron imports) so they can be unit-tested.
export interface RemoteServer { url: string; token: string }
export const LOCAL_URL = 'http://localhost:4000'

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

/** Which server main talks to: the remote one when configured, else the local server and its server.json token. */
export function resolveServer(remote: RemoteServer | null, localToken: () => string): RemoteServer {
  return remote ?? { url: LOCAL_URL, token: localToken() }
}

/** Page CSP; connect-src is the only part that varies (self + local + configured remote origin). */
export function pageCsp(remoteUrl?: string): string {
  const origins = ['http://127.0.0.1:4000', LOCAL_URL]
  if (remoteUrl) origins.push(new URL(remoteUrl).origin)
  return `default-src 'self'; connect-src 'self' ${origins.join(' ')}; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-src 'none'`
}
