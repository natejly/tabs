import type { SitePermKind } from '@boathouse/protocol'
// Words for a site permission, shared by main (tests) and the renderer (the prompt, Settings).
export const KIND_LABEL: Record<SitePermKind, string> = { camera: 'Camera', microphone: 'Microphone', geolocation: 'Location', notifications: 'Notifications', 'clipboard-read': 'Clipboard' }
const USE: Partial<Record<SitePermKind, string>> = { camera: 'camera', microphone: 'microphone', geolocation: 'location' }
const list = (l: string[]): string => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : (l[0] ?? ''))
/** What follows "<origin> wants to": "use your camera and microphone", "know your location", "show notifications", "read your clipboard". */
export function wantsText(kinds: readonly SitePermKind[]): string {
  const use = kinds.filter((k) => USE[k]).map((k) => USE[k]!)
  const parts = [...(use.length ? [`use your ${list(use)}`] : []), ...(kinds.includes('notifications') ? ['show notifications'] : []), ...(kinds.includes('clipboard-read') ? ['read your clipboard'] : [])]
  return list(parts)
}
