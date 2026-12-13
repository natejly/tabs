// Turning fetch failures into something a person can act on. Node's fetch says only "fetch failed"; the cause has the code.

/** The most specific short text for an error: a network cause code (ECONNREFUSED...), a timeout, or the message. */
export function describeError(e: unknown): string {
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } }
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'timed out'
  const code = err?.cause?.code
  if (code) return code
  if (err?.message === 'fetch failed' && err.cause?.message) return err.cause.message
  return err?.message ?? String(e)
}

/**
 * Why a computer can't use a server, and what to do about it, from an error text (describeError output, a transport line, an HTTP status).
 * Undefined when there is nothing better to say than the text itself.
 */
export function explain(error: string, url = ''): string | undefined {
  let host = url
  try { host = new URL(url).host } catch { /* as given */ }
  const where = host ? ` ${host}` : ''
  if (/ECONNREFUSED/.test(error)) return `Nothing is listening at${where}. Is the server running there, and is "Let other computers use this server" on (Settings > Serving)?`
  if (/ENOTFOUND|EAI_AGAIN/.test(error)) return `The name${where} does not resolve. Check the address, or use its Tailscale IP (100.x.y.z).`
  if (/EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|timed out|UND_ERR_CONNECT_TIMEOUT/.test(error)) return `Can't reach${where}. Are both computers connected to Tailscale (tailscale status)?`
  if (/ECONNRESET|EPIPE|socket hang up|other side closed/i.test(error)) return `The connection to${where} was cut. Check the address and port.`
  if (/credential mint failed: HTTP (401|403)/.test(error)) return 'The server no longer accepts this computer (removed in Settings > Connections > Paired devices, or the pairing expired). Get a new code and join again.'
  if (/\/uc\/(hello|watch|poll) -> HTTP (400|404|426)/.test(error)) return 'The server refused this daemon\'s hello: the two are probably different versions. Update this computer (git pull && pnpm install) to match the server.'
  if (/HTTP 403/.test(error)) return 'The server refused. Pairing only works over Tailscale or from the same computer.'
  if (/HTTP 5\d\d/.test(error)) return `The server at${where} had an error. Check its log.`
  return undefined
}
