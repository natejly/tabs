import { SEARCH_ENGINES, type CommandPrefs } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { SettingRow } from '../../pages/settingRow'
import { Switch } from '../../ui'

const FIXED = 'Open an app ("open Calendar"), move the window ("move window left", "full screen"), control music ("pause", "next track", "volume down"), and search ("search for tide tables").'

/** Settings for instant commands. Speech never reaches this page: it is matched in the main process. */
export function CommandsSettings() {
  const [s, setS] = useState<CommandPrefs | null>(null)
  const [ax, setAx] = useState<boolean | null>(null)
  const [mode, setMode] = useState<'fn' | 'shortcut' | null>(null)
  useEffect(() => {
    const c = window.desktop.commands
    if (!c) return
    c.getSettings().then(setS).catch(() => {})
    c.status().then((r) => setAx(r.accessibility)).catch(() => {})
    window.desktop.voice.pttMode?.().then(setMode).catch(() => {})
  }, [])
  if (!s) return null
  const save = (patch: Partial<CommandPrefs>) => { void window.desktop.commands?.setSettings(patch).then(setS) }
  const engine = SEARCH_ENGINES.find((e) => e.id === s.search)
  return (
    <>
      <SettingRow setting="voice.commands" label="Instant commands" desc="Hold fn and say a command to run it at once, with no Bot. Anything that sends or buys still asks first.">
        <Switch checked={s.on} label="Instant commands" onChange={(v) => save({ on: v })} />
      </SettingRow>
      {mode === 'shortcut' && (
        <SettingRow setting="voice.commands-fn" label="Allow the fn key" desc="macOS asks you to allow Input Monitoring for Boathouse.">
          <button type="button" className="btn sm" onClick={() => void window.desktop.voice.openInputSettings?.()}>Input Monitoring</button>
        </SettingRow>
      )}
      <SettingRow
        setting="voice.commands-search"
        label="Search destination"
        desc={engine ? `Words after “search for” are sent to ${engine.label} (${engine.host}) in your default browser.` : 'Search phrases go to the composer. Nothing is sent to a search engine.'}
      >
        {(id) => (
          <select id={id} aria-label="Search destination" value={s.search} onChange={(e) => save({ search: e.target.value as CommandPrefs['search'] })}>
            <option value="off">Off</option>
            {SEARCH_ENGINES.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </select>
        )}
      </SettingRow>
      <span className="hint" data-setting="voice.commands-list">{FIXED}</span>
      <span className="hint" data-setting="voice.commands-speech">Your speech is turned into text on this Mac.</span>
      <SettingRow setting="voice.commands-ax" label="Allow window and music control" desc={ax === true ? 'Allowed. Window moves and music keys work.' : 'Moving windows and music keys need Accessibility for the Boathouse helper.'}>
        <button type="button" className="btn sm" aria-label="Open Accessibility settings for Instant commands" onClick={() => void window.desktop.commands?.openAccessibility()}>Open Accessibility settings</button>
      </SettingRow>
    </>
  )
}
