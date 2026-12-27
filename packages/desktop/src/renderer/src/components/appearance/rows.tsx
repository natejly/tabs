import { THEMES, THEME_PAIRS, customThemeDefs, isThemePair, themeById, type Settings } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { t } from '../../../../shared/i18n'
import { useApp } from '../../context'
import { envLabel } from '../../lib/envLabel'
import type { Save } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { Segmented } from '../../ui'
import { Select } from '../../ui/Select'

/** Coding sessions' own theme (Appearance > Themes). */
export function CodeThemeRow({ save }: { save: Save }) {
  const { settings } = useApp()
  const cur = settings.codeTheme && (isThemePair(settings.codeTheme) || themeById(settings.codeTheme).id === settings.codeTheme) ? settings.codeTheme : ''
  const options = [{ value: '', label: t('Same as the app') }, ...THEME_PAIRS.filter((p) => p.value !== 'pair:default').map((p) => ({ value: p.value, label: t('{v0} (light and dark)', { v0: p.label }) })), ...[...THEMES, ...customThemeDefs()].map((d) => ({ value: d.id, label: d.label }))]
  return (
    <SettingRow setting="appearance.code-theme" label={t('Coding session theme')} desc={t('A separate theme for coding sessions.')}>
      {(id) => <Select id={id} label={t('Coding session theme')} value={cur} options={options} onChange={(v) => void save({ codeTheme: v })} />}
    </SettingRow>
  )
}

export function DashboardStyleRow({ save }: { save: Save }) {
  const { settings } = useApp()
  const cur = settings.dashboardStyle ?? 'apple-hig'
  const options = [{ value: 'apple-hig', label: t('Default') }, { value: 'editorial', label: t('Editorial') }, { value: 'terminal', label: t('Compact') }, { value: 'boathouse', label: t('Match Tabs') }, ...(cur === 'custom' ? [{ value: 'custom', label: t('Custom (set earlier)') }] : [])]
  return (
    <SettingRow setting="appearance.dashboard-style" label={t('Page style')} desc={t('The look of pages and charts Bots make.')}>
      {(id) => <Select id={id} label={t('Page style')} value={cur} options={options} onChange={(v) => void save({ dashboardStyle: v as Settings['dashboardStyle'] })} />}
    </SettingRow>
  )
}

/** Plan limits as used or remaining (the Usage page places it). */
export function UsageShowsRow({ save }: { save: Save }) {
  const { settings } = useApp()
  return (
    <SettingRow setting="appearance.usage-shows" label={t('Usage bars show')} desc={t('Plan limits as left or used.')}>
      <Segmented<string> label={t('Usage bars show')} value={settings.usageShows ?? 'used'} options={[{ value: 'used', label: t('Used') }, { value: 'remaining', label: t('Remaining') }]} onChange={(v) => void save({ usageShows: v as Settings['usageShows'] })} />
    </SettingRow>
  )
}

/** Only Dev and Nightly builds draw a marker (components/EnvBadge.tsx), so only they offer the choice. */
export function EnvBadgeRow({ save }: { save: Save }) {
  const { settings } = useApp()
  const [version, setVersion] = useState('')
  useEffect(() => { window.desktop?.appVersion?.().then(setVersion).catch(() => {}) }, [])
  if (!envLabel(version, !!import.meta.env?.DEV)) return null
  return (
    <SettingRow setting="appearance.env-badge" label={t('Dev and Nightly marker')} desc={t('How a test build is marked.')}>
      <Segmented<string> label={t('Dev and Nightly marker')} value={settings.envBadge ?? 'pill'} options={[{ value: 'pill', label: t('Version pill') }, { value: 'artwork', label: t('Artwork') }, { value: 'none', label: t('None') }]} onChange={(v) => void save({ envBadge: v as Settings['envBadge'] })} />
    </SettingRow>
  )
}
