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
      <SettingRow setting="voice.dictate" label="Dictate anywhere" desc="Press the shortcut to start, press it again to paste into the app in front.">
        <Switch checked={s.on} label="Dictate anywhere" onChange={(v) => save({ on: v })} />
      </SettingRow>
      <SettingRow setting="voice.dictate-shortcut" label="Dictate anywhere shortcut" desc="Works in any app while this is on.">
        {(id) => <ShortcutField id={id} ariaLabel="Dictate anywhere shortcut" value={s.shortcut} defaultValue={DEFAULT_DICTATION.shortcut} onChange={(shortcut) => save({ shortcut })} />}
      </SettingRow>
      <SettingRow setting="voice.dictate-ax" label="Accessibility" desc="Needed to paste into other apps.">
        <button type="button" className="btn sm" aria-label="Open Accessibility settings for Dictate anywhere" onClick={() => void window.desktop.dictation?.openAccessibility()}>Open Accessibility settings</button>
      </SettingRow>
      <span className="hint">Your voice is transcribed on this Mac. Line breaks are removed so a pasted line never runs by itself: press Return yourself. Password fields are refused. If focus changes, the text is copied instead.</span>
      {err && <div className="error-text" role="alert">{err}</div>}
    </>
  )
}
export const settingsSections: Record<string, FC> = { dictation: DictationSettings }
