import { openItem, stageGet } from '../../lib/stage'
import { frontScope } from '../../lib/tabScope'
import type { PaletteAction } from '../../lib/pluginActions'

/** ⌘K: Open issues (T3 "Open issues" in the command palette). Listed only while a coding page is in front (read at each ⌘K open). */
export const paletteActions = (): PaletteAction[] => frontScope(stageGet()) !== 'coding' ? [] : [{
  id: 'issues-open', label: 'Open issues', keywords: 'issue tracker linear jira github gitlab ticket',
  run(env) {
    const id = env.agentId ?? env.homeBotId
    if (!id) return env.toast('Open a chat first')
    env.select(id); env.navigate('chat')
    setTimeout(() => openItem({ kind: 'issues', ref: 'all', botId: id, title: 'Issues' }, { beside: true }), 60)
  },
}]
