import type { BindStatus, CommandsSetting, Device, DeviceKind, PairBack, PairGrant, PermissionLevel, Settings } from '@boathouse/protocol'

export const pairLink = (url: string, code: string) => `boathouse://pair?url=${encodeURIComponent(url)}&code=${code}`

export const deviceKindLabel = (k: DeviceKind) => (k === 'home' ? 'Home' : k === 'phone' ? 'Phone' : 'Computer')

/** Settings > Serving badge for a paired device; undefined for rows that have no grant (the home computer). */
export const grantLabel = (g: PairGrant | undefined): string | undefined => (g === 'owner' ? 'Full control' : g === 'device' ? 'Limited' : undefined)

/** The phone that was not there before (`before`: every device id then), once the server lists it. */
export const freshPhone = (before: ReadonlySet<string>, now: readonly Pick<Device, 'id' | 'kind' | 'label'>[]): Pick<Device, 'id' | 'label'> | undefined => now.find((d) => d.kind === 'phone' && !before.has(d.id))

/**
 * What was typed or pasted in the address box of "Pair another computer": a join link (it carries its own code), the terminal command from Add a computer or `pnpm pair` (address and code), or an address.
 * A phone's pair link gives its address only: its code is typed by hand, as when the link is opened.
 */
export function pairInput(raw: string): { link: string } | { url: string; code?: string } {
  const s = raw.trim()
  const link = /boathouse:\/\/join\?\S+/i.exec(s)
  if (link) return { link: link[0] }
  const cmd = /\bjoin\s+(\S+)\s+(\d{8}|\d{6})(?!\d)/.exec(s)
  if (cmd) return { url: cmd[1]!, code: cmd[2]! }
  const pair = /boathouse:\/\/pair\?\S+/i.exec(s)
  if (pair) try { return { url: new URL(pair[0]).searchParams.get('url') ?? '' } } catch { /* shown as typed */ }
  return { url: s }
}
/** A code as typed or pasted (`9221 3017`, `9221-3017`) to its digits. */
export const codeDigits = (raw: string): string => raw.replace(/\D/g, '').slice(0, 8)

/** What this computer was granted, said after pairing succeeds (the code's minter chose it on the server). */
export const pairedText = (host: string, grant: PairGrant | undefined, secrets: boolean | undefined): string =>
  `Paired. ${grant === 'owner' ? `Full control of ${host}` : `Limited access to ${host}`}${secrets ? ', and it can use saved secrets' : ''}. Switch to it any time under Servers.`

/** What came of setting up the other direction, and what to do about it. */
export const backText = (name: string, back: PairBack | undefined): string => ({
  both: `${name} and this computer can now use each other.`,
  asked: `To finish, answer the question Tabs is showing on ${name}. Until then it works one way.`,
  waiting: `${name} has not answered yet. Open Tabs there and it finishes by itself.`,
  off: 'It works one way: other computers cannot use this one yet. Turn on "Let other computers use this server" below, then press Pair both ways.',
  old: `It works one way: update Tabs on ${name}, then press Pair both ways.`,
  limited: `${name} gave this computer limited access, so it works one way. Pair with an "Add a computer" code from there for both.`,
  failed: 'The other direction did not work. Press Pair both ways to try again.',
} satisfies Record<PairBack, string>)[back ?? 'failed']

/** host[:port] of a URL, or the text as typed when it does not parse. */
export const hostOf = (url: string): string => { try { return new URL(url).host } catch { return url } }

/** The port of the server this app talks to ("" when the URL has none or does not parse). */
export const portOf = (url: string | undefined): string => { try { return url ? new URL(url).port : '' } catch { return '' } }

export interface PairGate { text: string; action?: 'open' | 'code'; /** Offer "Check again": the fix happens outside Tabs. */ recheck?: boolean }

/** Where a phone reaches this server: the address it already publishes over https, else its private-network listener. */
export const phoneReach = (ts: { serveUrl?: string } | null, bind: BindStatus | null, port: string): string | undefined =>
  ts?.serveUrl ?? (bind?.tailnetIp && bind.hosts.includes(bind.tailnetIp) ? `http://${bind.tailnetIp}${port ? `:${port}` : ''}` : undefined)

