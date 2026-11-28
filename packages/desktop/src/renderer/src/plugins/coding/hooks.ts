import type { CodeConfig } from '@boathouse/protocol'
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
  const seq = useRef(0)
  const reload = useCallback(async () => {
    const mine = ++seq.current // a slower, older response never overwrites a newer one
    try { const d = await ref.current(); if (mine === seq.current) { setData(d); setErr(null) } } catch (e) { if (mine === seq.current) setErr(errText(e)) }
  }, [])
  useEffect(() => { seq.current++; setData(null); setErr(null); void reload() }, [key, reload])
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
