import { useEffect } from 'react'
import { useApp } from '../../../context'
import { showToast } from '../../../lib/toast'
import { codeApi } from '../api'
import { currentItem, openItem, stageGet } from '../../../lib/stage'
import { codeviewSession } from '../../../lib/codeNote'
import { pollWhileShown } from '../../../lib/windowShown'
import { isFresh, pickDue, pickProactive, type Seen } from './autoOpen'
import { proactiveOn } from './proactive'
import { t } from '../../../../../shared/i18n'
import { t as tr } from '../../../../../shared/i18n'

/** Sessions whose tab this window already opened: a reload or replay must not pull the tab back. */
const opened = new Set<string>()
/** The Bots open since the last answered look, and when each was last looked at. Not in the effect: it must outlive a change of Bot. */
const due = new Map<string, number>()
/** Per session, what the proactive panels last saw (forgotten when the setting is off, so turning it on starts fresh). */
const seen = new Map<string, Seen>()
const PANEL_LABEL = { diff: 'Diff', pr: 'Pull request' } as const

/** Headless, always mounted (shell slot): a session the Bot just started opens in its own tab in the background (never selected; see openItem in lib/stage.ts), with a "Started" toast to open it. One tab per session: a resumed one reuses it. */
export function SessionAutoOpen() {
  const { selectedId, openTab } = useApp()
  useEffect(() => {
    if (!selectedId) return
    let stop = false
    if (!due.has(selectedId)) due.set(selectedId, Date.now())
    const look = async () => {
      const at = Date.now(), [list, proactive] = await Promise.all([codeApi.sessions({ settled: false }), proactiveOn()])
      if (stop) return // `due` is kept: the next Bot's first look opens what this one would have
      const picked = pickDue(list, due, selectedId, opened, Date.now(), at)
      for (const { s } of picked) {
        const item = { type: 'code' as const, id: s.id, title: s.title }
        openTab(item, s.agentId, { focus: false })
        if (isFresh(s, Date.now())) showToast(`Started ${s.title}`, { id: `code-started:${s.id}`, action: { label: tr('Open'), run: () => openTab(item, s.agentId) } })
      }
      if (!proactive) return seen.clear()
      const items = stageGet().items // after the tabs above: a panel goes beside one
      const tabOf = (id: string) => items.find((i) => i.kind === 'code' && i.ref === id)
      const owner = (id: string) => { const c = currentItem(stageGet()); return c?.kind === 'codeview' && codeviewSession(c.ref) === id }
      for (const p of pickProactive(list, seen, (id) => !!tabOf(id), owner, new Set(picked.filter((x) => x.isNew).map((x) => x.s.id)))) {
        const s = list.find((x) => x.id === p.id)!
        openItem({ kind: 'codeview', ref: `${p.panel}:${p.id}`, botId: tabOf(p.id)!.botId ?? s.agentId, title: `${PANEL_LABEL[p.panel]} \u00b7 ${s.title}` }, { beside: true, focus: false })
      }
    }
    const off = pollWhileShown(() => void look().catch(() => undefined), 2000)
    return () => { stop = true; off() }
  }, [selectedId, openTab])
  return null
}
