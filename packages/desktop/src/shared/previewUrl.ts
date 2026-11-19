// Preview allowlist, shared by main (webview guard) and the renderer. Electron-free: tests load it directly.
// Only servers on this Mac: arbitrary internet URLs belong to a future browser tab.
import { isPreviewOrigin, parsePreviewUrl, PREVIEW_REFUSAL, type PreviewUrl } from '@boathouse/protocol'
export { isPreviewOrigin, parsePreviewUrl, PREVIEW_REFUSAL, type PreviewUrl }

/** about:blank is what a webview shows before its first load. */
export const isPreviewNav = (raw: string): boolean => raw === 'about:blank' || isPreviewOrigin(raw)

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
