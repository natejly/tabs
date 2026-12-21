import { useSyncExternalStore } from 'react'
import { onWorkspaceChange, scoped } from './workspace'

/**
 * One cached value fetched from the server: stale-while-revalidate for the renderer.
 * `get()` is always instant (memory, else the last good value from localStorage); `revalidate()` fetches quietly, single-flight, and replaces the value only when it changed,
 * so a component reading it re-renders in place. A failed fetch keeps the old value. The saved value is only ever a first paint: it is revalidated straight away.
 */
export interface Cell<T> {
  /** The value now, or undefined before anything was ever fetched or saved. */
  get(): T | undefined
  /** Set by the caller after it wrote the value itself (an edit's response). */
  set(v: T): void
  /** Fetch; ignored when a fetch is running or the value is younger than `minAgeMs` (default 0 = always fetch). Never rejects. */
  revalidate(minAgeMs?: number): Promise<void>
  /** The last failure's text, cleared by the next success. */
  error(): string | null
  subscribe(f: () => void): () => void
  /** Forget the memory copy (tests, workspace switch); the saved copy stays. */
  reset(): void
}

export function swrCell<T>(name: string, fetcher: () => Promise<T>, o: { persist?: boolean; now?: () => number } = {}): Cell<T> {
  const now = o.now ?? Date.now
  const key = `boathouse.swr.${name}`
  let value: T | undefined
  let json: string | undefined
  let at = -Infinity
  let err: string | null = null
  let loaded = false // read the saved copy once per workspace
  let flight: Promise<void> | undefined
  const subs = new Set<() => void>()
  const emit = (): void => subs.forEach((f) => f())
  const load = (): void => {
    if (loaded) return
    loaded = true
    if (!o.persist) return
    try { const raw = localStorage.getItem(scoped(key)); if (raw && value === undefined) { value = JSON.parse(raw) as T; json = raw } } catch { /* no storage or bad JSON */ }
  }
  const put = (v: T): void => {
    const j = JSON.stringify(v)
    if (j === json) return
    value = v; json = j
    if (o.persist) try { localStorage.setItem(scoped(key), j) } catch { /* private window: just not saved */ }
    emit()
  }
  const reset = (): void => { value = undefined; json = undefined; at = -Infinity; err = null; loaded = false; flight = undefined; emit() }
  onWorkspaceChange(reset) // another server has its own engines and folders
  return {
    get: () => (load(), value),
    set: (v) => { load(); at = now(); put(v) },
    revalidate(minAgeMs = 0) {
      load()
      if (flight) return flight
      if (now() - at < minAgeMs) return Promise.resolve()
      flight = fetcher().then((v) => { at = now(); const was = err; err = null; put(v); if (was) emit() }, (e: unknown) => { const m = e instanceof Error ? e.message : String(e); if (m !== err) { err = m; emit() } }).finally(() => { flight = undefined })
      return flight
    },
    error: () => err,
    subscribe: (f) => (subs.add(f), () => void subs.delete(f)),
    reset,
  }
}

/** React: the cell's value (instant from the cache), re-rendering when a revalidation changes it. */
export function useCell<T>(c: Cell<T>): { value: T | undefined; error: string | null } {
  const value = useSyncExternalStore(c.subscribe, c.get, c.get)
  const error = useSyncExternalStore(c.subscribe, c.error, c.error)
  return { value, error }
}
