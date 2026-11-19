export type CodeView = 'summary' | 'terminal'

const KEY = 'boathouse.codingView'
const subs = new Set<() => void>()

/** Summary by default; only a per-session switch picks Terminal. The old global setting is gone and ignored. */
export function pickView(_global: string | null, over: string | null): CodeView {
  return over === 'terminal' ? 'terminal' : 'summary'
}

const read = (k: string): string | null => { try { return localStorage.getItem(k) } catch { return null } }
const poke = () => { for (const f of subs) f() }

export const codingView = (): CodeView => pickView(read(KEY), null)
export const sessionView = (id: string): CodeView => pickView(read(KEY), read(`${KEY}.${id}`))

export function setCodingView(v: CodeView): void {
  try { localStorage.setItem(KEY, v) } catch { /* private mode */ }
  poke()
}

export function setSessionView(id: string, v: CodeView): void {
  try { localStorage.setItem(`${KEY}.${id}`, v) } catch { /* private mode */ }
  poke()
}

export function subscribeCodingView(f: () => void): () => void {
  subs.add(f)
  return () => { subs.delete(f) }
}
