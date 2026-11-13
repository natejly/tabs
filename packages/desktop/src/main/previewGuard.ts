// Pure half of the Preview webview guard (main/preview.ts wires it to Electron): tests load this directly.
import { isPreviewOrigin } from '../shared/previewUrl'

/** Each Bot gets its own in-memory partition (no `persist:`), so no cookies from the app and none shared between Bots. Anything else the renderer asks for falls back to one shared partition. */
export const previewPartition = (requested?: string): string => (requested && /^preview-[A-Za-z0-9_-]{1,64}$/.test(requested) ? requested : 'preview-shared')

/**
 * will-attach-webview: the renderer is trusted to ask, not to configure. Returns false (caller prevents the attach) unless the first
 * src is an allowed origin; otherwise overwrites every security-relevant preference and the partition.
 */
export function guardAttach(prefs: Record<string, unknown>, params: { src?: string; partition?: string }): boolean {
  if (!isPreviewOrigin(params.src ?? '')) return false
  delete prefs['preload']
  delete prefs['preloadURL']
  Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, enableRemoteModule: false })
  params.partition = previewPartition(params.partition)
  return true
}

/** The Boathouse server's own origin: a preview page must not reach it (auth is a bearer token, but unauthenticated routes such as pairing exist). */
export const isAppRequest = (url: string, appUrls: string[]): boolean => {
  try { const o = new URL(url).origin; return appUrls.some((a) => new URL(a).origin === o) } catch { return false }
}
