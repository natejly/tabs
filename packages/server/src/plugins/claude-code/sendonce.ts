// A send carries the id the tab gave it (ui-coding-stage-10): when the first try was accepted but its answer never arrived (a slow wake, a dropped connection), "Retry" sends the same id and gets the first answer instead of a second message.
const KEEP_MS = 10 * 60_000, MAX_PER_SESSION = 64
type Entry<T> = { at: number; res: Promise<T> }
const seen = new Map<string, Map<string, Entry<unknown>>>()

/** Runs `go` once per (session, clientId). A repeat while it runs or after it was accepted gets the same result; a failed try is forgotten so Retry really retries. No id: always runs. */
export function sendOnce<T>(sessionId: string, clientId: string | undefined, go: () => Promise<T>, now: () => number = Date.now): Promise<T> {
  if (!clientId) return go()
  let m = seen.get(sessionId)
  if (!m) seen.set(sessionId, (m = new Map()))
  for (const [k, e] of m) if (now() - e.at > KEEP_MS) m.delete(k)
  const hit = m.get(clientId)
  if (hit) return hit.res as Promise<T>
  while (m.size >= MAX_PER_SESSION) m.delete(m.keys().next().value!) // oldest first
  const res = go()
  m.set(clientId, { at: now(), res })
  res.catch(() => { if (m!.get(clientId)?.res === res) m!.delete(clientId) })
  return res
}
/** Test seam. */
export const forgetSends = (): void => seen.clear()
