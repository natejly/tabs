import type { AppRow } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { api, type GoogleAccount, type GoogleBotPrefs, type GoogleCalendar, type GoogleClientInfo, type GoogleLevel } from '../../api'
import { useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { ACCESS, ACCOUNT_COLORS, botsUsing, colorName, colorVar, DEFAULT_HOLD, defaultChoices, googleClientError, HOLD_OPTIONS, levelLabel, toggleAllowed } from './accountsLib'
import { ErrorBanner, Sec } from '../../pages/common'
import { Avatar, Field, Spinner, Button, Checkbox } from '../../ui'
import { AccountChip, useGoogleAccounts } from './accounts'
import { signIn } from '../../components/apps/signIn'
import { t } from '../../../../shared/i18n'
import { SecretSourceInput } from '../secrets/SecretSourceInput'

type Save = (fn: () => Promise<unknown>) => Promise<void>

/** Which of the account's calendars Bots read. Defaults to Google's own "selected" flag; a change is an override that saves at once. */
function CalendarList({ accountId }: { accountId: string }) {
  const [open, setOpen] = useState(false)
  const [cals, setCals] = useState<GoogleCalendar[] | null>(null)
  const [err, setErr] = useState<unknown>(null)
  useEffect(() => {
    if (!open) return
    let live = true
    api.googleCalendars(accountId).then((c) => { if (live) setCals(c) }).catch((e) => { if (live) setErr(e) })
    return () => { live = false }
  }, [open, accountId])
  const toggle = (c: GoogleCalendar, included: boolean) => {
    setCals((l) => l && l.map((x) => (x.id === c.id ? { ...x, included } : x)))
    api.setGoogleCalendar(accountId, c.id, included === c.googleSelected ? null : included).catch((e) => { setErr(e); setCals((l) => l && l.map((x) => (x.id === c.id ? c : x))) })
  }
  return (
    <details className="gacct-fields" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('Calendars')}</summary>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {cals === null ? open ? <Spinner label={t('Loading…')} /> : null : cals.length === 0 ? <p className="hint">{t('No calendars found.')}</p> : (
        <div className="stack">
          <span className="hint desc">{t('Bots read the checked calendars. Unchecked ones are ignored.')}</span>
          {cals.map((c) => (
            <Checkbox key={c.id} checked={c.included} onChange={(v) => toggle(c, v)} label={<><span className="acc-dot" style={{ background: c.color ?? 'var(--text-3)' }} aria-hidden="true" />{c.name}</>} />
          ))}
        </div>
      )}
    </details>
  )
}

