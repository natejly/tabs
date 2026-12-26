import { useGlass } from '../../lib/glass'
import { modePatch, pickThemePatch, rescuePatch, isCustomThemeId, setCustomThemes, themeById, type CustomTheme } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { t } from '../../../../shared/i18n'
import { useApp } from '../../context'
import { openThemeEditor, useThemeEditor } from '../../lib/themeEditor'
import { Sec, type Save } from '../../pages/common'
import { LayoutSection, TypographySection } from '../../pages/SettingsDisplay'
import { SettingRow } from '../../pages/settingRow'
import { Button, Segmented, Switch } from '../../ui'
import { ThemeActions, ThemeEditor, ThemeImportDialog } from '../ThemeEditor'
import { CommunityThemes, EnvironmentThemes } from '../ThemeSources'
import { AccentSwatches } from './Accent'
import { PanelPreview } from './Samples'
import { ModeSwitch, ThemeCards, builtInCards, inUse, ownCards, pickBothPatch } from './ThemeCards'
import './appearance.css'

/** Settings > Appearance, in T3's order: mode, themes, accent, type, motion and glass, then the rest. */
export function AppearancePage({ save }: { save: Save }) {
  const glass = useGlass()
  const { settings } = useApp()
  const themes = settings.customThemes ?? []
  const editing = useThemeEditor()
  const [importing, setImporting] = useState(false)
  const community = useRef<HTMLDivElement>(null)
  useEffect(() => () => openThemeEditor(null), []) // leaving Settings closes the editor (its unmount drops the live preview)
  // Register the new list before picking: the pick patch reads the base of a theme that only exists in this list.
  const saveThemes = async (next: CustomTheme[], pick?: CustomTheme): Promise<void> => {
    setCustomThemes(next)
    const gone = [settings.theme, settings.themeLight, settings.themeDark].some((id) => isCustomThemeId(id) && !next.some((c) => c.id === id))
    await save({ customThemes: next, ...(pick ? pickThemePatch(settings, pick.id) : {}), ...(gone ? rescuePatch(settings) : {}) }) // a removed theme in use falls back to the stock pair
  }
  const used = inUse(settings)
  const cards = { settings, onPick: (d: { id: string }) => void save(pickThemePatch(settings, d.id)), onPickBoth: (l: { id: string }, d: { id: string }) => void save(pickBothPatch(settings, l.id, d.id)) }
  const search = (): void => {
    community.current?.scrollIntoView({ block: 'start' })
    community.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
  }
  return (
    <>
    <Sec title={t('Look and feel')}>
      <SettingRow setting="appearance.theme" label={t('Mode')} desc={t('System follows this computer between your light and dark themes.')} block>
        <ModeSwitch settings={settings} onChange={(p) => void save(p)} />
      </SettingRow>
    </Sec>
    <Sec title={t('Themes')} actions={<div className="theme-toolbar">
      <Button variant="secondary" size="sm" icon="plus" onClick={() => openThemeEditor('new')}>{t('Create theme')}</Button>
      <Button variant="secondary" size="sm" icon="upload" onClick={() => setImporting(true)}>{t('Add theme')}</Button>
      <Button variant="secondary" size="sm" icon="search" onClick={search}>{t('Find themes')}</Button>
    </div>}>
      <SettingRow setting="appearance.theme-light" label={t('Light theme')} desc={t('Pick the light picture on a card.')}>
        <span data-testid="light-theme-name">{themeById(used.light).label}</span>
      </SettingRow>
      <SettingRow setting="appearance.theme-dark" label={t('Dark theme')} desc={t('Pick the dark picture on a card.')}>
        <span data-testid="dark-theme-name">{themeById(used.dark).label}</span>
      </SettingRow>
      <div className="set-row block">
        <ThemeCards label={t('Built-in themes')} cards={builtInCards()} {...cards} />
      </div>
      <SettingRow setting="appearance.custom-themes" label={t('Custom themes')} desc={themes.length ? undefined : t('Make your own, or add a T3 Code or VS Code theme file.')} block>
        {themes.length > 0 && <ThemeCards label={t('Your themes')} cards={ownCards(themes)} {...cards} actions={(c) => <ThemeActions theme={c.custom!} themes={themes} onChange={(next) => { void saveThemes(next) }} />} />}
      </SettingRow>
      <SettingRow setting="appearance.environment-themes" label={t('Themes on this computer')} desc={t('Themes published from this computer\'s themes folder with the tabs theme command, or by a Bot you approved. Use switches to one; Follow keeps it updated; Duplicate makes your own copy.')} block>
        <EnvironmentThemes themes={themes} />
      </SettingRow>
      <div ref={community}>
        <SettingRow setting="appearance.community-themes" label={t('Community themes')} desc={t('Search VS Code theme extensions on Open VSX and install them. One extension can bring several variants.')} block>
          <CommunityThemes themes={themes} onChange={(next) => { void saveThemes(next) }} />
        </SettingRow>
      </div>
    </Sec>
    <Sec title={t('Colour')}>
      <SettingRow setting="appearance.accent" label={t('Accent')} block>
        <AccentSwatches settings={settings} onChange={(accent) => void save({ accent })} />
      </SettingRow>
    </Sec>
    <TypographySection save={save} />
    <Sec title={t('Motion and glass')}>
      <SettingRow setting="appearance.panel-animation" label={t('Panel animations')} desc={t('How long the sidebar and tabs take to slide in and out, in milliseconds. 0 turns all motion off. Reduce Motion in your system settings always wins.')} block>
        <span className="g-opacity"><input type="range" min={0} max={400} step={50} value={settings.panelAnimation ?? 200} aria-label={t('Panel animations')} onChange={(e) => void save({ panelAnimation: Number(e.target.value) })} /><span aria-hidden>{t('{v0} ms', { v0: settings.panelAnimation ?? 200 })}</span></span>
        <PanelPreview />
      </SettingRow>
      <SettingRow setting="appearance.liquid-glass" label={t('Liquid Glass')} desc={t('Frosted, reflective surfaces like Messages on macOS 27.')}>
        <Switch checked={settings.liquidGlass !== false} label={t('Liquid Glass')} onChange={(v) => void save({ liquidGlass: v })} />
      </SettingRow>
      {settings.liquidGlass !== false && (
        <SettingRow setting="appearance.glass-opacity" label={t('Glass opacity')} desc={t('How see-through the glass is. Lower shows more of the desktop.')}>
          <span className="g-opacity"><input type="range" min={40} max={100} step={5} value={settings.glassOpacity ?? 80} aria-label={t('Glass opacity')} onChange={(e) => void save({ glassOpacity: Number(e.target.value) })} /><span aria-hidden>{settings.glassOpacity ?? 80}</span></span>
        </SettingRow>
      )}
      <SettingRow setting="appearance.contrast" label={t('Contrast')} desc={t('Makes secondary text and borders stronger (above 100) or softer (below 100). Works with Liquid Glass on or off.')}>
        <span className="g-opacity"><input type="range" min={50} max={200} step={10} value={settings.contrast ?? 100} aria-label={t('Contrast')} onChange={(e) => void save({ contrast: Number(e.target.value) })} /><span aria-hidden>{settings.contrast ?? 100}</span></span>
      </SettingRow>
    </Sec>
    <LayoutSection save={save}>
      <SettingRow setting="appearance.panel-side" label={t('Panel side')} desc={t('Where the tabs sit: on the left of the chat, or on the right.')}>
        <Segmented label={t('Panel side')} value={settings.stageSide ?? 'right'} options={[{ value: 'left', label: t('Left') }, { value: 'right', label: t('Right') }]} onChange={(v) => void save({ stageSide: v })} />
      </SettingRow>
      <SettingRow setting="appearance.bot-names" label={t('Show Bot names')} desc={glass ? t('The sidebar shows names when Liquid Glass is off.') : t('Show each Bot\'s name under its icon in the sidebar. Pinned sites show their names too.')}>
        <Switch disabled={glass} checked={!glass && settings.showBotNames === true} label={t('Show Bot names')} onChange={(v) => void save({ showBotNames: v })} />
      </SettingRow>
    </LayoutSection>
    {editing && <ThemeEditor key={editing} id={editing} themes={themes} onClose={() => openThemeEditor(null)} onSave={(next, saved) => { openThemeEditor(null); void saveThemes(next, saved) }} />}
    {importing && <ThemeImportDialog themes={themes} onClose={() => setImporting(false)} onDone={(next, added) => { setImporting(false); void saveThemes(next, added) }} />}
    </>
  )
}
