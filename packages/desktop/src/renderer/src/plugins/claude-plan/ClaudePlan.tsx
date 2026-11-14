import type { ClaudePlanStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { ExtLink } from '../../components/ExtLink'
import { providersChanged } from '../../components/ModelSelect'
import { useApp } from '../../context'
import { SettingRow } from '../../pages/settingRow'
import { Skeleton, Switch } from '../../ui'
import { ClaudeSignIn } from './ClaudeSignIn'
import { CLAUDE_INSTALL_URL, CLAUDE_LIMITS, claudeState } from './state'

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
  const refresh = useCallback(() => void run(api.claudePlan, true), [run])
  if (hidden) return null
  const s = st ? claudeState(st) : null
  return (
    <div className="card" role="group" aria-label="Claude plan" data-setting="models.claude-plan">
      <div className="row gap">
        <strong className="grow">Claude plan</strong>
        {s && <span className={`badge ${s.badge.cls}`.trim()}>{s.badge.text}</span>}
      </div>
      <p className="hint">Use your Claude subscription. Works in chats you are in.</p>
      {!s && <Skeleton lines={1} />}
      {s && s.steps.length > 0 && (
        <ol className="hint" style={{ margin: 0, paddingLeft: 'var(--s-5)' }}>
          {s.steps.includes('install') && <li><ExtLink href={CLAUDE_INSTALL_URL}>Install Claude Code</ExtLink></li>}
        </ol>
      )}
      {s && s.steps.includes('signin') && !s.steps.includes('install') && <ClaudeSignIn onDone={refresh} />}
      {s?.planLine && <p className="hint">{s.planLine}</p>}
      {s?.showLimits && <p className="hint">{CLAUDE_LIMITS}</p>}
      {s && (
        <div className="row gap">
          {s.steps.length > 0 && <button className="btn sm" disabled={busy} aria-busy={busy} onClick={() => void run(api.claudePlan)}>Check again</button>}
          {s.action === 'enable' && <button className="btn sm primary" disabled={busy} aria-busy={busy} onClick={() => void run(() => api.setClaudePlan({ enabled: true }), true)}>Use my Claude plan</button>}
          {(s.action === 'disable' || s.canTurnOff) && <button className="btn sm ghost" disabled={busy} aria-busy={busy} onClick={() => void run(() => api.setClaudePlan({ enabled: false }), true)}>Turn off</button>}
        </div>
      )}
      {devMode && st && (
        <>
          {st.version && <p className="hint">Claude Code {st.version}</p>}
          {st.enabled && (
            <SettingRow label="Faster first reply" desc="Starts the CLI ahead of time. It sits idle until you send a message.">
              <Switch label="Keep a process ready" checked={st.prewarm} disabled={busy} onChange={(v) => void run(() => api.setClaudePlan({ prewarm: v }))} />
            </SettingRow>
          )}
        </>
      )}
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