function AccountRow({ a, hold, onHold, save, onReconnect, onRemove, busy, reconnectOff, bots, botIds, onBots }: {
  reconnectOff: boolean; a: GoogleAccount; hold: number; onHold(v: number): void; save: Save; onReconnect(a: GoogleAccount): void; onRemove(): Promise<void>; busy: boolean
  bots: { id: string; name: string }[]; botIds: string[]; onBots(ids: string[]): void
}) {
  const [label, setLabel] = useState(a.label ?? '')
  const [confirming, setConfirming] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => setLabel(a.label ?? ''), [a.label])
  useEffect(() => () => clearTimeout(timer.current), [])
  const commit = () => {
    const next = label.trim()
    if (next !== (a.label ?? '')) void save(() => api.patchGoogleAccount(a.id, { label: next || null }))
  }
  const remove = () => {
    if (!confirming) { setConfirming(true); timer.current = setTimeout(() => setConfirming(false), 6000); return }
    clearTimeout(timer.current)
    void onRemove()
  }
  return (
    <li className="gacct">
      <div className="gacct-main">
        <span className="acc-dot" style={{ background: colorVar(a.color) }} aria-hidden="true" />
        <div className="grow stack" style={{ minWidth: 0 }}>
          <strong className="truncate">{a.email}</strong>
          <span className="hint">{t('Connected {v0}', { v0: formatRelative(a.connectedAt, Date.now()) })}</span>
        </div>
        {a.invalid && <span className="badge warn">{t('Needs sign-in')}</span>}
        {a.invalid && <Button type="button" disabled={busy || reconnectOff} tip={reconnectOff ? 'Set up the OAuth client under Developer setup first' : `Sign in as ${a.email} again to replace its saved sign-in`} aria-label={`Reconnect ${a.email}`} onClick={() => onReconnect(a)} variant="primary" size="sm">{t('Reconnect')}</Button>}
        {a.needsGrant && !a.invalid && <Button type="button" disabled={busy || reconnectOff} tip={`Sign in as ${a.email} to grant the access you chose`} onClick={() => onReconnect(a)} variant="primary" size="sm">{t('Grant access in Google')}</Button>}
        {confirming
          ? <><Button type="button" disabled={busy} onClick={remove} variant="danger" size="sm">{t('Confirm remove')}</Button><Button type="button" onClick={() => setConfirming(false)} size="sm">{t('Cancel')}</Button></>
          : <Button type="button" disabled={busy} onClick={remove} variant="danger" size="sm">{t('Remove')}</Button>}
      </div>
      <div className="gacct-fields">
        <Field label={t('Label')}>{(id) => <input id={id} className="input" value={label} maxLength={30} placeholder={t('Optional, e.g. Work')} onChange={(e) => setLabel(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />}</Field>
        <Field label={t('Color')}>
          {(id) => (
            <div className="gacct-color">
              <span className="acc-dot" style={{ background: colorVar(a.color) }} aria-hidden="true" />
              <select id={id} value={a.color} onChange={(e) => void save(() => api.patchGoogleAccount(a.id, { color: e.target.value }))}>
                {!(ACCOUNT_COLORS as readonly string[]).includes(a.color) && <option value={a.color}>{a.color}</option>}
                {ACCOUNT_COLORS.map((c) => <option key={c} value={c}>{colorName(c)}</option>)}
              </select>
            </div>
          )}
        </Field>
        <Field label={t('Hold before sending')}>
          {(id) => <><select id={id} value={hold} onChange={(e) => onHold(Number(e.target.value))}>{HOLD_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select><span className="hint">{t('How long a sent email waits so you can undo it. Off sends right after you approve.')}</span></>}
        </Field>
      </div>
      <div className="gacct-fields">
        {ACCESS.map((x) => (
          <Field key={x.service} label={`${x.label} access`}>
            {(id) => <select id={id} value={a.perms?.[x.service] ?? 'full'} onChange={(e) => void save(() => api.patchGoogleAccount(a.id, { perms: { [x.service]: e.target.value as GoogleLevel } }))}>{x.levels.map((l) => <option key={l} value={l}>{levelLabel(l)}</option>)}</select>}
          </Field>
        ))}
        <Field label={t('Bots that may use it')}>
          {() => <div className="stack" role="group" aria-label={`Bots that may use ${a.email}`}>{bots.map((b) => <Checkbox key={b.id} checked={botIds.includes(b.id)} onChange={(v) => onBots(v ? [...botIds, b.id] : botIds.filter((x) => x !== b.id))} label={<>{b.name}</>} />)}</div>}
        </Field>
      </div>
      <p className="hint desc gacct-fields">{t('Read+draft cannot send; Google\'s grant still allows sending, Tabs blocks it. Lowering a level stops Tabs using it at once, but Google keeps the broader grant until you remove the account or sign in again.')}</p>
      {!a.invalid && <CalendarList accountId={a.id} />}
      {a.invalid && <p className="hint desc gacct-fields">{t('Reconnect opens Google\'s sign-in for {email} and replaces its saved sign-in. Signing in as a different account adds that one instead.', { email: a.email })}</p>}
      {confirming && <p className="hint gacct-fields" role="status">{t('Removing {email} revokes Tabs\'s access (the token) and deletes its drafts, held and queued emails and Gmail watch position. Press Confirm remove to go ahead.', { email: a.email })}</p>}
    </li>
  )
}

/** The Google Cloud OAuth client Boathouse signs in with: stored encrypted on the server, the secret is never shown again. */
function ClientSection({ info, onSaved }: { info: GoogleClientInfo | null; onSaved(i: GoogleClientInfo): void }) {
  const [editing, setEditing] = useState(false)
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const run = async (fn: () => Promise<GoogleClientInfo>) => {
    setBusy(true); setErr(null)
    try { onSaved(await fn()); setEditing(false); setConfirming(false); setClientId(''); setSecret('') } catch (e) { setErr(e) }
    setBusy(false)
  }
  const form = !info?.configured || editing
  if (info?.configured && info.source === 'env') return null // the server already has a client: nothing for the owner to set up
  return (
    <details className="dev-setup">
    <summary className="hint">{t('Developer setup')}</summary>
    <Sec title={t('Google OAuth client')}>
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {info === null ? <Spinner label={t('Loading…')} /> : form ? (
        <>
          {!info.configured && <p className="hint">{t('Tabs signs in with your own Google Cloud OAuth client. In Google Cloud console open APIs & Services → Credentials → Create credentials → OAuth client ID, choose application type Desktop app, then paste the ID and secret here.')}</p>}
          <Field label={t('Client ID')}>{(id) => <input id={id} className="input" value={clientId} placeholder={t('123-abc.apps.googleusercontent.com')} autoComplete="off" spellCheck={false} onChange={(e) => setClientId(e.target.value)} />}</Field>
          <Field label={t('Client secret')}>{(id) => <SecretSourceInput id={id} label={t('Client secret')} value={secret} onChange={setSecret} input={(p) => <input id={id} className="input" type="password" value={p.value} autoComplete="off" onChange={(e) => p.onChange(e.target.value)} />} />}</Field>
          <div className="row gap">
            <Button type="button" disabled={busy || googleClientError(clientId, secret) !== null} onClick={() => void run(() => api.setGoogleClient({ clientId: clientId.trim(), clientSecret: secret.trim() }))} variant="primary" size="sm">{t('Save')}</Button>
            {editing && <Button type="button" onClick={() => setEditing(false)} size="sm">{t('Cancel')}</Button>}
          </div>
        </>
      ) : (
        <div className="row gap">
          <span className="grow truncate">{info.source === 'builtin' ? t('Built-in Google client (you can replace it)') : <>{t('Client ID')} <strong>{info.clientId}</strong> {t('· saved in Tabs')}</>}</span>
          <Button type="button" disabled={busy} onClick={() => setEditing(true)} size="sm">{t('Replace')}</Button>
          {info.source === 'settings' && (confirming
            ? <><Button type="button" disabled={busy} onClick={() => void run(api.removeGoogleClient)} variant="danger" size="sm">{t('Confirm remove')}</Button><Button type="button" onClick={() => setConfirming(false)} size="sm">{t('Cancel')}</Button></>
            : <Button type="button" disabled={busy} onClick={() => setConfirming(true)} variant="danger" size="sm">{t('Remove')}</Button>)}
        </div>
      )}
    </Sec>
    </details>
  )
}

function BotRow({ agent, accounts, prefs, onSave }: { agent: { id: string; name: string }; accounts: GoogleAccount[]; prefs: GoogleBotPrefs; onSave(p: GoogleBotPrefs): void }) {
  const ids = accounts.map((a) => a.id)
  const choices = defaultChoices(ids, prefs.allowed)
  const set = (allowed: string[] | null, def: string | null) => onSave({ allowed, default: def && (allowed === null || allowed.includes(def)) ? def : null })
  return (
    <li className="gbot">
      <Avatar agent={agent as never} size="sm" />
      <strong style={{ minWidth: 100 }}>{agent.name}</strong>
      <div className="gbot-body" role="group" aria-label={`${agent.name} Google accounts`}>
        <Checkbox checked={prefs.allowed === null} onChange={(v) => set(v ? null : ids, prefs.default)} label={t('All accounts')} />
        <span className="hint desc">{prefs.allowed === null ? t('Every account, including ones you add later.') : prefs.allowed.length === 0 ? t('No accounts: this Bot cannot use Google.') : t('Only the checked accounts.')}</span>
        {prefs.allowed !== null && accounts.map((a) => (
          <Checkbox key={a.id} checked={prefs.allowed!.includes(a.id)} onChange={(v) => set(toggleAllowed(ids, prefs.allowed, a.id, v), prefs.default)} label={<><AccountChip account={a} /></>} />
        ))}
        <Field label={t('Default account')}>
          {(id) => (
            <select id={id} value={prefs.default ?? ''} onChange={(e) => set(prefs.allowed, e.target.value || null)}>
              <option value="">{t('No default')}</option>
              {choices.map((i) => { const a = accounts.find((x) => x.id === i); return a ? <option key={i} value={i}>{a.label ? `${a.label} (${a.email})` : a.email}</option> : null })}
            </select>
          )}
        </Field>
      </div>
    </li>
  )
}

/** Apps > Google Workspace: the connected accounts and what each Bot may use. Everything saves as soon as it changes. */
export function GoogleAccounts({ onChanged, reconnect }: { plugin: AppRow; onChanged(): void; reconnect?: string }) {
  const { agents } = useApp()
  const { accounts, error: loadErr, refresh } = useGoogleAccounts()
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [client, setClient] = useState<GoogleClientInfo | null>(null)
  const [holds, setHolds] = useState<Record<string, number>>({})
  const [prefs, setPrefs] = useState<Record<string, GoogleBotPrefs>>({})
  const bots = agents.filter((a) => a.kind === 'bot')
  const key = (accounts ?? []).map((a) => a.id).join(',')

  useEffect(() => {
    if (!accounts) return
    let live = true
    Promise.all(bots.map((b) => api.googleBot(b.id).then((p) => [b.id, p] as const)))
      .then((rows) => { if (live) setPrefs(Object.fromEntries(rows)) })
      .catch((e) => { if (live) setErr(e) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, bots.map((b) => b.id).join(',')])

  useEffect(() => { api.googleClient().then(setClient).catch((e) => setErr(e)) }, [])
  const ready = client?.configured === true
  const asked = useRef(false)
  useEffect(() => { // a notice card's "Reconnect": run that account's sign-in once, when the account and OAuth client are known (else just show the page)
    const a = reconnect && !asked.current ? accounts?.find((x) => x.id === reconnect) : undefined
    if (a && ready) { asked.current = true; void act(() => signIn('google', a.email, a.id)) }
  }) // eslint-disable-line react-hooks/exhaustive-deps
  const save: Save = async (fn) => {
    setErr(null)
    try { await fn(); await refresh(); onChanged() } catch (e) { setErr(e) }
  }
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); await save(fn); setBusy(false) }

  return (
    <>
      <ClientSection info={client} onSaved={(i) => { setClient(i); onChanged() }} />
      <Sec title={t('Accounts')} actions={!!accounts?.length && <Button type="button" disabled={busy || !ready} tip={ready ? undefined : 'Set up the OAuth client under Developer setup first'} loading={busy} onClick={() => void act(() => signIn('google'))} size="sm">{t('Add account')}</Button>}> {/* the first one is added with the page's own button */}
        <ErrorBanner error={err ?? loadErr} onRetry={() => void refresh()} onDismiss={() => setErr(null)} />
        {accounts === null ? <Spinner label={t('Loading accounts…')} /> : accounts.length === 0 ? <p className="hint">{t('No Google account is connected yet. Add one to let your Bots use Gmail, Calendar, Drive and Tasks.')}</p> : (
          <ul className="list">
            {accounts.map((a) => (
              <AccountRow key={a.id} a={a} busy={busy} hold={holds[a.id] ?? a.holdSeconds ?? DEFAULT_HOLD}
                save={save} onHold={(v) => { setHolds((h) => ({ ...h, [a.id]: v })); void save(() => api.patchGoogleAccount(a.id, { holdSeconds: v })) }}
                reconnectOff={!ready} onReconnect={(x) => void act(() => signIn('google', x.email, x.id))}
                bots={bots} botIds={botsUsing(bots.map((b) => b.id), prefs, a.id)}
                onBots={(ids) => void save(async () => { await api.setGoogleAccountBots(a.id, ids); setPrefs(Object.fromEntries(await Promise.all(bots.map((b) => api.googleBot(b.id).then((p) => [b.id, p] as const))))) })}
                onRemove={() => act(() => api.removeGoogleAccount(a.id))} />
            ))}
          </ul>
        )}
      </Sec>
      {accounts && accounts.length > 0 && (
        <Sec title={t('Per Bot')}>
          <p className="hint desc">{t('Pick which accounts each Bot may use. With a default account, the Bot uses it when it names none; without one, email send and invite tools need the account named.')}</p>
          <ul className="list">
            {bots.map((b) => (
              <BotRow key={b.id} agent={b} accounts={accounts} prefs={prefs[b.id] ?? { allowed: null, default: null }}
                onSave={(p) => { setPrefs((m) => ({ ...m, [b.id]: p })); void save(() => api.setGoogleBot(b.id, p)) }} />
            ))}
          </ul>
        </Sec>
      )}
    </>
  )
}
