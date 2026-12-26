import { useEffect, useState, type FC } from 'react'
import { DEFAULT_DICTATION, type DictationPrefs } from '@boathouse/protocol'
import { SettingRow } from '../../pages/settingRow'
import { isMac } from '../../components/ShortcutList'
import { ShortcutField } from '../../pages/ShortcutField'
import { Button, Switch } from '../../ui'
import { t } from '../../../../shared/i18n'

function DictationSettings() {
  const [s, setS] = useState<DictationPrefs | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { window.desktop.dictation?.getSettings().then(setS).catch(() => {}) }, [])
  if (!s || !isMac()) return null // both need the Mac helper
  const save = (patch: Partial<DictationPrefs>) => {
    setErr(null)
    void window.desktop.dictation?.setSettings(patch).then((r) => { setS(r.settings); if (!r.ok) setErr(r.error) })
  }
  return (
    <>
      <SettingRow setting="voice.dictate" label={t('Dictate anywhere')} desc={t('Speak into any app with a shortcut.')}>
        <Switch checked={s.on} label={t('Dictate anywhere')} onChange={(v) => save({ on: v })} />
      </SettingRow>
      {s.on && (
        <SettingRow setting="voice.dictate-shortcut" label={t('Dictate anywhere shortcut')} desc={t('Needs Accessibility so it can paste.')}>
          <ShortcutField id="dictate-anywhere-shortcut" ariaLabel="Dictate anywhere shortcut" value={s.shortcut} defaultValue={DEFAULT_DICTATION.shortcut} onChange={(shortcut) => save({ shortcut })} />
          <Button size="sm" variant="ghost" onClick={() => void window.desktop.dictation?.openAccessibility()}>{t('Open Accessibility')}</Button>
        </SettingRow>
      )}
      {err && <div className="error-text" role="alert">{err}</div>}
    </>
  )
}
export const settingsSections: Record<string, FC> = { dictation: DictationSettings }
