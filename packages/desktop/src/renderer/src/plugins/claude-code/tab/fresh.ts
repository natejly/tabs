/** Which transcript items arrived live (they rise in) rather than being there when the tab opened or paged in from "Show earlier" (they just appear). */

/** Item kinds that never rise in: assistant text replaces its streamed partial in place, an owner bubble replaces its outbox copy, a fold re-wraps rows already shown, the approval row has its own card. */
const STILL = new Set(['fold', 'approval'])
const STILL_ROWS = new Set(['text', 'owner', 'imported'])

type Seq = { seq: number; kind: string; row?: { kind: string } }

/**
 * `top` is the highest seq drawn so far (null before the first draw). Items above it are new; the first draw marks nothing.
 * Returns the new top and the seqs that should rise in. Only seqs above the old top count, so paging older rows in never animates.
 */
export function freshSeqs(top: number | null, items: readonly Seq[]): { top: number | null; fresh: number[] } {
  const real = items.filter((it) => Number.isSafeInteger(it.seq) && it.seq < Number.MAX_SAFE_INTEGER)
  const max = real.reduce<number | null>((m, it) => (m === null || it.seq > m ? it.seq : m), null)
  if (top === null) return { top: max, fresh: [] }
  const fresh = real.filter((it) => it.seq > top && !STILL.has(it.kind) && !(it.kind === 'row' && it.row && STILL_ROWS.has(it.row.kind))).map((it) => it.seq)
  return { top: max === null ? top : Math.max(top, max), fresh }
}
