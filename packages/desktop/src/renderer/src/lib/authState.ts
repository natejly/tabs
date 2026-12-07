// Whether the server has definitively rejected this computer's token (401 that a refresh could not fix). A tiny store so api.ts, useEvents and the banner agree.
let expired = false
const subs = new Set<() => void>()

export const isAuthExpired = (): boolean => expired
export function setAuthExpired(v: boolean): void {
  if (expired === v) return
  expired = v
  subs.forEach((f) => f())
}
export function subscribeAuth(fn: () => void): () => void {
  subs.add(fn)
  return () => { subs.delete(fn) }
}
