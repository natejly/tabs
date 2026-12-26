import { COMMAND_SEARCH_ENGINES, type CommandPrefs } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { SettingRow } from '../../pages/settingRow'
import { isMac } from '../../components/ShortcutList'
import { Button, Select, Switch } from '../../ui'
import { t } from '../../../../shared/i18n'


/** Settings for instant commands. Speech never reaches this page: it is matched in the main process. */
export function CommandsSettings() {
  const [s, setS] = useState<CommandPrefs | null>(null)
  const [ax, setAx] = useState<boolean | null>(null)
  useEffect(() => {
    const c = window.desktop.commands
    if (!c) return
    c.getSettings().then(setS).catch(() => {})
    c.status().then((r) => setAx(r.accessibility)).catch(() => {})
  }, [])
  if (!s || !isMac()) return null // both need the Mac helper
  const save = (patch: Partial<CommandPrefs>) => { void window.desktop.commands?.setSettings(patch).then(setS) }
  return (
    <>
      <SettingRow setting="voice.commands" label={t('Instant commands')} desc={t('Hold fn and say: open an app, move the window, control music.')}>
        <Switch checked={s.on} label={t('Instant commands')} onChange={(v) => save({ on: v })} />
        {s.on && ax === false && <Button size="sm" variant="ghost" onClick={() => void window.desktop.commands?.openAccessibility()}>{t('Allow Accessibility')}</Button>}
      </SettingRow>
      {s.on && (
        <SettingRow setting="voice.commands-search" label={t('Instant command search')} desc={t('Which engine "search for…" uses.')}>
          <Select label={t('Instant command search')} value={s.search} onChange={(v) => save({ search: v as CommandPrefs['search'] })} options={[{ value: 'off', label: t('Off') }, ...COMMAND_SEARCH_ENGINES.map((e) => ({ value: e.id, label: e.label }))]} />
        </SettingRow>
      )}
    </>
  )
}
