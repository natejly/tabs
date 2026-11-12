import type { ClaudePlanStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Switch } from '../../ui'

const BADGE: Record<ClaudePlanStatus['state'], { text: string; cls: string }> = {
  signed_in: { text: 'Signed in', cls: 'badge ok' },
  signed_out: { text: 'Not signed in', cls: 'badge' },
  expired: { text: 'Session expired', cls: 'badge bad' },
  not_installed: { text: 'Not installed', cls: 'badge' },
}
const FIX: Partial<Record<ClaudePlanStatus['state'], string>> = {
  signed_out: 'Run `claude auth login` in your terminal, then Check again.',
  expired: 'Run `claude auth login` in your terminal, then Check again.',
  not_installed: 'Install Claude Code, then Check again.',
}
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1)

/** Your own Claude CLI sign-in as a model backend. Boathouse never signs you in or reads your login; it only asks the CLI who is signed in. */
export function ClaudePlan() {
  const [st, setSt] = useState<ClaudePlanStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false) // the routes are owner-only: anyone else sees nothing, not an error
  const run = useCallback(async (fn: () => Promise<ClaudePlanStatus>) => {
    setBusy(true); setNote(null)
    try { setSt(await fn()) } catch (e) { if (e instanceof ApiError && e.status === 403) setHidden(true); else setNote(errText(e)) } finally { setBusy(false) }
  }, [])
  useEffect(() => { void run(api.claudePlan) }, [run])
  if (hidden) return null
  const ok = st?.state === 'signed_in'
  const badge = st ? BADGE[st.state] : { text: 'Checking', cls: 'badge' }
  const line = [st?.plan ? `${cap(st.plan)} plan` : '', st?.version ? `CLI ${st.version}` : ''].filter(Boolean).join(' · ')
  return (
    <div className="card" role="group" aria-label="Claude plan (CLI)" data-setting="models.claude-plan">
      <div className="row gap">
        <strong className="grow">Claude plan (CLI)</strong>
        <span className={badge.cls}>{badge.text}</span>
      </div>
      {ok && line && <p className="hint">{line}</p>}
      {st && FIX[st.state] && <p className="hint">{FIX[st.state]}</p>}
      <p className="hint">Runs the claude CLI you signed in to. Tools still go through Boathouse approvals. Usage counts against your Claude plan, shared with Claude Code. Routines, heartbeats and other background work on a Bot using this plan run on it too, and count against the same plan usage. A finished Claude Code session posts its report in the chat instead.</p>
      <div className="row gap">
        <button className="btn sm" disabled={busy} aria-busy={busy} onClick={() => void run(api.claudePlan)}>Check again</button>
      </div>
      {st && (ok || st.enabled) && (
        <SettingRow label="Claude plan" desc="Chats and background work (routines, heartbeats) can use your Claude plan.">
          <Switch label="Use this plan" checked={st.enabled} disabled={busy || (!ok && !st.enabled)} onChange={(v) => void run(() => api.setClaudePlan({ enabled: v }))} />
        </SettingRow>
      )}
      {st?.enabled && (
        <SettingRow label="Faster first reply" desc="Starts the CLI ahead of time. It sits idle until you send a message.">
          <Switch label="Keep a process ready" checked={st.prewarm} disabled={busy} onChange={(v) => void run(() => api.setClaudePlan({ prewarm: v }))} />
        </SettingRow>
      )}
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
