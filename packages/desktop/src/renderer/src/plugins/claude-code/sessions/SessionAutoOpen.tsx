import { useEffect } from 'react'
import { useApp } from '../../../context'
import { showToast } from '../../../lib/toast'
import { codeApi } from '../api'
import { currentItem, openItem, stageGet } from '../../../lib/stage'
import { codeviewSession } from '../../../lib/codeNote'
import { pollWhileShown } from '../../../lib/windowShown'
import { isFresh, pickAutoOpen, pickProactive, type Seen } from './autoOpen'
import { proactiveOn } from './proactive'
import { t } from '../../../../../shared/i18n'
import { t as tr } from '../../../../../shared/i18n'

/** Sessions whose tab this window already opened: a reload or replay must not pull the tab back. */
const opened = new Set<string>()
/** Per session, what the proactive panels last saw (forgotten when the setting is off, so turning it on starts fresh). */
const seen = new Map<string, Seen>()
const PANEL_LABEL = { diff: 'Diff', pr: 'Pull request' } as const

/** Headless, always mounted (shell slot): a session the Bot just started opens in its own tab in the background (never selected; see openItem in lib/stage.ts), with a "Started" toast to open it. One tab per session: a resumed one reuses it. */
export function SessionAutoOpen() {
  const { selectedId, openTab } = useApp()
  useEffect(() => {
    if (!selectedId) return
    let stop = false
    let looked = Date.now()
    const look = async () => {
      const now = Date.now(), list = await codeApi.sessions({ settled: false })
      if (stop) return
      if (await proactiveOn()) {
        const items = stageGet().items
        const tabOf = (id: string) => items.find((i) => i.kind === 'code' && i.ref === id)
        const owner = (id: string) => { const c = currentItem(stageGet()); return c?.kind === 'codeview' && codeviewSession(c.ref) === id }
        for (const p of pickProactive(list, seen, (id) => !!tabOf(id), owner)) {
          const s = list.find((x) => x.id === p.id)!
          openItem({ kind: 'codeview', ref: `${p.panel}:${p.id}`, botId: tabOf(p.id)!.botId ?? s.agentId, title: `${PANEL_LABEL[p.panel]} \u00b7 ${s.title}` }, { beside: true, focus: false })
        }
      } else seen.clear()
      for (const s of pickAutoOpen(list, selectedId, opened, Date.now(), looked)) {
        const item = { type: 'code' as const, id: s.id, title: s.title }
        openTab(item, selectedId, { focus: false })
        if (isFresh(s, Date.now())) showToast(`Started ${s.title}`, { id: `code-started:${s.id}`, action: { label: tr('Open'), run: () => openTab(item, selectedId) } })
      }
      looked = now
    }
    const off = pollWhileShown(() => void look().catch(() => undefined), 2000)
    return () => { stop = true; off() }
  }, [selectedId, openTab])
  return null
}
