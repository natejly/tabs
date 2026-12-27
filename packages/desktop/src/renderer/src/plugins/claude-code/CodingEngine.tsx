import { CODE_ENGINE_LABELS, CODE_ENGINES, type CodeEngineId } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../../context'
import { api, ApiError, errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Select, Switch } from '../../ui'
import { t } from '../../../../shared/i18n'

/** Which CLI runs a Bot's coding sessions by default. The only place the default is set. */
export function CodingEngine() {
  const [engine, setEngine] = useState<CodeEngineId | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => { api.defaultCodingEngine().then((r) => setEngine(r.engine)).catch((e) => { if (!(e instanceof ApiError && e.status === 403)) setNote(errText(e)) }) }, [])
  const pick = async (e: CodeEngineId) => { setBusy(true); setNote(null); try { setEngine((await api.setCodingEngine(e)).engine) } catch (x) { setNote(errText(x)) } finally { setBusy(false) } }
  return (
    <div className="card" role="group" aria-label={t('Default engine')}>
      <SettingRow label={t('Default engine')} setting="models.coding-engine" desc={t('Runs your Bots\' coding sessions. A Bot can pick its own.')}>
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

/** What a session does when its plan runs out. */
export function LimitRow() {
  const { settings, patchSettings } = useApp()
  return (
    <>
      <SettingRow label={t('At a usage limit')} setting="models.coding-limits" desc={t('Resume at reset, wait for you, or stop.')}>
        {(id) => <select id={id} value={settings.codeLimitRecovery} onChange={(e) => void patchSettings({ codeLimitRecovery: e.target.value as 'resume' | 'snooze' | 'off' })}><option value="resume">{t('Resume at reset')}</option><option value="snooze">{t('Snooze until I resume')}</option><option value="off">{t('Stop with the error')}</option></select>}
      </SettingRow>
    </>
  )
}

/** How an open session behaves and what its message box shows. */
export function InSessionRows() {
  const { settings, patchSettings } = useApp()
  return (
    <>
      <SettingRow label={t('Suggest the next prompt')} setting="models.coding-suggest" desc={t('Tab accepts a guessed next message. Uses your plan.')}>
        {() => <Switch label={t('Suggest the next prompt')} checked={!!settings.codeSuggestPrompt} onChange={(v) => void patchSettings({ codeSuggestPrompt: v })} />}
      </SettingRow>
      <SettingRow label={t('Effort in the model chip')} setting="models.coding-effort-display" desc={t('Show the effort as a name or as level bars.')}>
        {(id) => <select id={id} value={settings.codeEffortDisplay} onChange={(e) => void patchSettings({ codeEffortDisplay: e.target.value as 'label' | 'bars' })}><option value="label">{t('Name')}</option><option value="bars">{t('Bars')}</option></select>}
      </SettingRow>
    </>
  )
}

/** What happens to a session that grows long or moves; rarely changed. */
export function LongSessionRows() {
  const { settings, patchSettings } = useApp()
  return (
    <>
      <SettingRow label={t('History kept on handoff')} setting="models.coding-handoff" desc={t('How much chat moves to the new session.')}>
        {(id) => <Select id={id} label={t('History kept on handoff')} value={String(settings.codeHandoffTokens)} options={[...new Set([4000, 8000, 16_000, 32_000, 64_000, settings.codeHandoffTokens])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: t('{v0} tokens', { v0: `${Math.round(n / 100) / 10}k` }) }))} onChange={(v) => void patchSettings({ codeHandoffTokens: Number(v) })} />}
      </SettingRow>
      <SettingRow label={t('Compact long idle sessions')} setting="models.coding-compaction" desc={t('Claude Code only, for sessions over 200k tokens.')}>
        {(id) => <select id={id} value={settings.codeIdleCompaction} onChange={(e) => void patchSettings({ codeIdleCompaction: e.target.value as 'never' | 'on-return' | 'before-expiry' })}><option value="never">{t('Never')}</option><option value="on-return">{t('When I return')}</option><option value="before-expiry">{t('Before the cache expires')}</option></select>}
      </SettingRow>
      <SettingRow label={t('Compact new sessions at')} setting="models.coding-autocompact" desc={t('Off leaves it to Claude Code.')}>
        {(id) => <select id={id} value={settings.codeAutoCompact} onChange={(e) => void patchSettings({ codeAutoCompact: Number(e.target.value) })}><option value={0}>{t('Off')}</option>{[100_000, 200_000, 400_000, 600_000, 800_000, 1_000_000].map((n) => <option key={n} value={n}>{t('{v0} tokens', { v0: n >= 1_000_000 ? '1M' : `${n / 1000}k` })}</option>)}</select>}
      </SettingRow>
    </>
  )
}

/** Models the engines do not list themselves. */
export function ExtraModelsRow() {
  const { settings, patchSettings } = useApp()
  return (
    <SettingRow label={t('Extra coding models')} setting="models.coding-models" desc={t('One model ID per line. Add | and a name to rename it.')}>
      {(id) => <textarea id={id} rows={3} defaultValue={(settings.codeCustomModels ?? []).join('\n')} placeholder={t('One model id per line')} onBlur={(e) => void patchSettings({ codeCustomModels: [...new Set(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))] })} />}
    </SettingRow>
  )
}

/** How a terminal closes and reads aloud. Its text size is in Appearance. */
export function TerminalRows() {
  const { settings, patchSettings } = useApp()
  return (
    <>
      <SettingRow label={t('Confirm closing a terminal')} setting="models.terminal-confirm-close" desc={t('Closing stops what is running and clears its history.')}>
        {() => <Switch label={t('Confirm closing a terminal')} checked={settings.terminalConfirmClose} onChange={(v) => void patchSettings({ terminalConfirmClose: v })} />}
      </SettingRow>
      <SettingRow label={t('Terminal screen-reader mode')} setting="models.terminal-screen-reader" desc={t('Lets a screen reader read the terminal.')}>
        {() => <Switch label={t('Terminal screen-reader mode')} checked={settings.terminalScreenReader} onChange={(v) => void patchSettings({ terminalScreenReader: v })} />}
      </SettingRow>
    </>
  )
}
