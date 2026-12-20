import { DEFAULT_QUICK_SHORTCUT } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../api'
import { sidebarKeyLabel } from '../lib/shortcuts'
import { isMac, ShortcutGroups } from '../components/ShortcutList'
import { useApp } from '../context'
import { bindable, chordOf, conflicts, effective, LABELS, REBINDABLE, rebind, WHEN_FLAGS, whenError } from '../../../shared/keybindings'
import { Button, Switch } from '../ui'
import { Sec } from './common'
import { SettingRow } from './settingRow'
import { ShortcutField } from './ShortcutField'
import { SnapShotRows } from './SettingsSnapShots'
import { t } from '../../../shared/i18n'

/** Settings > Shortcuts: the global quick-entry shortcut and the full list. */
export function ShortcutsPage() {
  const { settings, patchSettings } = useApp()
  const [quick, setQuick] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { window.desktop?.shortcuts?.getQuick().then(setQuick).catch(() => {}) }, [])
  const save = async (accel: string) => {
    setErr(null)
    const r = await window.desktop.shortcuts.setQuick(accel).catch((e) => ({ ok: false, error: errText(e), shortcut: quick ?? DEFAULT_QUICK_SHORTCUT }))
    setQuick(r.shortcut)
    if (!r.ok) setErr(errText(r.error ?? 'Could not save'))
  }
  return (
    <Sec title={t('Keybindings')}>
      <SettingRow setting="shortcuts.quick" label={t('Quick entry shortcut')} desc={t('Opens a small box from any app to message a Bot.')}>
        {(id) => quick !== null && <ShortcutField id={id} ariaLabel="Quick entry shortcut" value={quick} defaultValue={DEFAULT_QUICK_SHORTCUT} onChange={(s) => void save(s)} />}
      </SettingRow>
      {err && <div className="error-text" role="alert">{err}</div>}
      <SnapShotRows />
      <SettingRow setting="shortcuts.sidebar-key" label={t('Hide the sidebar')} desc={sidebarKeyLabel(isMac())} />
      <SettingRow setting="shortcuts.recent-switcher" label={t('Ctrl+Tab switches by recent use')} desc={t('Ctrl+Tab lists your tabs by last visit and stays open while Ctrl is held. Off steps through them in strip order, as Chrome does. Ctrl+Alt+Tab always shows the list.')}>
        <Switch checked={settings.recentSwitcher === true} label={t('Ctrl+Tab switches by recent use')} onChange={(v) => void patchSettings({ recentSwitcher: v })} />
      </SettingRow>
      <RuleEditor />
      <h3 className="cheat-head" style={{ marginTop: 'var(--s-4)' }}>{t('All shortcuts')}</h3>
      <ShortcutGroups />
    </Sec>
  )
}

