import { formatRelative } from '../../lib/format'

export interface ChromeStatus {
  connected: boolean; active: boolean; stopped: boolean; extensionPaired: boolean; sites: string[]
  /** null = the extension never said (older build): never treated as missing permission. */
  granted: boolean | null
  lastClose: { lastCloseCode: number | null; at: number } | null
  lastSeenAt: number | null
}

/** The one-word state shown beside the dot in Apps > Your Chrome (same words as the extension popup). */
export function chromeLabel(s: ChromeStatus | null, now = Date.now()): { label: string; tone: 'ok' | 'working' | 'idle' | 'bad' } {
  if (!s || !s.connected) return { label: s?.lastSeenAt ? `Not connected, last seen ${formatRelative(s.lastSeenAt, now)}` : 'Not connected', tone: s?.extensionPaired ? 'bad' : 'idle' }
  if (s.granted === false) return { label: 'Needs permission', tone: 'bad' }
  if (s.stopped) return { label: 'Stopped', tone: 'idle' }
  return s.active ? { label: 'Controlling a tab', tone: 'working' } : { label: 'Connected — ready', tone: 'ok' }
}
