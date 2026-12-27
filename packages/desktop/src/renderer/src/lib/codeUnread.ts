import type { CodeSession } from '@boathouse/protocol'
import { useEffect } from 'react'
import { codeApi } from '../plugins/claude-code/api'
import { isUnread } from '../plugins/claude-code/sessions/pills'
import { on } from './bus'
import { stageGet, stageSubscribe } from './stage'
import { viewingCodeIds } from './codeNote'

/** Window title prefix "(3) " for `n` unread coding sessions. */
export const unreadTitle = (title: string, n: number): string => (n > 0 ? `(${n > 99 ? '99+' : n}) ${title}` : title)

/**
 * App-wide: counts unread coding sessions, marks the ones whose tab is on screen read, and tells the main process (dock badge). Reads the list (a settled session is never unread) on `code:update` and every 20 s, also while the window is hidden: the badge is for then.
 * `view` is the app's current view; a session tab only counts as viewed in the chat view.
 */
export function useCodeUnread(view: string | null, setCount: (n: number) => void): void {
  useEffect(() => {
    if (view === null) return
    let live = true
    let last = -1
    const run = async (): Promise<void> => {
      let list: CodeSession[]
      try { list = await codeApi.sessions({ settled: false }) } catch { return }
      if (!live) return
      const viewing = new Set(viewingCodeIds(stageGet(), view))
      const seen = list.filter((s) => isUnread(s) && viewing.has(s.id))
      for (const s of seen) void codeApi.unread(s.id, false).catch(() => undefined) // looking at it is reading it
      const n = list.filter((s) => isUnread(s) && !viewing.has(s.id)).length
      setCount(n)
      if (n !== last) { last = n; void window.desktop.setCodeUnread?.(n)?.catch(() => undefined) }
    }
    void run()
    const t = setInterval(() => void run(), 20_000)
    const off = on('code:update', () => void run())
    const unsub = stageSubscribe(() => void run())
    return () => { live = false; clearInterval(t); off(); unsub() }
  }, [view, setCount])
}
