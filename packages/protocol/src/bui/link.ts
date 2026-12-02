export const MAX_URL = 2048
/**
 * The only URLs a generated UI may open: plain https to a public-looking host. Separate from `isWidgetUrl` (widgets: Google apps only).
 * No http, mailto, javascript, data, file or custom schemes; no user:pass@; no whitespace or control characters; no IP literals,
 * localhost or single-label/.local/.internal hosts. `host` is what the owner is shown: the parsed hostname (an IDN is already punycode,
 * so a look-alike reads `xn--...`) plus any port. The caller opens `href` (the normalised URL) and nothing else.
 */
export function genuiLink(raw: unknown): { href: string; host: string } | null {
  if (typeof raw !== 'string' || raw.length > MAX_URL || /[\s\x00-\x1f\x7f-\x9f]/.test(raw)) return null // \s covers U+2028/9 and no-break spaces
  try {
    const u = new URL(raw)
    const h = u.hostname
    if (u.protocol !== 'https:' || !h || u.username || u.password) return null
    if (h.startsWith('[') || /^[\d.]+$/.test(h) || !h.includes('.') || /(^|\.)(localhost|local|internal|localdomain|home\.arpa)\.?$/.test(h)) return null
    return { href: u.href, host: u.host }
  } catch { return null }
}
