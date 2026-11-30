import { useEffect } from 'react'
import { useApp } from '../../../context'
import { codeApi } from '../api'
import { pickAutoOpen } from './autoOpen'

/** Sessions whose tab this window already opened: a reload or replay must not pull the tab back. */
const opened = new Set<string>()

/** Headless, always mounted (shell slot): a session the Bot just started opens in its own tab, in front. One tab per session: a resumed one reuses it. */
export function SessionAutoOpen() {
  const { selectedId, openBeside } = useApp()
  useEffect(() => {
    if (!selectedId) return
    let stop = false
    const tick = () => void codeApi.sessions().then((list) => {
      if (stop) return
      for (const s of pickAutoOpen(list, selectedId, opened, Date.now())) openBeside({ type: 'code', id: s.id, title: s.title }, selectedId)
    }).catch(() => undefined)
    tick()
    const t = setInterval(tick, 2000)
    return () => { stop = true; clearInterval(t) }
  }, [selectedId, openBeside])
  return null
}
