import { t } from '../../../shared/i18n'
import { showToast } from './toast'

/** The sidebar's undo (T3 thread.undo): each undoable action shows a 5-second Undo toast and waits here, newest last; ⌘Z runs the newest one still in its window. */
export const UNDO_MS = 5000
interface Entry { label: string; run(): void | Promise<unknown>; until: number }
let stack: Entry[] = []

/** Remember an undo for `ms`, and say so with a toast carrying the button. `kind` folds repeats of one action in a row into the newest toast. */
export function pushUndo(label: string, run: Entry['run'], opts: { ms?: number; kind?: string; now?: number } = {}): void {
  const now = opts.now ?? Date.now(), ms = opts.ms ?? UNDO_MS
  const e: Entry = { label, run, until: now + ms }
  stack = [...stack.filter((x) => x.until > now), e]
  showToast(label, { ms, ...(opts.kind ? { id: `undo:${opts.kind}` } : {}), undo: { label: t('Undo'), run: () => { stack = stack.filter((x) => x !== e); void run() } } })
}

/** ⌘Z: undo the newest action still inside its window. False when there is none (the key then does its usual thing). */
export function undoLast(now = Date.now()): boolean {
  stack = stack.filter((x) => x.until > now)
  const e = stack.pop()
  if (!e) return false
  void e.run()
  return true
}
export const resetUndo = (): void => { stack = [] }
