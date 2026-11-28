import { DEFAULT_QUICK_SHORTCUT } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../api'
import { emit } from '../lib/bus'
import { sidebarKeyLabel } from '../lib/shortcuts'
import { Button } from '../ui'
import { Sec } from './common'
import { SettingRow } from './settingRow'
import { ShortcutField } from './ShortcutField'

/** Settings > Shortcuts: the global quick-entry shortcut and a pointer to the full list. */
export function ShortcutsPage() {
  const [quick, setQuick] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { window.desktop?.shortcuts?.getQuick().then(setQuick).catch(() => {}) }, [])
  const mac = window.desktop?.environment?.platform === 'darwin' || /Mac/.test(navigator.platform)
  const save = async (accel: string) => {
    setErr(null)
    const r = await window.desktop.shortcuts.setQuick(accel).catch((e) => ({ ok: false, error: errText(e), shortcut: quick ?? DEFAULT_QUICK_SHORTCUT }))
    setQuick(r.shortcut)
    if (!r.ok) setErr(errText(r.error ?? 'Could not save'))
  }
  return (
    <Sec title="Shortcuts">
      <SettingRow setting="shortcuts.quick" label="Quick entry shortcut" desc="Opens a small box from any app to message a Bot.">
        {(id) => quick !== null && <ShortcutField id={id} ariaLabel="Quick entry shortcut" value={quick} defaultValue={DEFAULT_QUICK_SHORTCUT} onChange={(s) => void save(s)} />}
      </SettingRow>
      {err && <div className="error-text" role="alert">{err}</div>}
      <SettingRow setting="shortcuts.sidebar-key" label="Hide the sidebar" desc={sidebarKeyLabel(mac)}><Button size="sm" onClick={() => emit('cheatsheet')}>All shortcuts</Button></SettingRow>
    </Sec>
  )
}
