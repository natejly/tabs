import type { ClaudePlanStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { BackgroundModelFix } from '../../components/BackgroundModelFix'
import { ExtLink } from '../../components/ExtLink'
import { providersChanged } from '../../components/ModelSelect'
import { useApp } from '../../context'
import { SettingRow } from '../../pages/settingRow'
import { Skeleton, Switch, Button } from '../../ui'
import { ClaudeSignIn } from './ClaudeSignIn'
import { CLAUDE_INSTALL_URL, CLAUDE_LIMITS, claudeState, windowLines } from './state'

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
  return (
    <div className="card" role="group" aria-label="Claude plan" data-setting="models.claude-plan">
      <div className="row gap">
        <strong className="grow">Claude plan</strong>
        {s && <span className={`badge ${s.badge.cls}`.trim()}>{s.badge.text}</span>}
      </div>
      <p className="hint">Use your Claude subscription for chats, routines and background work.</p>
      {!s && <Skeleton lines={1} />}
      {s && s.steps.length > 0 && (
        <ol className="hint" style={{ margin: 0, paddingLeft: 'var(--s-5)' }}>
          {s.steps.includes('install') && <li><ExtLink href={CLAUDE_INSTALL_URL}>Install Claude Code</ExtLink></li>}
        </ol>
      )}
      {s && s.steps.includes('signin') && !s.steps.includes('install') && <ClaudeSignIn onDone={refresh} />}
      {s?.planLine && <p className="hint">{s.planLine}</p>}
      {s?.showLimits && st && windowLines(st).length > 0 && (
        <ul className="hint" aria-label="Plan usage windows" style={{ margin: 0, paddingLeft: 'var(--s-5)' }}>
          {windowLines(st).map((l) => <li key={l}>{l}</li>)}
        </ul>
      )}
      {s?.showLimits && <p className="hint">{CLAUDE_LIMITS}</p>}
      {s?.showLimits && <BackgroundModelFix lead="If your Claude plan runs out, routines and other background work fall back to your Background model." label="Background model for Claude plan Bots" />}
      {s && (
        <div className="row gap">
          {s.steps.length > 0 && <Button disabled={busy} loading={busy} onClick={() => void run(api.claudePlan)} size="sm">Check again</Button>}
          {s.action === 'enable' && <Button disabled={busy} loading={busy} onClick={() => void run(() => api.setClaudePlan({ enabled: true }), true)} variant="primary" size="sm">Use my Claude plan</Button>}
          {(s.action === 'disable' || s.canTurnOff) && <Button disabled={busy} loading={busy} onClick={() => void run(() => api.setClaudePlan({ enabled: false }), true)} variant="ghost" size="sm">Turn off</Button>}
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
