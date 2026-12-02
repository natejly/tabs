import type { CodeConfig, CodeEvent } from '@boathouse/protocol'
import { useViewActive } from '../../components/KeepAlive'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { errText } from '../../api'
import { codeApi } from '../claude-code/api'
import { codeStore, type CodeSnap } from '../claude-code/store'

export const useCode = (): CodeSnap => useSyncExternalStore(codeStore.subscribe, codeStore.getSnapshot)

/** The store polls faster while a code panel is mounted. */
export function usePanelOpen(): void {
  useEffect(() => { codeStore.setPanelOpen(true); return () => codeStore.setPanelOpen(false) }, [])
}

/** Load `fn` now and again every `ms` (null = once). `key` changes reset the data. */
export function usePoll<T>(fn: () => Promise<T>, ms: number | null, key: unknown = '') {
  const [data, setData] = useState<T | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const ref = useRef(fn)
  ref.current = fn
  const reload = useCallback(async () => {
    try { setData(await ref.current()); setErr(null) } catch (e) { setErr(errText(e)) }
  }, [])
  useEffect(() => { setData(null); void reload() }, [key, reload])
  const viewActive = useViewActive()
  useEffect(() => {
    if (ms === null || !viewActive) return
    void reload() // catch up after being hidden
    const t = setInterval(() => void reload(), ms)
    return () => clearInterval(t)
  }, [ms, reload, viewActive])
  return { data, err, reload }
}

/** True while the window is shown. */
export function useVisible(): boolean {
  const sub = (cb: () => void) => { document.addEventListener('visibilitychange', cb); return () => document.removeEventListener('visibilitychange', cb) }
  return useSyncExternalStore(sub, () => document.visibilityState === 'visible')
}

export const useCodeConfig = (): { config: CodeConfig | null; reload(): Promise<void> } => {
  const { data, reload } = usePoll(codeApi.config, null)
  return { config: data, reload }
}

/** A session's events, appended by seq. Polls while `active`, and once more when it stops being active. */
export function useSessionEvents(id: string, active: boolean): CodeEvent[] {
  const [events, setEvents] = useState<CodeEvent[]>([])
  const last = useRef(0)
  const busy = useRef<string | null>(null) // the id a load is in flight for
  const cur = useRef(id)
  cur.current = id
  const load = useCallback(async () => {
    if (busy.current === id) return
    busy.current = id
    try {
      for (;;) {
        const batch = await codeApi.events(id, last.current, 1000)
        if (cur.current !== id) return // switched sessions mid-load: drop this batch
        if (batch.length) { last.current = batch[batch.length - 1]!.seq; setEvents((cur) => [...cur, ...batch]) }
        if (batch.length < 1000) break
      }
    } catch { /* keep what we have; the next tick retries */ } finally { if (busy.current === id) busy.current = null }
  }, [id])
  const viewActive = useViewActive()
  useEffect(() => { last.current = 0; busy.current = null; setEvents([]) }, [id])
  useEffect(() => {
    void load()
    if (!active || !viewActive) return
    const t = setInterval(() => void load(), 1500)
    return () => clearInterval(t)
  }, [id, active, viewActive, load])
  return events
}
