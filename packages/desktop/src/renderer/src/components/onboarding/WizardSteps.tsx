import type { AppRow, PermKind, PermsStatus } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { COLORS } from '../../lib/bean'
import { Banner } from '../../ui'
import { PairDevice } from '../../plugins/devices/SettingsDevices'
import { AppIcon } from '../apps/AppIcon'
import type { BotDraft } from './bot'
import { CARD_COPY, imessageComingSoon, onboardingCards } from './cards'
import { ObHead } from './Head'
import { PhoneAccess } from './PhoneAccess'

const PALETTE = Object.entries(COLORS)
export const DEFAULT_BOT: BotDraft = { name: '', color: PALETTE[0]![1], role: '' }

const NOTIF_KEY = 'boathouse.notifAsked'
// Electron cannot read the notification grant, so remember across launches that the test notification was shown.
const notifAsked = (): boolean => { try { return localStorage.getItem(NOTIF_KEY) === '1' } catch { return false } }
const markNotifAsked = () => { try { localStorage.setItem(NOTIF_KEY, '1') } catch { /* private mode: asks again next time */ } }
export const withNotif = (s: PermsStatus): PermsStatus => (s.notifications === 'unknown' && notifAsked() ? { ...s, notifications: 'granted' } : s)

/** Google first, then whatever else is offered. `rows` is polled by the parent. */
export function AppsStep({ rows, connect }: { rows: AppRow[]; connect(id: string, go: boolean): void }) {
  const google = rows.find((r) => r.id === 'google')
  const others = onboardingCards(rows).filter((r) => r.id !== 'google')
  return (
    <>
      <ObHead mood={google?.state === 'ready' ? 'happy' : 'idle'} headline="Plug in your apps" line="Optional. Bots ask before they send anything." />
      <div className="ob-list">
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
      </div>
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
  const all = PERM_ROWS.every((p) => status?.[p.kind] === 'granted')
  return (
    <>
      <ObHead mood={all ? 'happy' : 'idle'} headline="Permissions" line="Each is optional. Change them later in System Settings." />
      <div className="ob-list">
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
      </div>
    </>
  )
}

export function PhoneStep() {
  return (
    <>
      <ObHead mood="idle" headline="iPhone" line="Optional. Install the iPhone app and pair it with a code. Uses Tailscale, so nothing is public." />
      <div className="ob-list">
        <div className="card ob-card"><PhoneAccess kind="row" /></div>
        <div className="card ob-card"><PairDevice /></div>
      </div>
    </>
  )
}

export const TOUR: { id: string; title: string; body: string; show: string }[] = [
  { id: 'omnibox', title: 'Open anything (⌘N)', body: 'Open Bots, chats and files, create things, search, and run commands (type > for commands).', show: 'Open it' },
  { id: 'files', title: 'Files', body: 'Files your Bots write are kept in the Library.', show: 'Open' },
  { id: 'approvals', title: 'Approvals', body: 'Set what Bots may do alone and review requests waiting on you.', show: 'Open' },
]

export function TourStep({ show }: { show(id: string): void }) {
  return (
    <>
      <ObHead mood="happy" headline="A quick look around" line="Three places to know." />
      <div className="ob-list">
        {TOUR.map((t) => (
          <div key={t.id} className="card row gap ob-card">
            <span className="grow stack"><strong>{t.title}</strong><span className="hint">{t.body}</span></span>
            <button className="btn" onClick={() => show(t.id)}>{t.show}</button>
          </div>
        ))}
      </div>
    </>
  )
}
