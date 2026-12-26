import { useEffect, type FC } from 'react'
import { STAGE_LAYOUTS, type StageOpen } from '@boathouse/protocol'
import { t } from '../../../../shared/i18n'
import { useApp } from '../../context'
import { on } from '../../lib/bus'
import { POP_APP } from '../../lib/popScope'
import { openItem, setLayout, stageGet } from '../../lib/stage'
import { showToast } from '../../lib/toast'
import { webUrlOf } from '../../lib/webTab'
import { findOpen, inFront, itemOfOpen } from './plan'

const typingInStage = (): boolean => { const a = document.activeElement; return !!a && !a.closest('.chat') && (a.matches('input, textarea, webview, iframe, [contenteditable="true"]') || !!a.closest('.xterm')) }

function ShowTabHost() {
  const { selectedId, view, agents, select } = useApp()
  useEffect(() => on('stage:open', (d) => {
    const o = d as StageOpen
    if (POP_APP || !o) return // a pop-out shows its one thing
    const front = inFront({ mine: o.agentId === selectedId, chatView: view === 'chat', typingInStage: typingInStage() })
    if (o.kind === 'layout') { const l = STAGE_LAYOUTS[o.ref as keyof typeof STAGE_LAYOUTS]; if (l && front) setLayout(l); return }
    const open = o.kind === 'find' && typeof o.ref === 'string' ? findOpen(stageGet().items, o.agentId, o.ref, stageGet().mru, (i) => (i.kind === 'web' ? webUrlOf(i.ref) : i.kind === 'browser' ? i.ref : '')) : undefined
    if (o.kind === 'find' && !open) { showToast(t('No open tab matches {words}.', { words: o.title }), { id: 'showtab:find' }); return }
    const item = open ? { ...open } : itemOfOpen(o)
    if (!item) return
    // A coding session's own tab may belong to another Bot's strip than its home Bot's: open beside it.
    const sid = o.kind === 'codeview' ? o.ref.split(':')[1] : undefined
    const home = sid ? stageGet().items.find((i) => i.kind === 'code' && i.ref === sid)?.botId : undefined
    if (home) item.botId = home
    const focus = inFront({ mine: item.botId === selectedId, chatView: view === 'chat', typingInStage: typingInStage() })
    openItem(item, { focus, ...(o.split && focus ? { beside: true } : {}) })
    if (!focus) showToast(`${agents.find((a) => a.id === o.agentId)?.name ?? t('A Bot')} ${t('opened')} ${item.title}`, { id: `showtab:${o.kind}:${o.ref}`, action: { label: t('Show'), run: () => { select(item.botId); openItem(item) } } })
  }), [selectedId, view, agents, select])
  return null
}
export const panels: Record<string, FC> = { host: ShowTabHost }
