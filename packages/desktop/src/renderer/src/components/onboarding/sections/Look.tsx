import { DEFAULT_SETTINGS, pickThemePatch, themeById, type Settings } from '@boathouse/protocol'
import { useSyncExternalStore } from 'react'
import { t } from '../../../../../shared/i18n'
import { notifyError, useApp } from '../../../context'
import { themeAttrs } from '../../../lib/appearance'
import { Segmented } from '../../../ui'
import { AccentSwatches } from '../../appearance/Accent'
import { ModeSwitch, ThemeCards, builtInCards, ownCards, pickBothPatch } from '../../appearance/ThemeCards'
import type { SetupSection } from './types'

// A pick that lands on the default still counts, so it is remembered apart from the settings.
const KEY = 'boathouse.setup.look'
const subs = new Set<() => void>()
const subscribe = (f: () => void): (() => void) => { subs.add(f); return () => { subs.delete(f) } }
const read = (): boolean => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
function remember(): void {
  try { localStorage.setItem(KEY, '1') } catch { /* no storage */ }
  subs.forEach((f) => f())
}
const changed = (s: Settings): boolean => (['theme', 'themeLight', 'themeDark', 'accent', 'density'] as const).some((k) => s[k] !== undefined && s[k] !== DEFAULT_SETTINGS[k])

function useStatus() {
  const { settings } = useApp()
  const picked = useSyncExternalStore(subscribe, read)
  return { done: picked || changed(settings), text: themeById(themeAttrs(settings.theme, undefined, settings).id).label }
}

function Body() {
  const { settings, patchSettings } = useApp()
  const save = (patch: Partial<Settings>): void => { remember(); void patchSettings(patch).catch(notifyError) }
  return (
    <div className="look-section">
      <ModeSwitch compact settings={settings} onChange={save} />
      <div className="theme-scroll">
        <ThemeCards compact label={t('Themes')} settings={settings} cards={[...builtInCards(), ...ownCards(settings.customThemes ?? [])]} onPick={(d) => save(pickThemePatch(settings, d.id))} onPickBoth={(l, d) => save(pickBothPatch(settings, l.id, d.id))} />
      </div>
      <div className="look-row"><span>{t('Accent')}</span><AccentSwatches settings={settings} onChange={(accent) => save({ accent })} /></div>
      <div className="look-row">
        <span>{t('Text size')}</span>
        <Segmented<string> label={t('Text size')} value={settings.density ?? 'default'} options={[{ value: 'compact', label: t('Small') }, { value: 'default', label: t('Default') }, { value: 'comfortable', label: t('Large') }]} onChange={(v) => save({ density: v as Settings['density'] })} />
      </div>
    </div>
  )
}

export const look: SetupSection = { id: 'look', order: 10, title: () => t('Look'), desc: () => t('Colours, accent and text size'), action: () => t('Choose'), useStatus, Body }
