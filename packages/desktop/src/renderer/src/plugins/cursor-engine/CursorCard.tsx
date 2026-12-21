import { AGENT_DECIDES_CHIP, type CursorSdkLogin, type CursorSdkStatus } from '@boathouse/protocol'
import { rich } from '../../lib/i18nRich'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { ExtLink } from '../../components/ExtLink'
import { Button, Skeleton, Switch } from '../../ui'
import { useDevMode } from '../../lib/devMode'
import { cursorApi } from './api'
import { t } from '../../../../shared/i18n'

const badge = (s: CursorSdkStatus): { text: string; cls: string } => (s.state === 'ready' ? { text: 'Ready', cls: 'ok' } : s.state === 'not_installed' ? { text: 'Not installed', cls: '' } : s.state === 'signed_out' ? { text: 'Not signed in', cls: '' } : { text: 'Problem', cls: 'bad' })

/** Sign-in without a Terminal: the owner opens Cursor's page; the SDK stores its own login and Boathouse never sees it. */
function SignIn({ onDone }: { onDone(): void }) {
  const [login, setLogin] = useState<CursorSdkLogin>({ phase: 'idle' })
  const [err, setErr] = useState<string | null>(null)
  const waiting = login.phase === 'waiting'
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => void cursorApi.login().then((l) => { setLogin(l); if (l.phase === 'done') onDone() }).catch(() => undefined), 1500)
    return () => clearInterval(t)
  }, [waiting, onDone])
  const start = async () => { setErr(null); try { setLogin(await cursorApi.startLogin()) } catch (e) { setErr(errText(e)) } }
  const cancel = async () => { try { setLogin(await cursorApi.cancelLogin()) } catch (e) { setErr(errText(e)) } }
  return (
    <div className="stack gap-2">
      {!waiting && <div className="row gap"><Button size="sm" onClick={() => void start()}>{t('Sign in with Cursor')}</Button></div>}
      {waiting && !login.url && <Skeleton lines={1} />}
      {waiting && login.url && (
        <div className="stack gap-2" role="group" aria-label={t('Cursor sign-in')}>
          <span>{rich('Open <a>{host}</a> and sign in to Cursor.', { a: (c) => <ExtLink href={login.url ?? ''}>{c}</ExtLink> }, { host: new URL(login.url).host })}</span>
          <div className="row gap"><span className="hint grow">{t('Waiting for you to finish. Cursor keeps the login itself; Tabs never sees it.')}</span><Button size="sm" onClick={() => void cancel()}>{t('Cancel')}</Button></div>
        </div>
      )}
      {login.phase === 'failed' && <p className="error-text" role="alert">{login.error}</p>}
      {err && <p className="error-text" role="alert">{err}</p>}
    </div>
  )
}

/** What Boathouse can see of the Cursor SDK (installed, signed in) and how to sign in. Used on Settings > Models and on the Cursor app page. */
export function CursorCard() {
  const [st, setSt] = useState<CursorSdkStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const dev = useDevMode()
  const [hidden, setHidden] = useState(false) // owner-only route: anyone else sees nothing, not an error
  const check = useCallback(async (fresh: boolean) => {
    setBusy(true); setNote(null)
    try { setSt(await cursorApi.status(fresh)) } catch (e) { if (e instanceof ApiError && e.status === 403) setHidden(true); else setNote(errText(e)) } finally { setBusy(false) }
  }, [])
  useEffect(() => { void check(false) }, [check])
  const toggle = async (on: boolean) => { setBusy(true); try { await api.setPluginEnabled('cursor-engine', on); await check(true) } catch (e) { setNote(errText(e)); setBusy(false) } }
  const signOut = async () => { setBusy(true); try { await cursorApi.logout(); await check(true) } catch (e) { setNote(errText(e)); setBusy(false) } }
  if (hidden) return null
  const b = st ? badge(st) : null
  return (
    <div className="card stack gap-2" role="group" aria-label={t('Cursor SDK')} data-setting="models.cursor-sdk">
      <div className="row gap"><strong className="grow">{t('Cursor SDK')}</strong><span className="badge" title={t('Built against the SDK and a scripted stand-in; no live Cursor session has confirmed it yet.')}>{t('Unverified')}</span>{st && <span className="badge" title={dev ? t('Tabs asks before each command and edit through a hook, but cannot prove from Cursor\'s SDK that every path goes through it.') : t('Tabs asks before each command and edit but cannot prove every one is caught.')}>{AGENT_DECIDES_CHIP}</span>}{b && <span className={`badge ${b.cls}`.trim()}>{b.text}</span>}</div>
      <p className="hint">{dev ? t('Runs coding sessions with your own Cursor sign-in, through Cursor\'s SDK. Tabs asks before each command and edit through a hook and starts every session with a card, but cannot prove from Cursor\'s SDK that every path goes through it, so a command or edit could still run without asking; Tabs stops the session if it notices. Cursor\'s own sandbox is requested but cannot be confirmed. Only runs chats you are in, and not sessions that read outside content. Takes pictures, folds a message typed mid-turn into the running turn, rewinds the conversation with the files, and lets Cursor run read-only helper sub-agents. Pick it as a coding engine above, in a Bot\'s settings, or say "use Cursor SDK for this".') : t('Runs coding sessions with your own Cursor sign-in. Tabs asks before each command and edit, but Cursor does not let it prove every one is caught, so keep an eye on it.')}</p>
      {st && <Switch label={t('Use the Cursor SDK for coding sessions')} checked={st.enabled} disabled={busy} onChange={(v) => void toggle(v)} />}
      {!st && !note && <Skeleton lines={1} />}
      {st && st.state !== 'ready' && st.state !== 'signed_out' && st.hint && <p className="hint" role="alert">{st.hint}</p>}
      {st?.state === 'signed_out' && <><p className="hint">{st.hint}</p><SignIn onDone={() => void check(true)} /></>}
      {st?.state === 'ready' && <p className="hint">{t('{v0}signed in{v1}.{v2}', { v0: st.version ? `${dev ? 'Cursor SDK' : 'Cursor'} ${st.version} · ` : '', v1: st.email ? ` as ${st.email}` : '', v2: st.models.length ? ` Models: ${st.models.map((m) => m.label).slice(0, 6).join(', ')}.` : '' })}</p>}
      {st && <div className="row gap"><Button disabled={busy} loading={busy} onClick={() => void check(true)} size="sm">{t('Check again')}</Button>{st.state === 'ready' && <Button disabled={busy} onClick={() => void signOut()} size="sm">{t('Sign out')}</Button>}</div>}
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
