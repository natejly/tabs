import { openItem } from '../../lib/stage'
import type { PaletteAction } from '../../lib/pluginActions'

/** ⌘K: Open issues. */
export const paletteActions = (): PaletteAction[] => [{
  id: 'issues-open', label: 'Open issues', keywords: 'issue tracker linear jira github gitlab ticket',
  run(env) {
    const id = env.agentId ?? env.homeBotId
    if (!id) return env.toast('Open a chat first')
    env.select(id); env.navigate('chat')
    setTimeout(() => openItem({ kind: 'issues', ref: 'all', botId: id, title: 'Issues' }, { beside: true }), 60)
  },
}]
