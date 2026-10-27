import type { AppRow, PermKind, PermsStatus, ProviderId, ProviderInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { COLORS } from '../../lib/bean'
import { Banner, Field } from '../../ui'
import { PairDevice } from '../../pages/SettingsDevices'
import { AppIcon } from '../apps/AppIcon'
import { NAME_MAX, ROLE_MAX, botNameOk, type BotDraft } from './bot'
import { CARD_COPY, imessageComingSoon, onboardingCards } from './cards'
import { FIELD_MAX, type About } from './profile'
import { PhoneAccess } from './PhoneAccess'

const PALETTE = Object.entries(COLORS)
export const DEFAULT_BOT: BotDraft = { name: '', color: PALETTE[0]![1], role: '' }

export function AboutStep({ about, set }: { about: About; set(a: About): void }) {
  return (
    <>
      <p className="hint">Every Bot will know this. It is saved to your shared memory; change it anytime there. Optional.</p>
      <Field label="Your name">{(id) => <input id={id} autoFocus maxLength={FIELD_MAX} value={about.name} onChange={(e) => set({ ...about, name: e.target.value })} />}</Field>
      <Field label="Where are you based?">{(id) => <input id={id} maxLength={FIELD_MAX} value={about.basedIn} onChange={(e) => set({ ...about, basedIn: e.target.value })} />}</Field>
      <Field label="What do you do?">{(id) => <input id={id} maxLength={FIELD_MAX} value={about.does} onChange={(e) => set({ ...about, does: e.target.value })} />}</Field>
    </>
  )
}

const NOTIF_KEY = 'boathouse.notifAsked'
// Electron cannot read the notification grant, so remember across launches that the test notification was shown.
const notifAsked = (): boolean => { try { return localStorage.getItem(NOTIF_KEY) === '1' } catch { return false } }
const markNotifAsked = () => { try { localStorage.setItem(NOTIF_KEY, '1') } catch { /* private mode: asks again next time */ } }
export const withNotif = (s: PermsStatus): PermsStatus => (s.notifications === 'unknown' && notifAsked() ? { ...s, notifications: 'granted' } : s)

const KEY_PROVIDERS: ProviderId[] = ['anthropic', 'openai', 'fireworks']

/** ChatGPT sign-in or an API key; each action reloads what is connected. */
export function ModelsStep() {
  const [providers, setProviders] = useState<ProviderInfo[]>([])
  const [chatgpt, setChatgpt] = useState<{ status: string; sharing: boolean; email?: string } | null>(null)
  const [pick, setPick] = useState<ProviderId>('anthropic')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => {
    api.providers().then(setProviders).catch(() => {})
    api.chatgpt().then(setChatgpt).catch(() => setChatgpt(null))
  }, [])
  useEffect(load, [load])
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await f(); load() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const plan = chatgpt?.status === 'connected' && chatgpt.sharing
  const keyed = providers.filter((p) => p.id !== 'local' && p.connected)
  return (
    <>
      <p className="hint">Boathouse needs a model to think with. Use your ChatGPT plan or an API key; either one is enough.</p>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <div className="card row gap ob-card">
        <span className="grow stack"><strong>ChatGPT</strong><span className="hint">{plan ? `Signed in${chatgpt?.email ? ` as ${chatgpt.email}` : ''}` : 'Use your ChatGPT plan, no API key.'}</span></span>
        {plan ? <span className="badge ok">Connected</span> : <button className="btn primary" disabled={busy} aria-busy={busy} onClick={() => void run(() => api.connectApp('chatgpt', { step: 'start' }))}>Sign in with ChatGPT</button>}
      </div>
      <form className="stack gap" onSubmit={(e) => { e.preventDefault(); if (key.trim().length >= 8) void run(async () => { await api.setProviderKey(pick, key.trim()); setKey('') }) }}>
        <Field label="Provider">
          {(id) => <select id={id} value={pick} onChange={(e) => setPick(e.target.value as ProviderId)}>
            {KEY_PROVIDERS.map((p) => {
              const info = providers.find((x) => x.id === p)
              return <option key={p} value={p}>{info?.name ?? p}{info?.connected ? ' (connected)' : ''}</option>
            })}
          </select>}
        </Field>
        <Field label="API key">{(id) => <input id={id} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />}</Field>
        <div><button className="btn" type="submit" disabled={busy || key.trim().length < 8}>Save key</button></div>
      </form>
      {keyed.map((p) => <div key={p.id} className="hint">✓ {p.name} key saved{p.last4 ? ` (…${p.last4})` : ''}</div>)}
    </>
  )
}

