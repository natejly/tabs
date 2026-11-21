import { useEffect, useState, type FC } from 'react'
import { DEFAULT_DICTATION, type DictationPrefs } from '@boathouse/protocol'
import { SettingRow } from '../../pages/settingRow'
import { ShortcutField } from '../../pages/ShortcutField'
import { Switch } from '../../ui'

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
      <SettingRow setting="voice.dictate" label="Dictate anywhere" desc="Press the shortcut to start, press it again to paste into the app in front. macOS asks for Accessibility once (see Permissions below).">
        <>
          {s.on && <ShortcutField id="dictate-anywhere-shortcut" ariaLabel="Dictate anywhere shortcut" value={s.shortcut} defaultValue={DEFAULT_DICTATION.shortcut} onChange={(shortcut) => save({ shortcut })} />}
          <Switch checked={s.on} label="Dictate anywhere" onChange={(v) => save({ on: v })} />
        </>
      </SettingRow>
      <span className="hint">Text is pasted without line breaks, so press Return yourself. Password fields are skipped.</span>
      {err && <div className="error-text" role="alert">{err}</div>}
    </>
  )
}
export const settingsSections: Record<string, FC> = { dictation: DictationSettings }
