import { useEffect } from 'react'
import { useApp } from '../../../context'
import { showToast } from '../../../lib/toast'
import { codeApi } from '../api'
import { pickAutoOpen } from './autoOpen'

/** Sessions whose tab this window already opened: a reload or replay must not pull the tab back. */
const opened = new Set<string>()

/** Headless, always mounted (shell slot): a session the Bot just started opens in its own tab in the background (never selected; see openItem in lib/stage.ts), with a "Started" toast to open it. One tab per session: a resumed one reuses it. */
export function SessionAutoOpen() {
  const { selectedId, openTab } = useApp()
  useEffect(() => {
    if (!selectedId) return
    let stop = false
    const tick = () => void codeApi.sessions().then((list) => {
      if (stop) return
      for (const s of pickAutoOpen(list, selectedId, opened, Date.now())) {
        const item = { type: 'code' as const, id: s.id, title: s.title }
        openTab(item, selectedId, { focus: false })
        showToast(`Started ${s.title}`, { id: `code-started:${s.id}`, action: { label: 'Open', run: () => openTab(item, selectedId) } })
      }
    }).catch(() => undefined)
    tick()
    const t = setInterval(tick, 2000)
    return () => { stop = true; clearInterval(t) }
  }, [selectedId, openTab])
  return null
}
