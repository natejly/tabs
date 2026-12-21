import { useSyncExternalStore } from 'react'

/**
 * Back and Forward through the Stage tabs the owner has had in front (T3's mod+[ / mod+]), for tabs that are not Browser tabs (a Browser tab steps its own pages).
 * One list for the window; stepping over a tab that is gone or not the current Bot's skips it. `visit` of the tab already at the pointer is a no-op, so the
 * focus a step causes does not record itself.
 */
const MAX = 50
let stack: string[] = []
let at = -1
let version = 0
const subs = new Set<() => void>()
const bump = () => { version++; subs.forEach((f) => f()) }

export function visit(id: string): void {
  if (stack[at] === id) return
  stack = stack.slice(0, at + 1)
  stack.push(id)
  if (stack.length > MAX) stack.shift()
  at = stack.length - 1
  bump()
}
/** The tab `dir` steps to (the nearest one `alive` accepts), or undefined. */
export function peek(dir: 1 | -1, alive: (id: string) => boolean): number {
  for (let i = at + dir; i >= 0 && i < stack.length; i += dir) if (alive(stack[i]!)) return i
  return -1
}
/** Move the pointer; returns the tab to focus. */
export function step(dir: 1 | -1, alive: (id: string) => boolean): string | undefined {
  const i = peek(dir, alive)
  if (i < 0) return undefined
  at = i
  bump()
  return stack[i]
}
export const resetStageHistory = (): void => { stack = []; at = -1; bump() }
/** Whether Back / Forward have somewhere to go (re-renders when the list changes). */
export function useStageHistory(alive: (id: string) => boolean): { back: boolean; forward: boolean } {
  useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => version)
  return { back: peek(-1, alive) >= 0, forward: peek(1, alive) >= 0 }
}
