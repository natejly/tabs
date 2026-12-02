import { useEffect, useState } from 'react'
import { api } from '../api'
import { on } from '../lib/bus'
import { useViewActive } from './KeepAlive'

/** The Bot's computer state for the Computer segment: it shows once the box exists. One fetch per Bot, then every few seconds while `watch` (the Stage is showing) and again on a handoff click. `loading` is true until the first answer. */
export function useBoxState(botId: string | null, watch: boolean): { state?: string; loading: boolean } {
  const [s, setS] = useState<{ id: string | null; state?: string }>({ id: null })
  const [again, setAgain] = useState(0)
  const viewActive = useViewActive()
  useEffect(() => on('open-pane', () => setAgain((n) => n + 1)), [])
  useEffect(() => {
    if (!botId || !watch) return
    let live = true
    const load = () => api.box(botId).then((b) => { if (live) setS({ id: botId, state: b.state }) }).catch(() => { if (live) setS({ id: botId, state: 'unavailable' }) })
    void load()
    if (!viewActive) return () => { live = false }
    const t = setInterval(load, 3000)
    return () => { live = false; clearInterval(t) }
  }, [botId, watch, again, viewActive])
  return { state: s.id === botId ? s.state : undefined, loading: s.id !== botId }
}
