import { pickThemePatch, type ThemeDef } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { t } from '../../../../shared/i18n'
import { notifyError, useApp } from '../../context'
import { setThemePreview } from '../../lib/appearance'
import { on } from '../../lib/bus'
import { showToast } from '../../lib/toast'
import { Dialog } from '../../ui'
import { ThemeCards, builtInCards, inUse, ownCards, pickBothPatch } from './ThemeCards'
import './appearance.css'

/** Change theme (Mod+Alt+A): the compact cards. Moving over one previews it on the whole app; Esc puts the old look back. */
function Picker({ onClose }: { onClose: () => void }) {
  const { settings, patchSettings } = useApp()
  useEffect(() => () => setThemePreview(null), [])
  // Start on the theme showing now, so arrows move from it.
  useEffect(() => { document.querySelector<HTMLElement>('.theme-picker [data-pick][tabindex="0"]')?.focus() }, [])
  const save = (patch: object, note?: string): void => {
    void patchSettings(patch).catch(notifyError)
    onClose()
    if (note) showToast(note)
  }
  const pick = (def: ThemeDef): void => {
    // Picking for the mode that is not showing changes nothing on screen: say what happened.
    const patch = pickThemePatch(settings, def.id)
    const hidden = settings.theme !== 'system' && !patch.theme && inUse(settings)[def.base] !== def.id
    save(patch, hidden ? (def.base === 'light' ? t('{v0} is now your light theme.', { v0: def.label }) : t('{v0} is now your dark theme.', { v0: def.label })) : undefined)
  }
  return (
    <Dialog title={t('Change theme')} size="lg" className="theme-picker" scrimClassName="theme-picker-scrim" onClose={onClose}>
      <ThemeCards compact label={t('Themes')} settings={settings} cards={[...builtInCards(), ...ownCards(settings.customThemes ?? [])]} onPick={pick} onPickBoth={(l, d) => save(pickBothPatch(settings, l.id, d.id))} onPreview={setThemePreview} />
    </Dialog>
  )
}

export function ThemePickerHost() {
  const [open, setOpen] = useState(false)
  useEffect(() => on('theme-picker', () => setOpen(true)), [])
  return open ? <Picker onClose={() => setOpen(false)} /> : null
}
