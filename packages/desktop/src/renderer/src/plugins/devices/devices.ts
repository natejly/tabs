import type { BindStatus, CommandsSetting, Device, DeviceKind, LocalServing, PairBack, PairGrant, PermissionLevel, Settings, TailnetComputer } from '@tabs/protocol'
import { t } from '../../../../shared/i18n'

export const pairLink = (url: string, code: string) => `boathouse://pair?url=${encodeURIComponent(url)}&code=${code}`

export const deviceKindLabel = (k: DeviceKind) => (k === 'home' ? 'Home' : k === 'phone' ? 'Phone' : 'Computer')

/** Settings > Serving badge for a paired device; undefined for rows that have no grant (the home computer). */
export const grantLabel = (g: PairGrant | undefined): string | undefined => (g === 'owner' ? 'Full control' : g === 'device' ? 'Limited' : undefined)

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
  off: `${name} cannot open this computer's own server yet. Turn on "Let other computers use this server" at the top of Settings > Serving, then press Pair both ways.`,
  old: `It works one way: update Tabs on ${name}, then press Pair both ways.`,
  limited: `${name} gave this computer limited access, so it works one way. Pair with an "Add a computer" code from there for both.`,
  same: `It works one way: ${name} has the same id as another computer that uses this one, so it cannot use it too.`,
  ended: t("{name} does not take this computer's sign-in any more. To pair again, use a code from it.", { name }),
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

/** Every place that opens the server says this next to its button: the server then takes it that the owner knows (`told`). */
export const pairsAlone = (): string => t('Your own computers can then pair with this one by themselves, and run Bots and commands on it.')

/** "Let other computers use this server", in words. The app keeps trying the last two by itself (main/localserving.ts keepAddress). */
export function servingText(s: LocalServing): string {
  if (s.state === 'on') return `${t('On at {address}.', { address: s.address ?? '' })}${s.reachable ? '' : ` ${t('(not reachable from here)')}`} ${t('Computers you add can run Bots, tools and coding sessions for this server.')}`
  if (s.state === 'no-tailscale') return t('Tailscale is not installed on this computer.')
  if (s.state === 'no-address') return t('Tailscale has no address yet. Sign in to Tailscale first.')
  if (s.state === 'server-down') return t('This computer’s own server is not running.')
  return `${s.state === 'off' ? t('Off. Only this computer can use its server.')
    : s.state === 'taken' ? t('Another program is using the address your other computers would use. Close it, then try again.')
    : s.address ? t('This computer has a new Tailscale address. Tabs moves its server there by itself, usually within a minute.')
    : t('Turned on, but not open yet. Tabs tries again every minute.')}${s.autoPair ? ` ${t('Once it is open, your other computers pair with this one by themselves, as described below.')}` : ''}`
}

/** What a row under Your other computers says. `back`: the other direction can be offered. `said`: the main process's own words for this one, ready to show. */
export function computerText(c: TailnetComputer, back: boolean, said?: string): string {
  return c.paired && said && (c.online || c.inside) ? said
    : c.inside && c.backendId ? t('That computer removed this one, but it can still use this computer: run Bots and commands here.')
    : c.inside ? t('Not in your list, but it can still use this computer: run Bots and commands here.')
    : !c.online ? t('Offline')
    : c.paired && c.alone === 'down' ? t("Paired: this computer can use it. This computer's own server is not running, so Tabs can't check if it can use this one too.")
    : c.both ? t('Paired. Each can run Bots and coding sessions on the other.')
    : c.paired && c.alone === 'soon' ? t('Paired. The other direction follows by itself.')
    : c.paired ? (back ? t('Paired one way: this computer can use it. Let it open this computer\'s server too?') : t('Already paired'))
    : !c.url ? t('Tabs is not open to other computers there. On that computer, turn on "Let other computers use this server" in Settings > Serving.')
    : c.removed && c.backendId ? t('That computer removed this one. To pair again, use a code from it.')
    : c.removed ? t('Removed, so it does not pair by itself. To pair again, use a code from that computer.')
    : c.twin === '' ? t('It has the same id as this computer, so the two cannot pair. Its Tabs data may be a copy of this one.')
    : c.alone === 'closed' ? t('Ready. To pair without a code, turn on "Let other computers use this server" on this computer too.')
    : c.twin ? t('It has the same id as {name}: its Tabs data may be a copy. Press Pair to add it as a server of its own.', { name: c.twin })
    : c.alone === 'soon' ? t('Pairs by itself in a moment.')
    : c.auto ? said || t('Ready. Pairs without a code.')
    : t('Ready. Needs a code from that computer.')
}

/** What the pairing screen says. The main text never names a network tool. */
export function pairGate(
  ts: { installed: boolean; connected: boolean; funnel: boolean } | null,
  opts: { checking: boolean; local: boolean | null; canCheck: boolean; dev: boolean; /** phoneReach's answer. */ at?: string; /** Own computers do not pair by themselves here. */ noPairs?: boolean },
): PairGate {
  if (opts.local === false) return { text: 'Pair a phone from the computer Tabs runs on.' }
  if (opts.checking) return { text: 'Checking…' }
  if (!opts.canCheck || !ts) return { text: 'Pairing is not available here.' }
  if (!ts.installed) return { text: opts.dev ? 'Install Tailscale on this computer first, then press Check again.' : 'Pairing needs a free private-network app on this computer, and it is not installed yet. Install it, open it and sign in, then press Check again.', recheck: true }
  if (!ts.connected) return { text: opts.dev ? 'Open Tailscale and sign in, then press Check again.' : 'The private-network app is installed but not signed in. Open it, sign in, then press Check again.', recheck: true }
  if (ts.funnel) return { text: opts.dev ? 'Funnel is on. Tabs only pairs over your tailnet. Run tailscale funnel off.' : 'Phone access is open to the public internet. Turn that off, then try again.' }
  if (!opts.at) return {
    text: [t('Your phone cannot reach this computer yet. Turn on access to let your phone and your other computers reach Tabs privately.'), ...(opts.noPairs ? [] : [pairsAlone()]), t('Nothing is opened to the public internet.')].join(' '),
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
