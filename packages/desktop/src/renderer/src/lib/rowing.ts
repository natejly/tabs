const KEY = 'boathouse.rowing'
const subs = new Set<() => void>()

export function rowingOn(): boolean {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}

export function setRowing(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* private mode */ }
  for (const f of subs) f()
}

export function subscribeRowing(f: () => void): () => void {
  subs.add(f)
  return () => { subs.delete(f) }
}
