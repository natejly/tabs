import { useEffect, useSyncExternalStore } from 'react'
import { errText } from '../../../api'

/** One loaded value that a row's status and its body both read, so what the body changes shows on the closed row at once. */
export function createShared<T>(load: () => Promise<T>) {
  let state: { data?: T; error?: string } = {}
  let pending: Promise<void> | undefined
  const subs = new Set<() => void>()
  const set = (next: typeof state): void => { state = next; subs.forEach((f) => f()) }
  const refresh = (): Promise<void> => (pending ??= load()
    .then((data) => set({ data }))
    .catch((e) => set({ ...state, error: errText(e) }))
    .finally(() => { pending = undefined }))
  const subscribe = (f: () => void): (() => void) => { subs.add(f); return () => { subs.delete(f) } }
  const use = (): { data?: T; error?: string } => {
    useEffect(() => { void refresh() }, [])
    return useSyncExternalStore(subscribe, () => state)
  }
  return { use, refresh }
}
