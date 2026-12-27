import { ACCENTS, themeById, type Settings } from '@boathouse/protocol'
import type { CSSProperties } from 'react'
import { t } from '../../../../shared/i18n'
import { themeAttrs } from '../../lib/appearance'
import { Button, Tip } from '../../ui'
import './appearance.css'

/** The accent swatches: Settings > Appearance and setup. */
export function AccentSwatches({ settings, onChange }: { settings: Settings; onChange: (accent: Settings['accent']) => void }) {
  // Painted from the theme data, never var(--accent): that mirrors whatever is picked and made the default swatch unidentifiable.
  const def = themeById(themeAttrs(settings.theme, undefined, settings).id)
  const tabsTheme = def.id === 'dark' || def.id === 'light'
  const swatch = (a: Settings['accent']): string => a === 'system' ? 'var(--accent-sys, #007aff)' : a === 'default' || a === 'ink' ? def.t.accent : ACCENTS[a as keyof typeof ACCENTS][def.base === 'dark' ? 'd' : 'l'][0]
  const now = settings.accent === undefined || (settings.accent === 'default' && tabsTheme) ? (tabsTheme ? 'system' : 'default') : settings.accent
  const names: Record<string, string> = { system: t('System'), default: t('Theme'), ink: t('Ink') }
  return (
    <div className="swatches" role="radiogroup" aria-label={t('Accent')}>
      {(['system', ...(tabsTheme ? [] : ['default']), 'ink', ...Object.keys(ACCENTS)] as Settings['accent'][]).map((a) => (
        <Tip key={a} label={names[a] ?? a}><Button variant="ghost" role="radio" aria-checked={now === a} aria-label={names[a] ?? a} className="swatch" style={{ '--sw': swatch(a) } as CSSProperties} onClick={() => onChange(a)} /></Tip>
      ))}
    </div>
  )
}
