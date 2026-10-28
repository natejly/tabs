/** Session permission policy, kept free of electron imports so it is unit-testable. */
export interface PermDetails {
  mediaTypes?: string[] // request handler
  mediaType?: string // check handler
  requestingUrl?: string
  isMainFrame?: boolean
}

/** The app's own origin: the dev server, or file:// when packaged. */
export function isAppUrl(url: string | undefined, devUrl?: string): boolean {
  if (!url) return false
  try {
    return devUrl ? new URL(url).origin === new URL(devUrl).origin : url.startsWith('file://')
  } catch {
    return false
  }
}

/**
 * Only the clipboard write, fullscreen, local-fonts and AUDIO-ONLY media (the meetings microphone) from the app's own main frame.
 * Video, screen, canvas: frames, remote content and a missing webContents are all denied.
 */
export function permissionAllowed(permission: string, d: PermDetails | undefined, hasWebContents: boolean, devUrl?: string): boolean {
  if (permission === 'clipboard-sanitized-write') return true
  if (permission === 'local-fonts') return hasWebContents && d?.isMainFrame === true && isAppUrl(d.requestingUrl, devUrl) // Settings > Appearance font list
  if (permission === 'fullscreen') return hasWebContents && d?.isMainFrame === true && isAppUrl(d.requestingUrl, devUrl) // ScreenCard's Full screen
  if (permission !== 'media' || !d || !hasWebContents) return false
  if (d.isMainFrame !== true || !isAppUrl(d.requestingUrl, devUrl)) return false
  if (d.mediaTypes) return d.mediaTypes.includes('audio') && !d.mediaTypes.includes('video')
  return d.mediaType === 'audio'
}
