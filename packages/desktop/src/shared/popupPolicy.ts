// Pure half of browser popups (main/popups.ts wires it to Electron): when a window.open counts as user-initiated, where a popup goes, and what its address strip says.

/** Chrome's transient user activation lasts about five seconds. */
export const GESTURE_MS = 5000
export const gestureActive = (last: number | undefined, now: number): boolean => last !== undefined && now - last >= 0 && now - last <= GESTURE_MS

/** Height of the popup's origin strip (the page sits under it; the requested size is the page's). */
export const POPUP_BAR_H = 34

type Box = { x: number; y: number; width: number; height: number }
/** Window bounds for a popup whose page is `w` x `h`, centered over `parent` and kept inside the display's work area (the page shrinks before the window leaves the screen). */
export function popupBounds(w: number, h: number, parent: Box, work: Box): Box {
  const width = Math.min(w, work.width), height = Math.min(h + POPUP_BAR_H, work.height)
  const x = Math.round(Math.min(Math.max(parent.x + (parent.width - width) / 2, work.x), work.x + work.width - width))
  const y = Math.round(Math.min(Math.max(parent.y + (parent.height - height) / 2, work.y), work.y + work.height - height))
  return { x, y, width, height }
}

/** What the strip shows: scheme-less origin for https, the scheme kept for anything else, and whether it is a secure page (the lock). Never the path or query: those are what phishing pages dress up. */
export function originStrip(url: string): { text: string; secure: boolean } {
  try {
    const u = new URL(url)
    if (u.protocol === 'https:') return { text: u.host, secure: true }
    if (u.protocol === 'http:') return { text: `http://${u.host}`, secure: false }
  } catch { /* blank or unparsable */ }
  return { text: url === '' || url === 'about:blank' ? 'Loading…' : 'Not a web page', secure: false }
}

/** The sites the owner chose to always allow popups from (registrable domains). */
export const popupAllowed = (allow: readonly string[], site: string | null): boolean => site !== null && allow.includes(site)
export const withPopupAllowed = (allow: readonly string[], site: string): string[] => (allow.includes(site) ? [...allow] : [...allow, site].slice(-500))
