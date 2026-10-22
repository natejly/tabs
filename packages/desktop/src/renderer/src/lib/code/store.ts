import type { CodeSummary } from '@grokbot/protocol'
import { codeApi } from './api'

/** Poll period for /summary: none while the window is hidden, fast while a code panel is open. */
export const pollMs = (visible: boolean, panelOpen: boolean): number | null => (!visible ? null : panelOpen ? 1500 : 5000)

/** `newRequest`: `/code <text>` asks the panel to open its New session dialog (`n` makes repeats distinct). */
export interface CodeSnap { summary: CodeSummary | null; newRequest: { prompt: string; agentId?: string; n: number } | null }

export interface StoreDeps {
  fetchSummary(): Promise<CodeSummary>
  visible(): boolean
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(t: unknown): void
}

export function createCodeStore(d: StoreDeps) {
  let snap: CodeSnap = { summary: null, newRequest: null }
  let panelOpen = false
  let timer: unknown
  let subs = 0
  let n = 0
  const listeners = new Set<() => void>()
  const set = (p: Partial<CodeSnap>) => { snap = { ...snap, ...p }; listeners.forEach((l) => l()) }
  const schedule = () => {
    d.clearTimer(timer)
    timer = undefined
    const ms = pollMs(d.visible(), panelOpen)
    if (subs > 0 && ms !== null) timer = d.setTimer(() => void tick(), ms)
  }
  const tick = async () => {
    d.clearTimer(timer)
    try { set({ summary: await d.fetchSummary() }) } catch (e) {
      // plugin off (404/409): hide the pill; network errors keep the last numbers
      const st = (e as { status?: number } | null)?.status
      if (st === 404 || st === 409) set({ summary: null })
    }
    schedule()
  }
  return {
    subscribe(l: () => void) {
      listeners.add(l)
      if (++subs === 1) void tick()
      return () => { listeners.delete(l); if (--subs === 0) { d.clearTimer(timer); timer = undefined } }
    },
    getSnapshot: () => snap,
    /** A code panel mounted or unmounted: switches between the 1.5 s and 5 s periods. */
    setPanelOpen(open: boolean) {
      if (open === panelOpen) return
      panelOpen = open
      if (subs > 0) { if (open) void tick(); else schedule() }
    },
    /** The window was shown or hidden. */
    visibilityChanged() { if (subs > 0) { if (d.visible()) void tick(); else schedule() } },
    refresh: () => (subs > 0 ? tick() : Promise.resolve()),
    requestNew(r: { prompt: string; agentId?: string }) { set({ newRequest: { ...r, n: ++n } }) },
    clearNew() { if (snap.newRequest) set({ newRequest: null }) },
  }
}

export const codeStore = createCodeStore({
  fetchSummary: codeApi.summary,
  visible: () => typeof document === 'undefined' || document.visibilityState === 'visible',
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
})
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => codeStore.visibilityChanged())