/** Per-command rebinding: click a key, press the new chord. Conflicts are flagged, not blocked; Reset puts a command back, Unassign (or Esc while recording) unbinds it. A condition (`when`) limits where a key applies. Rules save to settings.keybindings, which "Edit as JSON" shows as the keybindings file. */
function RuleEditor() {
  const { settings, patchSettings } = useApp()
  const mac = isMac()
  const rules = settings.keybindings ?? []
  const eff = effective(rules), clash = new Set(conflicts(rules).flatMap((c) => c.commands))
  const [rec, setRec] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [json, setJson] = useState<string | null>(null)
  const [jsonErr, setJsonErr] = useState<string | null>(null)
  const show = (k: string) => mac ? k.replace(/Mod\+?/, '⌘').replace(/Alt\+?/, '⌥').replace(/Shift\+?/, '⇧').replace(/Ctrl\+?/, '⌃') : k.replace('Mod', 'Ctrl')
  const save = (next: typeof rules) => void patchSettings({ keybindings: next })
  const ids = REBINDABLE.filter((id) => { const t = q.trim().toLowerCase(); return !t || `${LABELS[id] ?? id} ${eff[id]?.key ?? ''} ${show(eff[id]?.key ?? '')}`.toLowerCase().includes(t) })
  const applyJson = () => {
    try {
      const v = JSON.parse(json ?? '[]') as unknown
      if (!Array.isArray(v) || v.some((r) => !r || typeof r.command !== 'string' || typeof r.key !== 'string' || (r.when !== undefined && (typeof r.when !== 'string' || whenError(r.when))))) throw new Error('Each rule needs a command and a key, and a valid when.')
      setJsonErr(null); setJson(null); save(v as typeof rules)
    } catch (e) { setJsonErr(errText(e)) }
  }
  return (
    <>
      <SettingRow setting="shortcuts.keybindings" label={t('Customize keybindings')} desc={t('Click a key, then press the new one. Esc or Unassign leaves it unbound. Menu bar items show the new key too.')}>
        <Button type="button" variant="ghost" onClick={() => { setJsonErr(null); setJson(json === null ? JSON.stringify(rules, null, 2) : null) }}>{json === null ? t('Edit as JSON') : t('Close JSON')}</Button>
        {rules.length > 0 && <Button type="button" variant="ghost" onClick={() => save([])}>{t('Reset all')}</Button>}
      </SettingRow>
      {json !== null && (
        <div className="set-row block">
          <textarea className="ui-field ui-input" rows={8} spellCheck={false} aria-label={t('Keybindings file (JSON)')} value={json} onChange={(e) => setJson(e.target.value)} style={{ fontFamily: 'var(--font-mono)', width: '100%' }} />
          {jsonErr && <div className="error-text" role="alert">{jsonErr}</div>}
          <Button type="button" onClick={applyJson}>{t('Apply')}</Button>
        </div>
      )}
      <input className="ui-field ui-input" type="search" placeholder={t('Search commands or keys')} aria-label={t('Search keybindings')} value={q} onChange={(e) => setQ(e.target.value)} />
      {ids.map((id) => {
        const b = eff[id]
        const when = b?.when ?? ''
        return (
          <SettingRow key={id} label={LABELS[id] ?? id} desc={clash.has(id) ? `Also used by another command (${b?.key}).` : b?.custom ? t('Changed from the default.') : undefined}>
            {() => (
              <>
                <Button type="button" aria-label={`${LABELS[id] ?? id}, ${b ? show(b.key) : 'unbound'}. Click to change.`} onClick={() => setRec(id)} onBlur={() => setRec(null)} onKeyDown={(e) => {
                  if (rec !== id) return
                  e.preventDefault()
                  if (e.key === 'Escape') { setRec(null); return save(rebind(rules, id, null)) }
                  const k = chordOf(e.nativeEvent, mac)
                  if (k && bindable(k)) { setRec(null); save(rebind(rules, id, k)) }
                }}>{rec === id ? t('Press the new keys (Esc unbinds)') : b ? show(b.key) : t('Unbound')}</Button>
                {b && <WhenField value={when} onSave={(w) => save(rebind(rules, id, b.key, w))} />}
                {b && <Button type="button" variant="ghost" onClick={() => save(rebind(rules, id, null))}>{t('Unassign')}</Button>}
                {(b?.custom || !b) && <Button type="button" variant="ghost" onClick={() => save(rebind(rules, id, undefined))}>{t('Reset')}</Button>}
              </>
            )}
          </SettingRow>
        )
      })}
    </>
  )
}

/** The condition a key applies in, e.g. `!typing && (web || terminal)`; saved on blur when it parses. */
function WhenField({ value, onSave }: { value: string; onSave(when: string): void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const err = whenError(v)
  return <input className="ui-field ui-input" style={{ width: '12rem' }} aria-label={t('Only when')} aria-invalid={!!err} title={err ?? `Conditions: ${WHEN_FLAGS.join(', ')}`} placeholder={t('Always (no condition)')} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { if (!err && v.trim() !== value) onSave(v.trim()) }} />
}
