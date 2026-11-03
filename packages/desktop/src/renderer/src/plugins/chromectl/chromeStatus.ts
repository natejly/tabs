export interface ChromeStatus { connected: boolean; active: boolean; stopped: boolean; extensionPaired: boolean; sites: string[] }

/** The one-word state shown beside the dot in Apps > Your Chrome (same words as the extension popup). */
export function chromeLabel(s: ChromeStatus | null): { label: string; tone: 'ok' | 'working' | 'idle' | 'bad' } {
  if (!s || !s.connected) return { label: 'Not connected', tone: s?.extensionPaired ? 'bad' : 'idle' }
  if (s.stopped) return { label: 'Stopped', tone: 'idle' }
  return s.active ? { label: 'Controlling a tab', tone: 'working' } : { label: 'Connected — ready', tone: 'ok' }
}