/** Google first, then whatever else is offered. `rows` is polled by the parent. */
export function AppsStep({ rows, connect }: { rows: AppRow[]; connect(id: string, go: boolean): void }) {
  const google = rows.find((r) => r.id === 'google')
  const others = onboardingCards(rows).filter((r) => r.id !== 'google')
  return (
    <>
      <p className="hint">Optional. Connect only what you want; your Bots ask before they send anything.</p>
      {google && (
        <div className="card row gap ob-card">
          <AppIcon icon={google.icon} name="Google Workspace" homepage={google.homepage} />
          <span className="grow stack"><strong>Google Workspace</strong><span className="hint">{CARD_COPY.google}</span></span>
          {google.state === 'ready' ? <span className="badge ok">Connected</span> : <button className="btn primary" onClick={() => connect('google', google.state === 'needs_connection')}>{google.state === 'needs_connection' ? 'Connect Google' : 'Needs attention'}</button>}
        </div>
      )}
      {others.map((r) => (
        <div key={r.id} className="card row gap ob-card">
          <AppIcon icon={r.icon} name={r.name} homepage={r.homepage} />
          <span className="grow stack"><strong>{r.name}</strong><span className="hint">{CARD_COPY[r.id] ?? r.description}</span></span>
          <button className="btn" onClick={() => connect(r.id, r.state === 'needs_connection')}>{r.state === 'needs_connection' ? 'Connect' : 'Needs attention'}</button>
        </div>
      ))}
      {imessageComingSoon(rows) && (
        <div className="card row gap ob-card">
          <AppIcon icon="" name="iMessage" />
          <span className="grow stack"><strong>iMessage</strong><span className="hint">Read and reply to texts from your Mac.</span></span>
          <button className="btn" disabled>Coming soon</button>
        </div>
      )}
      {rows.filter((r) => r.state === 'ready' && (r.id === 'imessage' || r.id === 'push')).map((r) => <div key={r.id} className="hint">✓ {r.name} connected</div>)}
    </>
  )
}

const PERM_ROWS: { kind: PermKind; name: string; why: string }[] = [
  { kind: 'mic', name: 'Microphone', why: 'Talk to your Bots.' },
  { kind: 'notifications', name: 'Notifications', why: 'Hear when a Bot needs you.' },
  { kind: 'files', name: 'Files (Full Disk Access)', why: 'Let Bots read files you point them at, anywhere on this Mac.' },
]

