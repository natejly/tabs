import type { GrokStatus } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { ApiError, errText } from '../../api'
import { Button, Skeleton } from '../../ui'
import { grokApi } from './api'
import { rich } from '../../lib/i18nRich'
import { t } from '../../../../shared/i18n'

const BADGE: Record<GrokStatus['state'], { text: string; cls: string }> = { ready: { text: 'Ready', cls: 'ok' }, not_installed: { text: 'Not installed', cls: '' }, signed_out: { text: 'Not signed in', cls: '' }, error: { text: 'Problem', cls: 'bad' } }

/** What Boathouse can see of the Grok CLI (`grok`): installed, version, signed in, its models. Sign-in is `grok login` in Terminal. */
export function GrokSettings() {
  const [st, setSt] = useState<GrokStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false) // owner-only route: anyone else sees nothing, not an error
  const check = async (fresh: boolean) => {
    setBusy(true); setNote(null)
    try { setSt(await grokApi.status(fresh)) } catch (e) { if (e instanceof ApiError && e.status === 403) setHidden(true); else setNote(errText(e)) } finally { setBusy(false) }
  }
  useEffect(() => { void check(false) }, [])
  if (hidden) return null
  const badge = st ? BADGE[st.state] : null
  const models = st?.models ?? []
  return (
    <div className="card" role="group" aria-label={t('Grok')} data-setting="models.grok">
      <div className="row gap"><strong className="grow">{t('Grok')}</strong>{badge && <span className={`badge ${badge.cls}`.trim()}>{badge.text}</span>}</div>
      <p className="hint">{rich('Runs coding sessions with your own Grok sign-in (the <c>grok</c> CLI). Pick it as a coding engine above or in a Bot\'s settings. Grok runs headless: it edits files in the session folder, and a shell command that is not read-only is refused unless the session skips permissions.', { c: (x) => <code>{x}</code> })}</p>
      {!st && <Skeleton lines={1} />}
      {st && st.state !== 'ready' && st.hint && <p className="hint" role={st.state === 'error' ? 'alert' : undefined}>{st.hint}</p>}
      {st?.version && <p className="hint">{t('Grok {version}{v1}{v2}', { version: st.version, v1: st.path ? ` · ${st.path}` : '', v2: st.account ? ` · signed in as ${st.account}` : st.state === 'ready' ? ' · signed in' : '' })}</p>}
      {st && !st.enabled && <p className="hint">{t('Turned off: Grok is not offered as a coding engine.')}</p>}
      {st?.state === 'ready' && models.length > 0 && <p className="hint" data-testid="grok-models">{t('Models: {v0}{v1}.', { v0: models.map((m) => m.label).slice(0, 8).join(', '), v1: models.length > 8 ? ` and ${models.length - 8} more` : '' })}</p>}
      {st && <div className="row gap"><Button disabled={busy} loading={busy} onClick={() => void check(true)} size="sm">{t('Refresh')}</Button></div>}
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
