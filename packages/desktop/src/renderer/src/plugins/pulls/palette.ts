import { openItem, stageGet } from '../../lib/stage'
import { frontScope } from '../../lib/tabScope'
import type { PaletteAction } from '../../lib/pluginActions'

/** ⌘K: Open pull requests. Listed only while a coding page is in front (read at each ⌘K open). */
export const paletteActions = (): PaletteAction[] => frontScope(stageGet()) !== 'coding' ? [] : [{
  id: 'pulls-open', label: 'Open pull requests', keywords: 'pull request pr merge review github gitlab checks',
  run(env) {
    const id = env.agentId ?? env.homeBotId
    if (!id) return env.toast('Open a chat first')
    env.select(id); env.navigate('chat')
    setTimeout(() => openItem({ kind: 'pulls', ref: 'all', botId: id, title: 'Pull requests' }, { beside: true }), 60)
  },
}]
