// Preview allowlist, shared by main (webview guard) and the renderer. Electron-free: tests load it directly.
// Only servers on this Mac: arbitrary internet URLs belong to a future browser tab.
export const PREVIEW_REFUSAL = 'Preview only opens servers on this Mac (localhost, 127.0.0.1 or [::1]). Open other sites in your browser.'

const HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** http on a loopback host, any port, no credentials. Matched on the parsed hostname, so localhost.evil.com and 127.0.0.1.evil.com fail. */
export function isPreviewOrigin(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' && HOSTS.has(u.hostname) && !u.username && !u.password
  } catch { return false }
}

/** about:blank is what a webview shows before its first load. */
export const isPreviewNav = (raw: string): boolean => raw === 'about:blank' || isPreviewOrigin(raw)

export type PreviewUrl = { ok: true; url: string } | { ok: false; reason: string }

/** Typed or reported text to a previewable URL. Bare `localhost:3000`, `:3000` and `3000` get http://; 0.0.0.0 (what dev servers print) becomes 127.0.0.1. */
export function parsePreviewUrl(input: string): PreviewUrl {
  let s = input.trim()
  if (/^:?\d{2,5}$/.test(s)) s = `http://localhost:${s.replace(':', '')}`
  else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?([/?#]|$)/i.test(s)) s = `http://${s}`
  try {
    const u = new URL(s)
    if (u.hostname === '0.0.0.0') u.hostname = '127.0.0.1'
    return isPreviewOrigin(u.href) ? { ok: true, url: u.href } : { ok: false, reason: PREVIEW_REFUSAL }
  } catch { return { ok: false, reason: PREVIEW_REFUSAL } }
}

// The lookahead stops at localhost.evil.com, localhost:3000x and a port that is really something longer.
const FIND = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d{1,5})?(?![\w@-]|\.[\w-]|:\d)(?:\/[^\s<>"'`)\]]*)?/gi

/** Previewable URLs a Bot mentioned, in order, deduped, trailing punctuation dropped. */
export function findPreviewUrls(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(FIND)) {
    const p = parsePreviewUrl(m[0].replace(/[.,;:!?]+$/, ''))
    if (p.ok && !out.includes(p.url)) out.push(p.url)
  }
  return out
}

/** "localhost:3000/app" for a card or the address bar: origin host plus path, no scheme. */
export function previewLabel(url: string): string {
  try { const u = new URL(url); return u.host + (u.pathname === '/' ? '' : u.pathname) + u.search } catch { return url }
}
