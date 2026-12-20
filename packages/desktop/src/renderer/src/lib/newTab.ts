import { emit } from './bus'
import { newTabProfile, setTabProfile } from './webProfiles'
import { openItem, stageDispatch, stageGet } from './stage'

/** The New tab (⌘T, Open, the strip's +): one per Bot scope. Front it and focus its field, or create it (showing the Stage if hidden). */
export function openNewTab(botId: string, profile?: string): void {
  const have = stageGet().items.find((i) => i.kind === 'newtab' && i.botId === botId)
  if (have) { setTabProfile(have.ref, profile ?? newTabProfile()); stageDispatch({ t: 'focus', id: have.id }); emit('newtab-focus', have.id); return }
  const ref = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  setTabProfile(ref, profile ?? newTabProfile()) // the page this New tab opens lands in this profile
  openItem({ kind: 'newtab', ref, botId, title: 'New tab' })
}
