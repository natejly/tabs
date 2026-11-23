import type { Device, DeviceKind, Settings } from '@boathouse/protocol'

export const pairLink = (url: string, code: string) => `boathouse://pair?url=${encodeURIComponent(url)}&code=${code}`

export const deviceKindLabel = (k: DeviceKind) => (k === 'home' ? 'Home' : k === 'phone' ? 'Phone' : 'Computer')

/** The port of the server this app talks to ("" when the URL has none or does not parse). */
export const portOf = (url: string | undefined): string => { try { return url ? new URL(url).port : '' } catch { return '' } }

export interface PairGate { text: string; command?: string; action?: 'serve' | 'code' }

/** What the pairing screen says. The shell command is Dev-only; the main text never names a network tool. */
export function pairGate(
  ts: { installed: boolean; connected: boolean; funnel: boolean; serveUrl?: string } | null,
  opts: { checking: boolean; local: boolean | null; canCheck: boolean; dev: boolean; /** The real server port; without it the command asks for it instead of guessing. */ port?: string },
): PairGate {
  if (opts.local === false) return { text: 'Pair a phone from the computer Tabs runs on.' }
  if (opts.checking) return { text: 'Checking…' }
  if (!opts.canCheck || !ts) return { text: 'Pairing is not available here.' }
  if (!ts.installed) return { text: opts.dev ? 'Install Tailscale on this Mac first.' : 'This Mac is not ready to reach your phone yet.' }
  if (!ts.connected) return { text: opts.dev ? 'Open Tailscale and sign in.' : 'Sign in on this Mac, then try again.' }
  if (ts.funnel) return { text: opts.dev ? 'Funnel is on. Tabs only pairs over your tailnet. Run tailscale funnel off.' : 'Phone access is open to the public internet. Turn that off, then try again.' }
  if (!ts.serveUrl) return {
    text: opts.dev ? 'Tabs is not reachable on your tailnet yet.' : 'Your phone cannot reach this Mac yet.',
    ...(opts.dev ? { command: `tailscale serve --bg ${opts.port || '<server port>'}` } : {}),
    action: 'serve',
  }
  return { text: '', action: 'code' }
}

/** Label of the device Bots run on by default: the chosen one, else the home device. */
export function agentBoxLabel(settings: Pick<Settings, 'agentBox'>, devices: Device[]): string {
  const d = settings.agentBox ? devices.find((x) => x.id === settings.agentBox) : devices.find((x) => x.kind === 'home')
  return d?.label ?? (settings.agentBox ? 'Unknown device' : 'Home')
}
