import { emit } from './bus'
import { openItem, stageDispatch, stageGet } from './stage'

/** The New tab (⌘T, Open, the strip's +): one per Bot scope. Front it and focus its field, or create it (showing the Stage if hidden). */
export function openNewTab(botId: string): void {
  const have = stageGet().items.find((i) => i.kind === 'newtab' && i.botId === botId)
  if (have) { stageDispatch({ t: 'focus', id: have.id }); emit('newtab-focus', have.id); return }
  openItem({ kind: 'newtab', ref: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, botId, title: 'New tab' })
}
