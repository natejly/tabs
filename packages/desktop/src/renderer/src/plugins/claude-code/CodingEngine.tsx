import { CODE_ENGINE_LABELS, CODE_ENGINES, type CodeEngineId } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, ApiError, errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'

/** Which CLI runs a Bot's coding sessions by default (Models > Coding agents). The only place the default is set. */
export function CodingEngine() {
  const [engine, setEngine] = useState<CodeEngineId | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => { api.defaultCodingEngine().then((r) => setEngine(r.engine)).catch((e) => { if (!(e instanceof ApiError && e.status === 403)) setNote(errText(e)) }) }, [])
  const pick = async (e: CodeEngineId) => { setBusy(true); setNote(null); try { setEngine((await api.setCodingEngine(e)).engine) } catch (x) { setNote(errText(x)) } finally { setBusy(false) } }
  return (
    <div className="card" role="group" aria-label="Coding engine">
      <SettingRow label="Coding engine" setting="models.coding-engine" desc="Which CLI runs your Bots' coding sessions. A Bot can pick its own in its settings.">
        {(id) => (
          <select id={id} value={engine ?? 'claude-code'} disabled={!engine || busy} onChange={(e) => void pick(e.target.value as CodeEngineId)}>
            {CODE_ENGINES.map((e) => <option key={e} value={e}>{CODE_ENGINE_LABELS[e]}</option>)}
          </select>
        )}
      </SettingRow>
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