export function PermissionsStep({ status, onStatus }: { status: PermsStatus | null; onStatus(s: PermsStatus): void }) {
  const [err, setErr] = useState<string | null>(null)
  // Files and a denied mic are granted in System Settings, so look again while this step is open.
  useEffect(() => {
    const t = setInterval(() => { window.desktop.perms?.status().then(onStatus).catch(() => {}) }, 2000)
    return () => clearInterval(t)
  }, [onStatus])
  const ask = (kind: PermKind) => {
    setErr(null)
    if (kind === 'mic' && status?.mic === 'denied') return void window.desktop.voice?.openMicSettings().catch((e) => setErr(errText(e)))
    window.desktop.perms?.ask(kind).then((r) => { if (kind === 'notifications') markNotifAsked(); onStatus(r) }).catch((e) => setErr(errText(e)))
  }
  return (
    <>
      <p className="hint">Boathouse asks macOS for these. Each is optional and you can change them later in System Settings.</p>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {PERM_ROWS.map((p) => {
        const st = status?.[p.kind] ?? 'unknown'
        return (
          <div key={p.kind} className="card row gap ob-card">
            <span className="grow stack"><strong>{p.name}</strong><span className="hint">{p.why}</span></span>
            {st === 'granted' ? <span className="badge ok">Granted</span>
              : <button className="btn" onClick={() => ask(p.kind)}>{p.kind === 'files' || (p.kind === 'mic' && st === 'denied') ? 'Open Settings' : 'Grant'}</button>}
          </div>
        )
      })}
    </>
  )
}

export function PhoneStep() {
  return (
    <>
      <p className="hint">Optional. Install the Boathouse iPhone app, then pair it with a code. This uses Tailscale, so nothing is public.</p>
      <PhoneAccess kind="row" />
      <PairDevice />
    </>
  )
}

export function BotStep({ bot, set, templates, made, pickTemplate, busy }: {
  bot: BotDraft; set(b: BotDraft): void; templates: { id: string; label: string; description: string }[]
  made: string | null; pickTemplate(id: string): void; busy: boolean
}) {
  const nameBad = bot.name.trim() !== '' && !botNameOk(bot.name)
  return (
    <>
      <p className="hint">{made ? `${made} is ready.` : 'Boathouse is your main Bot. Add another with its own job, or skip.'}</p>
      {templates.map((t) => (
        <div key={t.id} className="card row gap ob-card">
          <span className="grow stack"><strong>{t.label}</strong><span className="hint">{t.description}</span></span>
          <button className="btn" disabled={busy} onClick={() => pickTemplate(t.id)}>Add</button>
        </div>
      ))}
      <p className="hint">Or make your own:</p>
      <Field label="Name" error={nameBad ? `At most ${NAME_MAX} characters` : undefined}>{(id) => <input id={id} maxLength={NAME_MAX + 10} value={bot.name} onChange={(e) => set({ ...bot, name: e.target.value })} />}</Field>
      <Field label="Color">
        <div className="ob-swatches" role="radiogroup" aria-label="Color">
          {PALETTE.map(([n, hex]) => <button key={n} type="button" role="radio" aria-checked={bot.color === hex} aria-label={n} title={n} className={bot.color === hex ? 'on' : ''} style={{ background: hex }} onClick={() => set({ ...bot, color: hex })} />)}
        </div>
      </Field>
      <Field label="What should it help with? (optional)">{(id) => <input id={id} maxLength={ROLE_MAX} placeholder="Keep my inbox and calendar in order" value={bot.role} onChange={(e) => set({ ...bot, role: e.target.value })} />}</Field>
    </>
  )
}

export const TOUR: { id: string; title: string; body: string; show: string }[] = [
  { id: 'palette', title: 'Command palette (⌘K)', body: 'Jump to any Bot, chat, file or setting, and run commands, from one box.', show: 'Open it' },
  { id: 'files', title: 'Files', body: 'Everything your Bots write is kept in the Library. Open, edit and export it there.', show: 'Show me' },
  { id: 'approvals', title: 'Approvals', body: 'Bots ask before risky actions. Decide what they may do alone, and review what is waiting.', show: 'Show me' },
]

export function TourStep({ show }: { show(id: string): void }) {
  return (
    <>
      <p className="hint">Three places worth knowing.</p>
      {TOUR.map((t) => (
        <div key={t.id} className="card row gap ob-card">
          <span className="grow stack"><strong>{t.title}</strong><span className="hint">{t.body}</span></span>
          <button className="btn" onClick={() => show(t.id)}>{t.show}</button>
        </div>
      ))}
    </>
  )
}
