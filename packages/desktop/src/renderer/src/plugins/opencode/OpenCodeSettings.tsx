import { AGENT_DECIDES_CHIP, CODE_ENGINE_LABELS, CODE_ENGINES, ENGINES_THAT_DECIDE, type CodeEngineId, type OpenCodeStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { BackgroundModelFix } from '../../components/BackgroundModelFix'
import { ExtLink } from '../../components/ExtLink'
import { SettingRow } from '../../pages/settingRow'
import { providersChanged } from '../../components/ModelSelect'
import { Button, Skeleton, Switch } from '../../ui'
import { OPENCODE_INSTALL_URL, openCodeBadge } from './state'

/** Which CLI runs a Bot's coding sessions by default (Models > Coding agents). The only place the default is set. */
export function CodingEngine() {
  const [st, setSt] = useState<OpenCodeStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => { api.opencodeStatus().then(setSt).catch((e) => { if (!(e instanceof ApiError && e.status === 403)) setNote(errText(e)) }) }, [])
  const pick = async (e: CodeEngineId) => { setBusy(true); setNote(null); try { setSt(await api.setCodingEngine(e)) } catch (x) { setNote(errText(x)) } finally { setBusy(false) } }
  return (
    <div className="card" role="group" aria-label="Coding engine">
      <SettingRow label="Coding engine" setting="models.coding-engine" desc="Which CLI runs your Bots' coding sessions. A Bot can pick its own in its settings.">
        {(id) => (
          <>
            <select id={id} value={st?.defaultEngine ?? 'claude-code'} disabled={!st || busy} onChange={(e) => void pick(e.target.value as CodeEngineId)}>
              {CODE_ENGINES.map((e) => <option key={e} value={e}>{CODE_ENGINE_LABELS[e]}</option>)}
            </select>
            {st && ENGINES_THAT_DECIDE.includes(st.defaultEngine) && <span className="badge" data-chip="agent-decides">{AGENT_DECIDES_CHIP}</span>}
          </>
        )}
      </SettingRow>
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}

/** What Boathouse can see of the OpenCode CLI. Boathouse never signs you in to OpenCode and never reads its login: it asks OpenCode which providers it can use. */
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
        {st && (st.state === 'ready' || st.botModels) && (
          <SettingRow label="Use OpenCode models for Bots" setting="models.opencode-bots" desc="Lets a Bot's chat run on a model from your OpenCode sign-in, in chats you are in, and it spends your OpenCode provider account.">
            <Switch label="Use OpenCode models for Bots" checked={st.botModels} disabled={busy} onChange={(v) => void run(() => api.setOpenCodeBotModels(v), (s) => s).then(providersChanged)} />
          </SettingRow>
        )}
        {st?.state === 'ready' && st.botModels && (st.models.length ? <p className="hint">{st.models.length} {st.models.length === 1 ? 'model' : 'models'} available: {st.models.slice(0, 6).map((m) => m.label).join(', ')}{st.models.length > 6 ? `, and ${st.models.length - 6} more` : ''}.</p> : <p className="hint">OpenCode lists no model that can run Tabs's tools yet.</p>)}
        {st?.state === 'ready' && st.botModels && <BackgroundModelFix lead="OpenCode models only run chats you are watching. Routines and other background work run on your Background model instead." label="Background model for OpenCode Bots" />}
        {st && st.saved ? <p className="hint">OpenCode has {st.saved} saved "always allow" {st.saved === 1 ? 'answer' : 'answers'}. They skip approvals, so Tabs will not start OpenCode sessions next to them.</p> : null}
        {st && (
          <div className="row gap">
            <Button disabled={busy} loading={busy} onClick={() => void run(() => api.opencodeStatus(true), (s) => s)} size="sm">Check again</Button>
            {st.saved ? <Button disabled={busy} loading={busy} onClick={() => void run(() => api.clearOpenCodeApprovals(), (r) => r.status)} size="sm">Clear saved approvals</Button> : null}
          </div>
        )}
        {note && <div className="error-text" role="alert">{note}</div>}
      </div>
    </>
  )
}
