import type { CodexStatus } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { ApiError, errText } from '../../api'
import { PlanBars } from '../../components/PlanBars'
import '../../components/planbars.css'
import { Button, Skeleton } from '../../ui'
import { codexApi } from './api'
import { useApp } from '../../context'
import { openAppNext } from '../../lib/tour'
import { emit } from '../../lib/bus'
import { t } from '../../../../shared/i18n'

/** What Boathouse can see of the Codex CLI (installed, version, signed in). Sign-in and sessions live on its app page. */
export function CodexSettings() {
  const { navigate } = useApp()
  const [st, setSt] = useState<CodexStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false) // owner-only route: anyone else sees nothing, not an error
  const check = async (fresh: boolean) => {
    setBusy(true); setNote(null)
    try { setSt(await codexApi.status(fresh)) } catch (e) { if (e instanceof ApiError && e.status === 403) setHidden(true); else setNote(errText(e)) } finally { setBusy(false) }
  }
  useEffect(() => { void check(false) }, [])
  useEffect(() => { // the plan's bars move as Codex is used: re-read quietly while this page is open
    const t = setInterval(() => { if (document.visibilityState === 'visible') void codexApi.status().then(setSt, () => undefined) }, 60_000)
    return () => clearInterval(t)
  }, [])
  if (hidden) return null
  const badge = !st ? null : st.state === 'ready' ? { text: 'Ready', cls: 'ok' } : st.state === 'not_installed' ? { text: 'Not installed', cls: '' } : st.state === 'signed_out' ? { text: 'Not signed in', cls: '' } : { text: 'Problem', cls: 'bad' }
  return (
    <div className="card" role="group" aria-label={t('Codex')} data-setting="models.codex">
      <div className="row gap"><strong className="grow">{t('Codex')}</strong>{badge && <span className={`badge ${badge.cls}`.trim()}>{badge.text}</span>}</div>
      <p className="hint">{t('Uses your Codex sign-in.')}</p>
      {!st && <Skeleton lines={1} />}
      {st && st.state !== 'ready' && st.hint && <p className="hint">{st.hint}</p>}
      {st?.version && <p className="hint">{t('Codex {version}{v1}{v2}', { version: st.version, v1: st.path ? ` · ${st.path}` : '', v2: st.auth ? ` · signed in with ${st.auth === 'apiKey' ? 'an API key' : 'ChatGPT'}` : '' })}</p>}
      {st?.auth === 'chatgpt' && <PlanBars title={t('ChatGPT plan')} windows={st.windows} />}
      {st && <div className="row gap"><Button disabled={busy} loading={busy} onClick={() => void check(true)} size="sm">{t('Check again')}</Button><Button size="sm" variant="ghost" onClick={() => { openAppNext('codex-cli'); emit('apps:open'); navigate('settings:connections') }}>{t('Sign in and sessions')}</Button></div>}
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
