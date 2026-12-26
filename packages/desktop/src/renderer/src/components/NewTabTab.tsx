import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { emit, on, requestCodeComposer } from '../lib/bus'
import type { BoxAct, BoxMode } from '../lib/openBox'
import { computerItem, itemId, openItem, openPanel, replaceItem, stageDispatch, stageGet, type OpenItem } from '../lib/stage'
import type { TabViewProps } from '../lib/tabKinds'
import { newWebTab } from '../lib/webTab'
import { profileOfTab } from '../lib/webProfiles'
import { useStageHistory } from '../lib/stageHistory'
import { webMoreItems } from '../lib/webBar'
import { reveal } from '../lib/reveal'
import { NewTabPage } from './NewTabPage'
import { WebToolbar } from './WebToolbar'
import { t } from '../../../shared/i18n'

/** The `newtab` kind: the New tab page as a tab. ↵ turns it into the pick (or switches to it if it is already open and closes this tab), ⇧↵ opens beside, ⌥↵ behind. */
export function NewTabTab({ tab, close }: TabViewProps) {
  const { select, selected, navigate, view, agents } = useApp()
  const [token, setToken] = useState(0)
  useEffect(() => on('newtab-focus', (d) => { if (d === tab.id) setToken((n) => n + 1) }), [tab.id])
  const onPick = (act: BoxAct, mode: BoxMode) => {
    const side = mode === 'beside' ? { beside: true } : mode === 'background' ? { focus: false } : {}
    const bot = tab.botId
    const into = (item: OpenItem) => {
      if (mode !== 'open') return openItem(item, side)
      const id = item.id ?? itemId(item.kind, item.ref, item.botId)
      if (stageGet().items.some((i) => i.id === id)) { stageDispatch({ t: 'focus', id }); close() } else replaceItem(tab.id, item)
    }
    if (act.do === 'web') return into(newWebTab(bot, act.url, profileOfTab(tab.ref)))
    if (act.do === 'item') return into(act.item)
    if (act.do === 'terminal') return into({ kind: 'terminal', ref: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, botId: bot, title: t('Terminal') }) // a ref per tab: each is its own shell
    if (act.do === 'switch') {
      const it = stageGet().items.find((i) => i.id === act.id)
      if (mode === 'beside' && it) return openItem(it, side)
      if (mode === 'open') { stageDispatch({ t: 'focus', id: act.id }); close() }
      return
    }
    if (act.do === 'screen') { // the Bot's screen is a tab: the New tab becomes it
      const b = agents.find((a) => a.id === act.botId)
      return b ? into(computerItem(b)) : undefined
    }
    if (act.do === 'bot') { select(act.botId); navigate('chat'); if (mode === 'open') close(); return }
    if (act.do === 'chat') { select(act.botId); navigate('chat'); if (act.entryId) reveal(`entry-${act.entryId}`); if (mode === 'open') close(); return }
    if (act.do === 'library') { openPanel(bot, 'Library', { beside: mode === 'beside' }); if (mode === 'open') close(); return }
    if (act.do === 'compose') { requestCodeComposer(bot); if (mode === 'open') close(); return }
    if (act.do === 'prefill') { // the chat's composer gets the starter and focus; nothing is sent
      if (document.querySelector('.chat-stage')?.hasAttribute('data-narrow')) stageDispatch({ t: 'hide' })
      if (selected?.id !== bot) select(bot)
      if (view !== 'chat') navigate('chat')
      setTimeout(() => emit('prefill', act.text), view === 'chat' && selected?.id === bot ? 30 : 300)
    }
  }
  const none = () => undefined
  const hist = useStageHistory((id) => stageGet().items.some((i) => i.id === id && i.botId === tab.botId)) // no page of its own: the arrows step through the tabs you were on
  return (
    <div className="wb-item newtab-item">
      <NewTabPage botId={tab.botId} onPick={onPick} onClose={close} focusToken={token} bar={(address) => (
        <WebToolbar blank address={address} botId={tab.botId} tabId={tab.id} url="" loading={false} nav={{ back: hist.back, fwd: hist.forward }} focusToken={0} bots={agents} more={webMoreItems(null)}
          act={{ back: () => emit('stage-history', { dir: -1 }), forward: () => emit('stage-history', { dir: 1 }), reload: none, stop: none, hardReload: none, clearCache: none, home: () => setToken((n) => n + 1), go: (url) => onPick({ do: 'web', url }, 'open') }}
          onPick={none} onAsk={none} onHand={none} onTakeBack={none} />
      )} />
    </div>
  )
}
