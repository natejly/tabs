/** Is this the same toast again? The one gate every toast passes (lib/toast.tsx), so a source that fires twice (a replayed event, two listeners, a retry racing its first call) shows one.
 *  - a stable event id (the id or key a source gives): the same id with the same words inside STABLE_TTL_MS is the same event;
 *  - no id (a one-off message): the same words inside WORDS_TTL_MS, for plain toasts only (an Undo or action toast carries a closure, so it is never merged).
 *  A different wording under the same id is an update and passes. `forget` when a toast is taken down: showing it again after that is a new event. */
export const STABLE_TTL_MS = 10_000
export const WORDS_TTL_MS = 1_500

export interface ToastDedupe {
  /** True when the toast should be shown (and it is recorded); false for a repeat. */
  admit(o: { id?: string; words: string; plain: boolean }): boolean
  forget(id: string): void
}

export function createToastDedupe(now: () => number = Date.now): ToastDedupe {
  const seen = new Map<string, { words: string; at: number; id?: string }>()
  const prune = (t: number) => { for (const [k, v] of seen) if (t - v.at > STABLE_TTL_MS) seen.delete(k) }
  return {
    admit({ id, words, plain }) {
      const t = now()
      prune(t)
      if (!id && !plain) return true
      const key = id ? `id:${id}` : `words:${words}`
      const hit = seen.get(key)
      if (hit && (id ? hit.words === words && t - hit.at <= STABLE_TTL_MS : t - hit.at <= WORDS_TTL_MS)) return false
      seen.set(key, { words, at: t, ...(id ? { id } : {}) })
      return true
    },
    forget(id) { seen.delete(`id:${id}`) },
  }
}
