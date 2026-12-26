import { stageDispatch, stageGet, stageSubscribe, type StageState } from '../../../lib/stage'
import type { SplitGroup } from '../../../lib/splitGrid'

// What was beside each session, so going back to it brings it back: the Stage keeps one split, and another session's panel takes it over.
const KEY = 'boathouse.code.panels'
type Kept = Record<string, SplitGroup>
const read = (): Kept => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Kept } catch { return {} } }
const write = (k: Kept): void => { try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(k).slice(-50)))) } catch { /* private mode */ } }

/** The session a split belongs to: its first coding tab. */
const hostOf = (s: StageState, g: SplitGroup | null): string | undefined => g?.ids.find((id) => !!id && s.items.some((i) => i.id === id && i.kind === 'code' && !i.ref.startsWith('term:'))) ?? undefined

/** The next memory after a Stage change, and the group to bring back, if any. Pure. */
export function panelStep(prev: StageState, next: StageState, kept: Kept): { kept: Kept; restore?: { group: SplitGroup; focus: string } } {
  let out = kept
  const host = hostOf(next, next.split), was = hostOf(prev, prev.split)
  if (host && next.split !== prev.split && next.split!.ids.filter(Boolean).length > 1) { const { [host]: _, ...rest } = out; out = { ...rest, [host]: next.split! } }
  else if (was && !next.split && next.current && prev.split!.ids.includes(next.current)) { const { [was]: _, ...rest } = out; out = rest } // the owner left the split
  const cur = next.current
  const group = cur && next.shown && (cur !== prev.current || !prev.shown) && !next.split?.ids.includes(cur) ? out[cur] : undefined
  const there = group?.ids.filter((id) => id && next.items.some((i) => i.id === id)).length ?? 0
  return { kept: out, ...(there > 1 ? { restore: { group: group!, focus: cur! } } : {}) }
}

let on = false
export function keepPanels(): void {
  if (on) return
  on = true
  let prev: StageState | undefined
  let kept: Kept | undefined
  stageSubscribe(() => {
    const next = stageGet(), from = prev ?? next
    prev = next
    const r = panelStep(from, next, (kept ??= read()))
    if (r.kept !== kept) { kept = r.kept; write(kept) }
    if (r.restore) queueMicrotask(() => { if (stageGet().current === r.restore!.focus) stageDispatch({ t: 'group', ...r.restore! }) })
  })
  prev = typeof localStorage === 'undefined' ? undefined : stageGet()
}
