// Preview allowlist, shared by main (webview guard) and the renderer. Electron-free: tests load it directly.
// Only servers on this Mac: arbitrary internet URLs belong to a future browser tab.
import { isPreviewOrigin, parsePreviewUrl, PREVIEW_REFUSAL, type PreviewUrl } from '@boathouse/protocol'
export { isPreviewOrigin, parsePreviewUrl, PREVIEW_REFUSAL, type PreviewUrl }

/**
 * The partition of a preview a Bot opened: its own, never the owner's `preview-<id>` (a page the owner already has open there could take what the agent's page hands it over BroadcastChannel or shared storage and send it out).
 * The colon cannot occur in an owner partition (always `preview-` plus [A-Za-z0-9_-]) and the prefix is not `preview-`, so no Bot id makes the two names meet. In memory (no `persist:`).
 */
export const agentPartition = (agentId: string): string => `agentpreview:${agentId}`

/** about:blank is what a webview shows before its first load. */
export const isPreviewNav = (raw: string): boolean => raw === 'about:blank' || isPreviewOrigin(raw)

// The lookahead stops at localhost.evil.com, localhost:3000x and a port that is really something longer.
const FIND = /https?:\/\/(?:(?:[a-z0-9-]+\.)*localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d{1,5})?(?![\w@-]|\.[\w-]|:\d)(?:\/[^\s<>"'`)\]]*)?/gi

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
