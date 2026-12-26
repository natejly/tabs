import { CODE_ENGINE_LABELS, CODE_ENGINES, type CodeEngineId } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../../context'
import { api, ApiError, errText } from '../../api'
import { tabApi } from './tab/api'
import { modelChoices } from './tab/claude'
import { SettingRow } from '../../pages/settingRow'
import { Select, Switch } from '../../ui'
import { t } from '../../../../shared/i18n'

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
    <div className="card" role="group" aria-label={t('Coding engine')}>
      <SettingRow label={t('Coding engine')} setting="models.coding-engine" desc={t('Which CLI runs your Bots\' coding sessions. A Bot can pick its own in its settings.')}>
        {(id) => (
          <select id={id} value={engine ?? 'claude-code'} disabled={!engine || busy} onChange={(e) => void pick(e.target.value as CodeEngineId)}>
            {CODE_ENGINES.map((e) => <option key={e} value={e}>{CODE_ENGINE_LABELS[e]}</option>)}
          </select>
        )}
      </SettingRow>
      <SettingRow label={t('Coding model picker')} setting="models.coding-models" desc={t('Extra model ids for the coding model menu, one per line, as the id or id | display name.')}>
        {(id) => <textarea id={id} rows={3} defaultValue={(settings.codeCustomModels ?? []).join('\n')} placeholder={t('One model id per line')} onBlur={(e) => void patchSettings({ codeCustomModels: [...new Set(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))] })} />}
      </SettingRow>
      <SettingRow label={t('Effort in the model chip')} setting="models.coding-effort-display" desc={t('Show the effort as its name or as level bars.')}>
        {(id) => <select id={id} value={settings.codeEffortDisplay} onChange={(e) => void patchSettings({ codeEffortDisplay: e.target.value as 'label' | 'bars' })}><option value="label">{t('Name')}</option><option value="bars">{t('Bars')}</option></select>}
      </SettingRow>
      <SettingRow label={t('Terminal text size')} setting="models.terminal-font-size" desc={t('Text size of the terminals, 8 to 20 pixels.')}>
        {(id) => <select id={id} value={settings.terminalFontSize} onChange={(e) => void patchSettings({ terminalFontSize: Number(e.target.value) })}>{Array.from({ length: 13 }, (_, i) => i + 8).map((n) => <option key={n} value={n}>{t('{n} px', { n })}</option>)}</select>}
      </SettingRow>
      <SettingRow label={t('Confirm closing a terminal')} setting="models.terminal-confirm-close" desc={t('Ask first: closing stops what runs in the terminal and clears its history.')}>
        {() => <Switch label={t('Confirm closing a terminal')} checked={settings.terminalConfirmClose} onChange={(v) => void patchSettings({ terminalConfirmClose: v })} />}
      </SettingRow>
      <SettingRow label={t('Terminal screen-reader mode')} setting="models.terminal-screen-reader" desc={t('Lets a screen reader read the terminal\'s rows, the current line and the caret.')}>
        {() => <Switch label={t('Terminal screen-reader mode')} checked={settings.terminalScreenReader} onChange={(v) => void patchSettings({ terminalScreenReader: v })} />}
      </SettingRow>
      <SettingRow label={t('Fallback coding model')} setting="models.coding-fallback" desc={t('New coding sessions start on this model while their plan is out of usage.')}>
        {(id) => <select id={id} value={settings.codeFallbackModel} onChange={(e) => void patchSettings({ codeFallbackModel: e.target.value })}><option value="">{t('None')}</option>{[...new Set([...models.map((m) => m.id), ...(settings.codeFallbackModel ? [settings.codeFallbackModel] : [])])].map((m) => <option key={m} value={m}>{models.find((x) => x.id === m)?.label ?? m}</option>)}</select>}
      </SettingRow>
      <SettingRow label={t('When a coding session hits its usage limit')} setting="models.coding-limits" desc={t('Resume sends it on at the reset time, snooze waits for you, and stop ends the turn.')}>
        {(id) => <select id={id} value={settings.codeLimitRecovery} onChange={(e) => void patchSettings({ codeLimitRecovery: e.target.value as 'resume' | 'snooze' | 'off' })}><option value="resume">{t('Resume at reset')}</option><option value="snooze">{t('Snooze until I resume')}</option><option value="off">{t('Stop with the error')}</option></select>}
      </SettingRow>
      <SettingRow label={t('History a handoff carries')} setting="models.coding-handoff" desc={t('How much of the conversation goes along when a session continues on another engine, moves or is forked.')}>
        {(id) => <Select id={id} label={t('History a handoff carries')} value={String(settings.codeHandoffTokens)} options={[...new Set([4000, 8000, 16_000, 32_000, 64_000, settings.codeHandoffTokens])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: t('{v0} tokens', { v0: `${Math.round(n / 100) / 10}k` }) }))} onChange={(v) => void patchSettings({ codeHandoffTokens: Number(v) })} />}
      </SettingRow>
      <SettingRow label={t('Suggest the next prompt')} setting="models.coding-suggest" desc={t('After a turn, Claude Code and Codex guess your next message: Tab takes it. Each guess is one more request on your plan.')}>
        {() => <Switch label={t('Suggest the next prompt')} checked={!!settings.codeSuggestPrompt} onChange={(v) => void patchSettings({ codeSuggestPrompt: v })} />}
      </SettingRow>
      <SettingRow label={t('Compact long idle sessions')} setting="models.coding-compaction" desc={t('Claude Code sessions over 200k tokens can compact when you return or just before the prompt cache lapses.')}>
        {(id) => <select id={id} value={settings.codeIdleCompaction} onChange={(e) => void patchSettings({ codeIdleCompaction: e.target.value as 'never' | 'on-return' | 'before-expiry' })}><option value="never">{t('Never')}</option><option value="on-return">{t('When I return')}</option><option value="before-expiry">{t('Before the cache expires')}</option></select>}
      </SettingRow>
      <SettingRow label={t('Auto-compact after')} setting="models.coding-autocompact" desc={t('New Claude Code sessions compact at this many tokens; Off leaves it to Claude Code.')}>
        {(id) => <select id={id} value={settings.codeAutoCompact} onChange={(e) => void patchSettings({ codeAutoCompact: Number(e.target.value) })}><option value={0}>{t('Off')}</option>{[100_000, 200_000, 400_000, 600_000, 800_000, 1_000_000].map((n) => <option key={n} value={n}>{t('{v0} tokens', { v0: n >= 1_000_000 ? '1M' : `${n / 1000}k` })}</option>)}</select>}
      </SettingRow>
      {note && <div className="error-text" role="alert">{note}</div>}
    </div>
  )
}
