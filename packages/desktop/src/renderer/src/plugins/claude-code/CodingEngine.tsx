import { CODE_ENGINE_LABELS, CODE_ENGINES, type CodeEngineId } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../../context'
import { api, ApiError, errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'

/** Which CLI runs a Bot's coding sessions by default (Models > Coding agents). The only place the default is set. */
export function CodingEngine() {
  const [engine, setEngine] = useState<CodeEngineId | null>(null)
  const { settings, patchSettings } = useApp()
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
      <SettingRow label="Coding model picker" setting="models.coding-models" desc="Extra model ids for the coding model menu, one per line. Favorites and hidden models are set in the menu itself.">
        {(id) => <textarea id={id} rows={3} defaultValue={(settings.codeCustomModels ?? []).join('\n')} placeholder="One model id per line" onBlur={(e) => void patchSettings({ codeCustomModels: [...new Set(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))] })} />}
      </SettingRow>
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
