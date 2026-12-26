import { useEffect, type FC } from 'react'
import type { StageOpen } from '@boathouse/protocol'
import { t } from '../../../../shared/i18n'
import { useApp } from '../../context'
import { on } from '../../lib/bus'
import { POP_APP } from '../../lib/popScope'
import { openItem, stageGet } from '../../lib/stage'
import { showToast } from '../../lib/toast'
import { inFront, itemOfOpen } from './plan'

const typingInStage = (): boolean => { const a = document.activeElement; return !!a && !a.closest('.chat') && (a.matches('input, textarea, webview, iframe, [contenteditable="true"]') || !!a.closest('.xterm')) }

function ShowTabHost() {
  const { selectedId, view, agents, select } = useApp()
  useEffect(() => on('stage:open', (d) => {
    const o = d as StageOpen, item = POP_APP ? null : itemOfOpen(o) // a pop-out shows its one thing
    if (!item) return
    // A coding session's own tab may belong to another Bot's strip than its home Bot's: open beside it.
    const sid = o.kind === 'codeview' ? o.ref.split(':')[1] : undefined
    const home = sid ? stageGet().items.find((i) => i.kind === 'code' && i.ref === sid)?.botId : undefined
    if (home) item.botId = home
    const focus = inFront({ mine: item.botId === selectedId, chatView: view === 'chat', typingInStage: typingInStage() })
    openItem(item, { focus })
    if (!focus) showToast(`${agents.find((a) => a.id === o.agentId)?.name ?? t('A Bot')} ${t('opened')} ${o.title}`, { id: `showtab:${o.kind}:${o.ref}`, action: { label: t('Show'), run: () => { select(item.botId); openItem(item) } } })
  }), [selectedId, view, agents, select])
  return null
}
export const panels: Record<string, FC> = { host: ShowTabHost }
