import { DEFAULT_QUICK_SHORTCUT } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../api'
import { isMac } from '../components/ShortcutList'
import { useApp } from '../context'
import { bindable, chordOf, conflicts, effective, LABELS, REBINDABLE, rebind, WHEN_FLAGS, whenError } from '../../../shared/keybindings'
import { Button, Switch } from '../ui'
import { Sec } from './common'
import { SettingRow } from './settingRow'
import { ShortcutField } from './ShortcutField'
import { t } from '../../../shared/i18n'

/** Settings > Keybindings: the global quick-entry shortcut and rebinding (the `?` sheet lists them all). */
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
    <Sec title={t('Shortcuts')}>
      <SettingRow setting="shortcuts.quick" label={t('Quick entry shortcut')} desc={t('Opens a small box from any app to message a Bot.')}>
        {(id) => quick !== null && <ShortcutField id={id} ariaLabel="Quick entry shortcut" value={quick} defaultValue={DEFAULT_QUICK_SHORTCUT} onChange={(s) => void save(s)} />}
      </SettingRow>
      {err && <div className="error-text" role="alert">{err}</div>}
      <SettingRow setting="shortcuts.recent-switcher" label={t('Ctrl+Tab switches by recent use')} desc={t('Off steps through tabs in order.')}>
        <Switch checked={settings.recentSwitcher === true} label={t('Ctrl+Tab switches by recent use')} onChange={(v) => void patchSettings({ recentSwitcher: v })} />
      </SettingRow>
      <RuleEditor />
    </Sec>
  )
}

/** Per-command rebinding: click a key, press the new chord. Conflicts are flagged, not blocked; Reset puts a command back, Unassign unbinds it, Esc while recording changes nothing. A condition (`when`) limits where a key applies. Rules save to settings.keybindings, which "Edit as JSON" shows as the keybindings file. */
function RuleEditor() {
  const { settings, patchSettings } = useApp()
  const mac = isMac()
  const rules = settings.keybindings ?? []
  const eff = effective(rules), clash = conflicts(rules)
  const [rec, setRec] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [json, setJson] = useState<string | null>(null)
  const [jsonErr, setJsonErr] = useState<string | null>(null)
  const show = (k: string) => mac ? k.replace(/Mod\+?/, '⌘').replace(/Alt\+?/, '⌥').replace(/Shift\+?/, '⇧').replace(/Ctrl\+?/, '⌃') : k.replace('Mod', 'Ctrl')
  const save = (next: typeof rules) => void patchSettings({ keybindings: next })
  // A ⌃⌘ chord has no key elsewhere.
  const ids = REBINDABLE.filter((id) => mac || !/Mod\+Ctrl|Ctrl\+Mod/.test(eff[id]?.key ?? '')).filter((id) => { const t = q.trim().toLowerCase(); return !t || `${LABELS[id] ?? id} ${eff[id]?.key ?? ''} ${show(eff[id]?.key ?? '')}`.toLowerCase().includes(t) })
  const applyJson = () => {
    try {
      const v = JSON.parse(json ?? '[]') as unknown
      if (!Array.isArray(v) || v.some((r) => !r || typeof r.command !== 'string' || typeof r.key !== 'string' || (r.when !== undefined && (typeof r.when !== 'string' || whenError(r.when))))) throw new Error('Each rule needs a command and a key, and a valid when.')
      setJsonErr(null); setJson(null); save(v as typeof rules)
    } catch (e) { setJsonErr(errText(e)) }
  }
  return (
    <>
      <SettingRow setting="shortcuts.keybindings" label={t('Customize keybindings')} desc={t('Click a key, then press the new one.')}>
        <Button type="button" variant="ghost" onClick={() => { setJsonErr(null); setJson(json === null ? JSON.stringify(rules, null, 2) : null) }}>{json === null ? t('Edit as JSON') : t('Close JSON')}</Button>
        {rules.length > 0 && <Button type="button" variant="ghost" onClick={() => save([])}>{t('Reset all')}</Button>}
      </SettingRow>
      {json !== null && (
        <div className="set-row block">
          <textarea className="ui-field ui-input" rows={8} spellCheck={false} aria-label={t('Keybindings file (JSON)')} value={json} onChange={(e) => setJson(e.target.value)} style={{ fontFamily: 'var(--font-mono)', width: '100%' }} />
          {jsonErr && <div className="error-text" role="alert">{jsonErr}</div>}
          <div className="row"><Button type="button" onClick={applyJson}>{t('Apply')}</Button></div>
        </div>
      )}
      <div className="set-row block"><input className="ui-field ui-input" type="search" placeholder={t('Search commands or keys')} aria-label={t('Search keybindings')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {ids.length === 0 && <p className="hint" role="status">{t('No command matches')}</p>}
      {ids.map((id) => {
        const b = eff[id]
        const when = b?.when ?? ''
        const others = clash.find((c) => c.commands.includes(id))?.commands.filter((x) => x !== id).map((x) => LABELS[x] ?? x)
        const cond = b && <WhenField value={when} onSave={(w) => save(rebind(rules, id, b.key, w))} />
        return (
          <SettingRow key={id} label={LABELS[id] ?? id} desc={others ? t('Also used by {names}.', { names: others.join(', ') }) : b?.custom ? t('Changed from the default.') : undefined}>
            {() => (
              <>
                <span className="kb-more">
                  {b && <Button type="button" variant="ghost" onClick={() => save(rebind(rules, id, null))}>{t('Unassign')}</Button>}
                  {(b?.custom || !b) && <Button type="button" variant="ghost" onClick={() => save(rebind(rules, id, undefined))}>{t('Reset')}</Button>}
                  {!when && cond}
                </span>
                {when && cond}
                <Button type="button" className={others ? 'kb-key kb-clash' : 'kb-key'} data-records-keys={rec === id || undefined} aria-label={`${LABELS[id] ?? id}, ${b ? show(b.key) : 'unbound'}. Click to change.`} onClick={() => setRec(id)} onBlur={() => setRec(null)} onKeyDown={(e) => {
                  if (rec !== id) return
                  e.preventDefault(); e.stopPropagation()
                  if (e.key === 'Escape') return setRec(null)
                  const k = chordOf(e.nativeEvent, mac)
                  if (k && bindable(k)) { setRec(null); save(rebind(rules, id, k)) }
                }}>{rec === id ? t('Press the new keys (Esc cancels)') : b ? show(b.key) : t('Unbound')}</Button>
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
  return <input className="ui-field ui-input kb-when" style={{ width: '9rem' }} aria-label={t('Only when')} aria-invalid={!!err} title={err ?? `Conditions: ${WHEN_FLAGS.join(', ')}`} placeholder={t('When: always')} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { if (!err && v.trim() !== value) onSave(v.trim()) }} />
}
