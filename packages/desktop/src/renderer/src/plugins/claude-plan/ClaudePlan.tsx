import type { ClaudeModelList, ClaudePlanStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { ExtLink } from '../../components/ExtLink'
import { providersChanged } from '../../components/ModelSelect'
import { useApp } from '../../context'
import { SettingRow } from '../../pages/settingRow'
import { Skeleton, Switch, Button } from '../../ui'
import { ClaudeSignIn } from './ClaudeSignIn'
import { CLAUDE_INSTALL_URL, CLAUDE_LIMITS, claudeState, modelListLine, windowLines } from './state'
import { t } from '../../../../shared/i18n'

/** Which Claude models the pickers offer; Refresh asks Claude Code again instead of waiting for the hourly look. */
function ModelList({ list, onStatus }: { list: ClaudeModelList; onStatus(st: ClaudePlanStatus): void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const refresh = async () => {
    setBusy(true); setErr(null)
    try { onStatus(await api.refreshClaudeModels()); providersChanged() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <SettingRow label={t('Model list')} desc={modelListLine(list)}>
        <Button disabled={busy} loading={busy} onClick={() => void refresh()} size="sm">{t('Refresh models')}</Button>
      </SettingRow>
      {err && <div className="error-text" role="alert">{err}</div>}
    </>
  )
}

/** Your own Claude CLI sign-in as a model backend. Boathouse never signs you in or reads your login; it only asks the CLI who is signed in. */
export function ClaudePlan() {
  const { devMode } = useApp()
  const [st, setSt] = useState<ClaudePlanStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false) // the routes are owner-only: anyone else sees nothing, not an error
  const run = useCallback(async (fn: () => Promise<ClaudePlanStatus>, changed = false) => {
    setBusy(true); setNote(null)
    try { setSt(await fn()); if (changed) providersChanged() } catch (e) { if (e instanceof ApiError && e.status === 403) setHidden(true); else setNote(errText(e)) } finally { setBusy(false) }
  }, [])
  useEffect(() => { void run(api.claudePlan) }, [run])
  useEffect(() => { // the window numbers move as Claude is used: re-read quietly while this card is open
    const t = setInterval(() => { if (document.visibilityState === 'visible') void api.claudePlan().then(setSt, () => undefined) }, 60_000)
    return () => clearInterval(t)
  }, [])
  const refresh = useCallback(() => void run(api.claudePlan, true), [run])
  if (hidden) return null
  const s = st ? claudeState(st) : null
  const signIn = !!s && s.steps.includes('signin') && !s.steps.includes('install')
  const again = <Button disabled={busy} loading={busy} onClick={() => void run(api.claudePlan)} size="sm">{t('Check again')}</Button>
  return (
    <div className="card" role="group" aria-label={t('Claude plan')} data-setting="models.claude-plan">
      <div className="row gap">
        <strong className="grow">{t('Claude plan')}</strong>
        {s && <span className={`badge ${s.badge.cls}`.trim()}>{s.badge.text}</span>}
      </div>
      <p className="hint">{t('Use your Claude subscription for chats, routines and background work.')}</p>
      {!s && <Skeleton lines={1} />}
      {s && s.steps.length > 0 && (
        <ol className="hint" style={{ margin: 0, paddingLeft: 'var(--s-5)' }}>
          {s.steps.includes('install') && <li><ExtLink href={CLAUDE_INSTALL_URL}>{t('Install Claude Code')}</ExtLink></li>}
        </ol>
      )}
      {signIn && <ClaudeSignIn onDone={refresh} extra={again} />}
      {s?.planLine && <p className="hint">{s.planLine}</p>}
      {s?.showLimits && st && windowLines(st).length > 0 && (
        <ul className="hint" aria-label={t('Plan usage windows')} style={{ margin: 0, paddingLeft: 'var(--s-5)' }}>
          {windowLines(st).map((l) => <li key={l}>{l}</li>)}
        </ul>
      )}
      {s?.showLimits && <p className="hint">{CLAUDE_LIMITS}</p>}
      {st?.modelList && <ModelList list={st.modelList} onStatus={setSt} />}
      {s && (!signIn || s.action === 'enable' || s.action === 'disable' || s.canTurnOff) && (
        <div className="row gap">
          {s.steps.length > 0 && !signIn && again}
          {s.action === 'enable' && <Button disabled={busy} loading={busy} onClick={() => void run(() => api.setClaudePlan({ enabled: true }), true)} variant="primary" size="sm">{t('Use my Claude plan')}</Button>}
          {(s.action === 'disable' || s.canTurnOff) && <Button disabled={busy} loading={busy} onClick={() => void run(() => api.setClaudePlan({ enabled: false }), true)} variant="ghost" size="sm">{t('Turn off')}</Button>}
        </div>
      )}
      {devMode && st && (
        <>
          {st.version && <p className="hint">{t('Claude Code {version}', { version: st.version })}</p>}
          {st.enabled && (
            <SettingRow label={t('Faster first reply')} desc={t('Gets Claude ready before you send a message.')}>
              <Switch label={t('Keep a process ready')} checked={st.prewarm} disabled={busy} onChange={(v) => void run(() => api.setClaudePlan({ prewarm: v }))} />
            </SettingRow>
          )}
        </>
      )}
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
