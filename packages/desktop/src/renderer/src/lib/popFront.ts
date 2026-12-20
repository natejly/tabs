import { isFileRef } from './htmlPage'
import { popOutApp, type AppPop } from './popout'
import type { StageItem } from './stage'

/** What ⌘⌥O and ⌘K "Open in its own window" pop out: the front web or coding-session tab, else the Bot's chat. Null when there is neither. */
export function popFrontItem(front: StageItem | undefined, bot: { id: string; name: string } | null | undefined): AppPop | null {
  if (front && ((front.kind === 'web' && !isFileRef(front.ref)) || front.kind === 'code')) return { type: front.kind as 'web' | 'code', id: front.ref, kind: front.botId, title: front.title }
  return bot ? { type: 'chat', id: bot.id, title: bot.name } : null
}

/** Pops the front item out; a tab leaves this window once its own has opened. False when there is nothing to pop or no desktop bridge. */
export function popOutFront(front: StageItem | undefined, bot: { id: string; name: string } | null | undefined, closeTab: (id: string) => void): boolean {
  const item = popFrontItem(front, bot)
  return !!item && popOutApp(item, item.type === 'chat' || !front ? {} : { onOpen: () => closeTab(front.id) })
}
