import { ApiError } from '../../../lib/net'

/** Settle, un-settle and snooze taps made while the server could not be reached wait here and are sent when it is back (T3 queues them offline). One entry per session and op: the last tap wins. */
export interface QueuedFlag { id: string; op: 'settle' | 'snooze'; /** settle: true settles, false brings back. */ on?: boolean; /** snooze: a time in ms, or null to wake. */ until?: number | null }
const KEY = 'tabs.code.offlineFlags'
type Store = Pick<Storage, 'getItem' | 'setItem'>

/** No answer at all, as opposed to the server saying no: only these are worth queuing. */
export const isOffline = (e: unknown): boolean => !(e instanceof ApiError && e.status > 0)

export function readQueue(st: Store = localStorage): QueuedFlag[] {
  try { const v = JSON.parse(st.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string' && (x.op === 'settle' || x.op === 'snooze')) : [] } catch { return [] }
}
export function enqueue(q: QueuedFlag, st: Store = localStorage): void {
  st.setItem(KEY, JSON.stringify([...readQueue(st).filter((x) => !(x.id === q.id && x.op === q.op)), q]))
}
/** Send each queued flag; one the server refuses is dropped, one that still cannot be reached stays. Returns how many were sent. */
export async function flushQueue(send: (q: QueuedFlag) => Promise<unknown>, st: Store = localStorage): Promise<number> {
  const keep: QueuedFlag[] = []
  let sent = 0
  for (const q of readQueue(st)) {
    try { await send(q); sent++ } catch (e) { if (isOffline(e)) keep.push(q) }
  }
  st.setItem(KEY, JSON.stringify(keep))
  return sent
}