/** What the pairing screen says. The main text never names a network tool. */
export function pairGate(
  ts: { installed: boolean; connected: boolean; funnel: boolean } | null,
  opts: { checking: boolean; local: boolean | null; canCheck: boolean; dev: boolean; /** phoneReach's answer. */ at?: string },
): PairGate {
  if (opts.local === false) return { text: 'Pair a phone from the computer Tabs runs on.' }
  if (opts.checking) return { text: 'Checking…' }
  if (!opts.canCheck || !ts) return { text: 'Pairing is not available here.' }
  if (!ts.installed) return { text: opts.dev ? 'Install Tailscale on this computer first, then press Check again.' : 'Pairing needs a free private-network app on this computer, and it is not installed yet. Install it, open it and sign in, then press Check again.', recheck: true }
  if (!ts.connected) return { text: opts.dev ? 'Open Tailscale and sign in, then press Check again.' : 'The private-network app is installed but not signed in. Open it, sign in, then press Check again.', recheck: true }
  if (ts.funnel) return { text: opts.dev ? 'Funnel is on. Tabs only pairs over your tailnet. Run tailscale funnel off.' : 'Phone access is open to the public internet. Turn that off, then try again.' }
  if (!opts.at) return {
    text: 'Your phone cannot reach this computer yet. Turn on access to let your phone and your other computers reach Tabs privately. Nothing is opened to the public internet.',
    action: 'open',
  }
  return { text: '', action: 'code' }
}

/** Label of the device Bots run on by default: the chosen one, else the home device. */
export function agentBoxLabel(settings: Pick<Settings, 'agentBox'>, devices: Device[]): string {
  const d = settings.agentBox ? devices.find((x) => x.id === settings.agentBox) : devices.find((x) => x.kind === 'home')
  return d?.label ?? (settings.agentBox ? 'Unknown device' : 'Home')
}

/** "sliger-ubuntu", or "this computer" until the server says (an older server has no name). */
export const instanceLabel = (i: { name: string } | null | undefined): string => i?.name || 'this computer'

/** The Commands choices for one computer, worded with real names. `match` and `own` read differently on each machine. */
export function commandsChoices(d: Pick<Device, 'label' | 'commands'>): { value: CommandsSetting; label: string }[] {
  const f = d.commands?.follows
  return [
    { value: 'match', label: f ? `Match ${f.name}` : 'Match the other computer' },
    { value: 'own', label: `As set on ${d.label}` },
    { value: 'ask', label: 'Ask every time' },
    { value: 'always', label: 'Always allow' },
    { value: 'never', label: 'Never' },
  ]
}
export const levelLabel = (l: PermissionLevel): string => (l === 'ask' ? 'Ask every time' : l === 'always' ? 'Always allow' : 'Never')
/** One line under the choice, when the choice does not already say it: what applies now, and when the computer's own ceiling lowered it. */
export const commandsNote = (d: Pick<Device, 'label' | 'commands'>): string => {
  const c = d.commands
  if (!c || (c.setting === c.level && !c.capped)) return ''
  return `Now: ${levelLabel(c.level)}${c.capped ? `, because ${d.label} has its own lower limit` : ''}.`
}

/** The "Run work on" select as one value: a machine id, or Cloud / Local / Auto. */
export type RunOnValue = 'default' | 'auto' | 'cloud' | 'local' | `machine:${string}`
export const runOnOf = (o: { agentBox?: string | null; runOn?: string | null }, fallback: 'default' | 'auto' = 'default'): RunOnValue => (o.agentBox ? `machine:${o.agentBox}` : o.runOn === 'cloud' || o.runOn === 'local' ? o.runOn : fallback)
/** What to send for a pick. `default` (a Bot following Settings) and `auto` clear both. */
export const runOnPatch = (v: RunOnValue): { agentBox: string | null; runOn: 'cloud' | 'local' | null } =>
  v.startsWith('machine:') ? { agentBox: v.slice(8), runOn: null } : v === 'cloud' || v === 'local' ? { agentBox: null, runOn: v } : { agentBox: null, runOn: null }
export const runOnLabelOf = (v: string, devices: Pick<Device, 'id' | 'label'>[]): string =>
  v === 'cloud' ? 'Cloud' : v === 'local' ? 'Local' : v.startsWith('machine:') ? devices.find((d) => d.id === v.slice(8))?.label ?? 'Unknown computer' : 'Auto'

/** The Remove button on a computer row: shown for computers (never home or phones), enabled only while it is offline (the server refuses an online one). */
export function removeMachineState(d: Pick<Device, 'kind' | 'online' | 'label'>): { show: boolean; disabled: boolean; title: string } {
  if (d.kind !== 'computer') return { show: false, disabled: true, title: '' }
  return d.online
    ? { show: true, disabled: true, title: `${d.label} is online. Remove it once it is offline.` }
    : { show: true, disabled: false, title: `Forget ${d.label} from this list` }
}
