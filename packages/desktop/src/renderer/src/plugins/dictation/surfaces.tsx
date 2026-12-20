import { useEffect, useState, type FC } from 'react'
import { DEFAULT_DICTATION, type DictationPrefs } from '@boathouse/protocol'
import { SettingRow } from '../../pages/settingRow'
import { ShortcutField } from '../../pages/ShortcutField'
import { Button, Switch } from '../../ui'
import { t } from '../../../../shared/i18n'

function DictationSettings() {
  const [s, setS] = useState<DictationPrefs | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { window.desktop.dictation?.getSettings().then(setS).catch(() => {}) }, [])
  if (!s) return null
  const save = (patch: Partial<DictationPrefs>) => {
    setErr(null)
    void window.desktop.dictation?.setSettings(patch).then((r) => { setS(r.settings); if (!r.ok) setErr(r.error) })
  }
  return (
    <>
      <SettingRow setting="voice.dictate" label={t('Dictate anywhere')} desc={t('Press the shortcut, speak, press it again: the words are pasted into the app in front. Speech is turned into text on this Mac. Text is pasted without line breaks, and password fields are skipped.')}>
        <Switch checked={s.on} label={t('Dictate anywhere')} onChange={(v) => save({ on: v })} />
      </SettingRow>
      {s.on && (
        <SettingRow setting="voice.dictate-shortcut" label={t('Dictate anywhere shortcut')} desc={t('macOS asks for Accessibility the first time, so Tabs can paste for you.')}>
          <ShortcutField id="dictate-anywhere-shortcut" ariaLabel="Dictate anywhere shortcut" value={s.shortcut} defaultValue={DEFAULT_DICTATION.shortcut} onChange={(shortcut) => save({ shortcut })} />
          <Button size="sm" variant="ghost" onClick={() => void window.desktop.dictation?.openAccessibility()}>{t('Open Accessibility')}</Button>
        </SettingRow>
      )}
      {err && <div className="error-text" role="alert">{err}</div>}
    </>
  )
}
export const settingsSections: Record<string, FC> = { dictation: DictationSettings }
