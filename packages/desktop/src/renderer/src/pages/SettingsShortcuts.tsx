import { DEFAULT_QUICK_SHORTCUT } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { errText } from '../api'
import { sidebarKeyLabel } from '../lib/shortcuts'
import { isMac, ShortcutGroups } from '../components/ShortcutList'
import { useApp } from '../context'
import { bindable, chordOf, conflicts, effective, LABELS, REBINDABLE, rebind } from '../../../shared/keybindings'
import { Button } from '../ui'
import { Sec } from './common'
import { SettingRow } from './settingRow'
import { ShortcutField } from './ShortcutField'

/** Settings > Shortcuts: the global quick-entry shortcut and the full list. */
export function ShortcutsPage() {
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
    <Sec title="Keybindings">
      <SettingRow setting="shortcuts.quick" label="Quick entry shortcut" desc="Opens a small box from any app to message a Bot.">
        {(id) => quick !== null && <ShortcutField id={id} ariaLabel="Quick entry shortcut" value={quick} defaultValue={DEFAULT_QUICK_SHORTCUT} onChange={(s) => void save(s)} />}
      </SettingRow>
      {err && <div className="error-text" role="alert">{err}</div>}
      <SettingRow setting="shortcuts.sidebar-key" label="Hide the sidebar" desc={sidebarKeyLabel(isMac())} />
      <RuleEditor />
      <h3 className="cheat-head" style={{ marginTop: 'var(--s-4)' }}>All shortcuts</h3>
      <ShortcutGroups />
    </Sec>
  )
}

/** Per-command rebinding: click a key, press the new chord. Conflicts are flagged, not blocked; Reset puts a command back, Esc while recording unbinds it. Rules save to settings.keybindings; the menu bar's own accelerators keep the defaults. */
function RuleEditor() {
  const { settings, patchSettings } = useApp()
  const mac = isMac()
  const rules = settings.keybindings ?? []
  const eff = effective(rules), clash = new Set(conflicts(rules).flatMap((c) => c.commands))
  const [rec, setRec] = useState<string | null>(null)
  const show = (k: string) => mac ? k.replace(/Mod\+?/, '⌘').replace(/Alt\+?/, '⌥').replace(/Shift\+?/, '⇧').replace(/Ctrl\+?/, '⌃') : k.replace('Mod', 'Ctrl')
  const save = (next: typeof rules) => void patchSettings({ keybindings: next })
  return (
    <>
      <SettingRow setting="shortcuts.keybindings" label="Customize keybindings" desc="Click a key, then press the new one. Esc unbinds. Menu bar items keep their default keys.">
        {rules.length > 0 && <Button type="button" variant="ghost" onClick={() => save([])}>Reset all</Button>}
      </SettingRow>
      {REBINDABLE.map((id) => {
        const b = eff[id]
        return (
          <SettingRow key={id} label={LABELS[id] ?? id} desc={clash.has(id) ? `Also used by another command (${b?.key}).` : b?.custom ? 'Changed from the default.' : undefined}>
            {() => (
              <>
                <Button type="button" aria-label={`${LABELS[id] ?? id}, ${b ? show(b.key) : 'unbound'}. Click to change.`} onClick={() => setRec(id)} onBlur={() => setRec(null)} onKeyDown={(e) => {
                  if (rec !== id) return
                  e.preventDefault()
                  if (e.key === 'Escape') { setRec(null); return save(rebind(rules, id, null)) }
                  const k = chordOf(e.nativeEvent, mac)
                  if (k && bindable(k)) { setRec(null); save(rebind(rules, id, k)) }
                }}>{rec === id ? 'Press the new keys (Esc unbinds)' : b ? show(b.key) : 'Unbound'}</Button>
                {(b?.custom || !b) && <Button type="button" variant="ghost" onClick={() => save(rebind(rules, id, undefined))}>Reset</Button>}
              </>
            )}
          </SettingRow>
        )
      })}
    </>
  )
}
