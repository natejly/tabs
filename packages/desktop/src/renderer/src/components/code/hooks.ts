import type { CodeConfig, CodeEvent } from '@grokbot/protocol'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { errText } from '../../api'
import { codeApi } from '../../lib/code/api'
import { codeStore, type CodeSnap } from '../../lib/code/store'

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
  useEffect(() => {
    if (ms === null) return
    const t = setInterval(() => void reload(), ms)
    return () => clearInterval(t)
  }, [ms, reload])
  return { data, err, reload }
}

export const useCodeConfig = (): { config: CodeConfig | null; reload(): Promise<void> } => {
  const { data, reload } = usePoll(codeApi.config, null)
  return { config: data, reload }
}

/** A session's events, appended by seq. Polls while `active`, and once more when it stops being active. */
export function useSessionEvents(id: string, active: boolean): CodeEvent[] {
  const [events, setEvents] = useState<CodeEvent[]>([])
  const last = useRef(0)
  const busy = useRef(false)
  const load = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      for (;;) {
        const batch = await codeApi.events(id, last.current, 1000)
        if (batch.length) { last.current = batch[batch.length - 1]!.seq; setEvents((cur) => [...cur, ...batch]) }
        if (batch.length < 1000) break
      }
    } catch { /* keep what we have; the next tick retries */ } finally { busy.current = false }
  }, [id])
  useEffect(() => { last.current = 0; setEvents([]) }, [id])
  useEffect(() => {
    void load()
    if (!active) return
    const t = setInterval(() => void load(), 1500)
    return () => clearInterval(t)
  }, [id, active, load])
  return events
}
