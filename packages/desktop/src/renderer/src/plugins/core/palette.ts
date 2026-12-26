import { THEMES, customThemeDefs, modePatch, pickThemePatch, type ThemeMode } from '@boathouse/protocol'
import type { PaletteAction } from '../../lib/pluginActions'
import { promptLink } from '../../lib/osLink'

/** ⌘K > "Change theme…" (one row per theme) and "Change appearance…" (System, Light, Dark). The options also match at the root ("Theme: Midnight"). */
export function paletteActions(): PaletteAction[] {
  // A theme row sets that theme for its own half (light or dark) and shows it when that half is the one in use.
  const set = (id: string) => (env: Parameters<PaletteAction['run']>[0]) => env.patchSettings(pickThemePatch(env.settings, id)).then(() => undefined)
  const mode = (m: ThemeMode) => (env: Parameters<PaletteAction['run']>[0]) => env.patchSettings(modePatch(env.settings, m)).then(() => undefined)
  return [
    {
      id: 'copy-prompt-link', label: 'Copy a prompt link for the text on the clipboard', detail: 'Share', keywords: 'draft link deep link boathouse url prefill',
      async run(env) {
        const t = (await navigator.clipboard.readText().catch(() => '')).trim()
        if (!t) return env.toast('Copy the prompt text first')
        await navigator.clipboard.writeText(promptLink(t, env.agentId))
        env.toast(t.length > 8000 ? 'Link copied. The prompt was cut to 8,000 characters' : 'Prompt link copied. Opening it fills a draft; nothing is sent')
      },
    },
    { id: 'theme', label: 'Change theme…', drill: 'Theme: ', keywords: 'appearance dark light midnight colors', run: () => undefined },
    ...[...THEMES, ...customThemeDefs()].map((t): PaletteAction => ({ id: `theme-${t.id}`, label: `Theme: ${t.label}`, detail: 'Appearance', keywords: 'change theme appearance colors', run: set(t.id) })),
    { id: 'appearance', label: 'Change appearance…', drill: 'Appearance: ', keywords: 'theme mode system light dark', run: () => undefined },
    ...(['system', 'light', 'dark'] as const).map((m): PaletteAction => ({ id: `theme-mode-${m}`, label: `Appearance: ${m === 'system' ? 'System' : m === 'light' ? 'Light' : 'Dark'}`, detail: 'Appearance', keywords: 'change theme appearance mode follow system', run: mode(m) })),
  ]
}
