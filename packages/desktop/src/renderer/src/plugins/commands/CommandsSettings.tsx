import { SEARCH_ENGINES, type CommandPrefs } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { SettingRow } from '../../pages/settingRow'
import { Switch } from '../../ui'

const FIXED = 'Open an app ("open Calendar"), move the window ("move window left", "full screen"), control music ("pause", "next track", "volume down"), and search ("search for tide tables").'

/** Settings for instant commands. Speech never reaches this page: it is matched in the main process. */
export function CommandsSettings() {
  const [s, setS] = useState<CommandPrefs | null>(null)
  useEffect(() => {
    const c = window.desktop.commands
    if (!c) return
    c.getSettings().then(setS).catch(() => {})
  }, [])
  if (!s) return null
  const save = (patch: Partial<CommandPrefs>) => { void window.desktop.commands?.setSettings(patch).then(setS) }
  const engine = SEARCH_ENGINES.find((e) => e.id === s.search)
  return (
    <>
      <SettingRow setting="voice.commands" label="Instant commands" desc={`Hold fn and say a command to run it at once, with no Bot. Anything that sends or buys still asks first.${engine ? ` Searches use your search engine in General (${engine.label}).` : ''}`}>
        <Switch checked={s.on} label="Instant commands" onChange={(v) => save({ on: v })} />
      </SettingRow>
      <span className="hint" data-setting="voice.commands-list">{FIXED}</span>
      <span className="hint" data-setting="voice.commands-speech">Your speech is turned into text on this Mac.</span>
    </>
  )
}
