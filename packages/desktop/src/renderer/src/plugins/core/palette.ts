import { THEMES } from '@boathouse/protocol'
import type { ThemeSetting } from '@boathouse/protocol'
import type { PaletteAction } from '../../lib/pluginActions'
import { promptLink } from '../../lib/osLink'

/** ⌘K > "Change theme…": one row per theme, plus System (follows macOS). The options also match at the root ("Theme: Midnight"). */
export function paletteActions(): PaletteAction[] {
  const set = (id: ThemeSetting) => (env: Parameters<PaletteAction['run']>[0]) => env.patchSettings({ theme: id }).then(() => undefined)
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
    ...[...THEMES.map((t) => ({ id: t.id as ThemeSetting, label: t.label })), { id: 'system' as ThemeSetting, label: 'System' }].map((t): PaletteAction => ({ id: `theme-${t.id}`, label: `Theme: ${t.label}`, detail: 'Appearance', keywords: 'change theme appearance', run: set(t.id) })),
  ]
}
