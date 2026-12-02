// Pure logic behind the hand-editing view (unit-tested): debounced autosave, what to do when the Bot writes meanwhile, line diff.

export interface Timers { set(fn: () => void, ms: number): unknown; clear(h: unknown): void }
const real: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) }

/**
 * Debounced saver. Saves never overlap (each waits for the previous); `flush()` saves now and resolves when everything pending is saved.
 * `dirty` stays true while a save is in flight, and after a failed save (the text is kept, not dropped) until a later save succeeds or `cancel()`.
 */
export function autosave(save: (text: string) => Promise<void>, delay = 1500, timers: Timers = real) {
  let pending: string | null = null
  let handle: unknown
  let chain: Promise<void> = Promise.resolve()
  let inflight = 0, gen = 0
  const run = (): Promise<void> => {
    handle = undefined
    if (pending !== null) {
      const t = pending, g = gen
      pending = null
      inflight++
      chain = chain.then(() => save(t)).catch(() => { if (pending === null && g === gen) pending = t }).finally(() => { inflight-- })
    }
    return chain
  }
  return {
    change(text: string) { pending = text; if (handle !== undefined) timers.clear(handle); handle = timers.set(run, delay) },
    flush(): Promise<void> { if (handle !== undefined) timers.clear(handle); return run() },
    /** Drop unsaved text (Take theirs). */
    cancel() { if (handle !== undefined) timers.clear(handle); handle = undefined; pending = null; gen++ },
    get dirty() { return pending !== null || inflight > 0 },
  }
}

export const DRAFT_MS = 500, IDLE_MS = 120_000
/**
 * One editing session = one version. Typing is saved as drafts (debounced, no history); `end()` (blur, Esc, unmount, Cmd+S, or 2 minutes idle)
 * saves what is pending and makes ONE commit, and only if something changed. A failed draft save blocks the commit (the text is kept for a retry).
 */
export function editSession(o: { draft(text: string): Promise<void>; commit(): Promise<void> }, timers: Timers = real, draftMs = DRAFT_MS, idleMs = IDLE_MS) {
  const saver = autosave(o.draft, draftMs, timers)
  let changed = false
  let idle: unknown
  const stop = () => { if (idle !== undefined) timers.clear(idle); idle = undefined }
  const end = async (): Promise<void> => {
    stop()
    await saver.flush()
    if (!changed || saver.dirty) return
    changed = false
    try { await o.commit() } catch { changed = true }
  }
  return {
    change(text: string) { changed = true; saver.change(text); stop(); idle = timers.set(() => { idle = undefined; void end() }, idleMs) },
    /** Save pending drafts now, without ending the session. */
    flush: () => saver.flush(),
    end,
    /** Drop unsaved text and the session (Take theirs). */
    cancel() { saver.cancel(); changed = false; stop() },
    get dirty() { return saver.dirty },
    /** Something was typed since the last commit. */
    get changed() { return changed },
  }
}

export const TYPING_WINDOW_MS = 3000
/**
 * The server's version moved while the owner has the file open.
 * ignore: not newer. reload: nothing of the owner's is at risk. banner: they typed (or have unsaved text) within the last 3 s.
 */
export function decideRemote(o: { serverVersion: number; baseVersion: number; dirty: boolean; lastTypedAt: number; now: number }): 'ignore' | 'reload' | 'banner' {
  if (o.serverVersion <= o.baseVersion) return 'ignore'
  return o.dirty || o.now - o.lastTypedAt < TYPING_WINDOW_MS ? 'banner' : 'reload'
}

/** Keep mine: our text stands, saved on top of their version. Take theirs: their text replaces ours and nothing is saved. */
export function resolveConflict(choice: 'mine' | 'theirs', mine: string, theirs: { text: string; version: number }): { text: string; base: number; save: boolean } {
  return choice === 'mine' ? { text: mine, base: theirs.version, save: mine !== theirs.text } : { text: theirs.text, base: theirs.version, save: false }
}

export interface DiffLine { op: 'same' | 'del' | 'add'; text: string }
/** Line diff from `theirs` to `mine` (LCS): del = only in theirs, add = only in mine. Inputs are capped, so big files show a plain replace. */
export function lineDiff(theirs: string, mine: string, cap = 2000): DiffLine[] {
  const a = theirs.split('\n'), b = mine.split('\n')
  if (a.length * b.length > cap * cap) return [...a.map((text) => ({ op: 'del' as const, text })), ...b.map((text) => ({ op: 'add' as const, text }))]
  const w = b.length + 1
  const L = new Uint32Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i * w + j] = a[i] === b[j] ? L[(i + 1) * w + j + 1]! + 1 : Math.max(L[(i + 1) * w + j]!, L[i * w + j + 1]!)
  const out: DiffLine[] = []
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push({ op: 'same', text: a[i]! }); i++; j++ }
    else if (i < a.length && (j === b.length || L[(i + 1) * w + j]! >= L[i * w + j + 1]!)) out.push({ op: 'del', text: a[i++]! })
    else out.push({ op: 'add', text: b[j++]! })
  }
  return out
}
