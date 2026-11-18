import { CODE_ENGINE_LABELS, CODE_ENGINES, type CodeEngineId, type OpenCodeStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { ExtLink } from '../../components/ExtLink'
import { SettingRow } from '../../pages/settingRow'
import { Skeleton } from '../../ui'
import { OPENCODE_INSTALL_URL, openCodeBadge } from './state'

/** The coding engine default and what Boathouse can see of the OpenCode CLI. Boathouse never signs you in to OpenCode and never reads its login: it asks OpenCode which providers it can use. */
export function OpenCodeSettings() {
  const [st, setSt] = useState<OpenCodeStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false) // owner-only routes: anyone else sees nothing, not an error
  const run = useCallback(async <T,>(fn: () => Promise<T>, pick: (v: T) => OpenCodeStatus) => {
    setBusy(true); setNote(null)
    try { setSt(pick(await fn())) } catch (e) { if (e instanceof ApiError && e.status === 403) setHidden(true); else setNote(errText(e)) } finally { setBusy(false) }
  }, [])
  useEffect(() => { void run(() => api.opencodeStatus(), (s) => s) }, [run])
  if (hidden) return null
  const badge = st ? openCodeBadge(st) : null
  return (
    <>
      <div className="card" role="group" aria-label="Coding engine">
        <SettingRow label="Coding engine" setting="models.coding-engine" desc="Which CLI runs your Bots' coding sessions. A Bot can pick its own in its settings.">
          {(id) => (
            <select id={id} value={st?.defaultEngine ?? 'claude-code'} disabled={!st || busy} onChange={(e) => void run(() => api.setCodingEngine(e.target.value as CodeEngineId), (s) => s)}>
              {CODE_ENGINES.map((e) => <option key={e} value={e}>{CODE_ENGINE_LABELS[e]}</option>)}
            </select>
          )}
        </SettingRow>
      </div>
      <div className="card" role="group" aria-label="OpenCode" data-setting="models.opencode">
        <div className="row gap">
          <strong className="grow">OpenCode</strong>
          {badge && <span className={`badge ${badge.cls}`.trim()}>{badge.text}</span>}
        </div>
        <p className="hint">Runs coding sessions with your own OpenCode sign-in. Every shell command and file edit still waits for your approval here.</p>
        {!st && <Skeleton lines={1} />}
        {st?.state === 'not_installed' && <p className="hint"><ExtLink href={OPENCODE_INSTALL_URL}>Install OpenCode</ExtLink>, then run <code>opencode auth login</code> in Terminal.</p>}
        {st && st.state !== 'ready' && st.state !== 'not_installed' && st.hint && <p className="hint" role={st.state === 'error' ? 'alert' : undefined}>{st.hint}</p>}
        {st?.version && <p className="hint">OpenCode {st.version}{st.path ? ` · ${st.path}` : ''}</p>}
        {st && st.saved ? <p className="hint">OpenCode has {st.saved} saved "always allow" {st.saved === 1 ? 'answer' : 'answers'}. They skip approvals, so Boathouse will not start OpenCode sessions next to them.</p> : null}
        {st && (
          <div className="row gap">
            <button className="btn sm" disabled={busy} aria-busy={busy} onClick={() => void run(() => api.opencodeStatus(true), (s) => s)}>Check again</button>
            {st.saved ? <button className="btn sm" disabled={busy} aria-busy={busy} onClick={() => void run(() => api.clearOpenCodeApprovals(), (r) => r.status)}>Clear saved approvals</button> : null}
          </div>
        )}
        {note && <div className="error-text" role="alert">{note}</div>}
      </div>
    </>
  )
}
