import type { PaletteAction } from '../../lib/pluginActions'
import { insightApi } from './api'

/** ⌘K: mark the last reply. Read each time the palette opens. */
export function paletteActions(): PaletteAction[] {
  return [
    {
      id: 'insight-wrong', label: 'This was wrong: mark the last reply',
      async run(env) {
        if (!env.agentId) return env.toast('Open a chat first')
        env.toast((await insightApi.toggleMark(env.agentId)).marked ? 'Marked as wrong' : 'Mark removed')
      },
    },
  ]
}
