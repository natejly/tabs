import type { DesktopPlugin } from '../../lib/pluginHost'
import type { PluginModule } from '../registry'

// Pure data (no React, no CodeMirror): the loader below is a dynamic import, so nothing heavy loads until a matching field mounts.
// Ghost-text completion for the markdown editor and the rich composers. Textareas (TAB-5) and the settings page (TAB-6) are other contributions.
export const inlineCompleteDesktop: DesktopPlugin = {
  id: 'inline-complete',
  fields: [
    {
      id: 'ghost-cm',
      applies: (info) => info.kind === 'cm' && (info.surface === 'markdown' || info.surface === 'composer' || info.surface === 'coding-composer'),
      cm: { load: async () => (await import('./cm')).default },
    },
  ],
}

const mod: PluginModule = { id: 'inline-complete', desktop: inlineCompleteDesktop }
export default mod
