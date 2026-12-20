import { CODE_ENGINE_LABELS, CODE_ENGINES, type CodeEngineId } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../../context'
import { api, ApiError, errText } from '../../api'
import { tabApi } from './tab/api'
import { modelChoices } from './tab/claude'
import { SettingRow } from '../../pages/settingRow'
import { Switch } from '../../ui'

/** Which CLI runs a Bot's coding sessions by default (Models > Coding agents). The only place the default is set. */
export function CodingEngine() {
  const [engine, setEngine] = useState<CodeEngineId | null>(null)
  const { settings, patchSettings } = useApp()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [models, setModels] = useState<{ id: string; label: string }[]>([])
  useEffect(() => { void tabApi.engines().then((r) => setModels(r.engines.filter((e) => e.id === 'claude-code' || e.id === 'codex').flatMap((e) => modelChoices(e.id, null, e.models).filter((m) => m.id !== 'default')))).catch(() => undefined) }, [])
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
      <SettingRow label="Coding model picker" setting="models.coding-models" desc="Extra model ids for the coding model menu, one per line, as the id or id | display name.">
        {(id) => <textarea id={id} rows={3} defaultValue={(settings.codeCustomModels ?? []).join('\n')} placeholder="One model id per line" onBlur={(e) => void patchSettings({ codeCustomModels: [...new Set(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))] })} />}
      </SettingRow>
      <SettingRow label="Effort in the model chip" setting="models.coding-effort-display" desc="Show the effort as its name or as level bars.">
        {(id) => <select id={id} value={settings.codeEffortDisplay} onChange={(e) => void patchSettings({ codeEffortDisplay: e.target.value as 'label' | 'bars' })}><option value="label">Name</option><option value="bars">Bars</option></select>}
      </SettingRow>
      <SettingRow label="Terminal text size" setting="models.terminal-font-size" desc="Text size of the terminals, 8 to 20 pixels.">
        {(id) => <select id={id} value={settings.terminalFontSize} onChange={(e) => void patchSettings({ terminalFontSize: Number(e.target.value) })}>{Array.from({ length: 13 }, (_, i) => i + 8).map((n) => <option key={n} value={n}>{n} px</option>)}</select>}
      </SettingRow>
      <SettingRow label="Confirm closing a terminal" setting="models.terminal-confirm-close" desc="Ask first: closing stops what runs in the terminal and clears its history.">
        {() => <Switch label="Confirm closing a terminal" checked={settings.terminalConfirmClose} onChange={(v) => void patchSettings({ terminalConfirmClose: v })} />}
      </SettingRow>
      <SettingRow label="Terminal screen-reader mode" setting="models.terminal-screen-reader" desc="Lets a screen reader read the terminal's rows, the current line and the caret.">
        {() => <Switch label="Terminal screen-reader mode" checked={settings.terminalScreenReader} onChange={(v) => void patchSettings({ terminalScreenReader: v })} />}
      </SettingRow>
      <SettingRow label="Fallback coding model" setting="models.coding-fallback" desc="New coding sessions start on this model while their plan is out of usage.">
        {(id) => <select id={id} value={settings.codeFallbackModel} onChange={(e) => void patchSettings({ codeFallbackModel: e.target.value })}><option value="">None</option>{[...new Set([...models.map((m) => m.id), ...(settings.codeFallbackModel ? [settings.codeFallbackModel] : [])])].map((m) => <option key={m} value={m}>{models.find((x) => x.id === m)?.label ?? m}</option>)}</select>}
      </SettingRow>
      <SettingRow label="When a coding session hits its usage limit" setting="models.coding-limits" desc="Resume sends it on at the reset time, snooze waits for you, and stop ends the turn.">
        {(id) => <select id={id} value={settings.codeLimitRecovery} onChange={(e) => void patchSettings({ codeLimitRecovery: e.target.value as 'resume' | 'snooze' | 'off' })}><option value="resume">Resume at reset</option><option value="snooze">Snooze until I resume</option><option value="off">Stop with the error</option></select>}
      </SettingRow>
      <SettingRow label="Compact long idle sessions" setting="models.coding-compaction" desc="Claude Code sessions over 200k tokens can compact when you return or just before the prompt cache lapses.">
        {(id) => <select id={id} value={settings.codeIdleCompaction} onChange={(e) => void patchSettings({ codeIdleCompaction: e.target.value as 'never' | 'on-return' | 'before-expiry' })}><option value="never">Never</option><option value="on-return">When I return</option><option value="before-expiry">Before the cache expires</option></select>}
      </SettingRow>
      <SettingRow label="Auto-compact after" setting="models.coding-autocompact" desc="New Claude Code sessions compact at this many tokens; Off leaves it to Claude Code.">
        {(id) => <select id={id} value={settings.codeAutoCompact} onChange={(e) => void patchSettings({ codeAutoCompact: Number(e.target.value) })}><option value={0}>Off</option>{[100_000, 200_000, 400_000, 600_000, 800_000, 1_000_000].map((n) => <option key={n} value={n}>{n >= 1_000_000 ? '1M' : `${n / 1000}k`} tokens</option>)}</select>}
      </SettingRow>
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
