import { THEMES } from '@boathouse/protocol'
import type { ThemeSetting } from '@boathouse/protocol'
import type { PaletteAction } from '../../lib/pluginActions'

/** ⌘K > "Change theme…": one row per theme, plus System (follows macOS). The options also match at the root ("Theme: Midnight"). */
export function paletteActions(): PaletteAction[] {
  const set = (id: ThemeSetting) => (env: Parameters<PaletteAction['run']>[0]) => env.patchSettings({ theme: id }).then(() => undefined)
  return [
    { id: 'theme', label: 'Change theme…', drill: 'Theme: ', keywords: 'appearance dark light midnight colors', run: () => undefined },
    ...[...THEMES.map((t) => ({ id: t.id as ThemeSetting, label: t.label })), { id: 'system' as ThemeSetting, label: 'System' }].map((t): PaletteAction => ({ id: `theme-${t.id}`, label: `Theme: ${t.label}`, detail: 'Appearance', keywords: 'change theme appearance', run: set(t.id) })),
  ]
}
