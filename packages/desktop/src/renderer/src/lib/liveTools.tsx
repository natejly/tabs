import type { ToolInputEvent } from '@boathouse/protocol'
import type { ReactNode } from 'react'

// A plugin whose tool streams its input (`streamInput`) registers how to draw it while the model writes it; the chat knows no tool names.
const renderers = new Map<string, (input: string) => ReactNode>()
export const registerLiveTool = (name: string, render: (input: string) => ReactNode): void => void renderers.set(name, render)
export const renderLiveTool = (name: string, input: string): ReactNode => renderers.get(name)?.(input) ?? null

export interface Live { toolUseId: string; name: string; input: string; done?: boolean }
export type LiveAction = { t: 'input'; ev: ToolInputEvent } | { t: 'clear' }
/**
 * In-flight streamed tool inputs, for tools with a registered renderer. A new tool use replaces an older one of the same name (a retry).
 * `done` only flags the entry: the card stays until the final entry arrives or the turn ends ('clear'), so there is no gap between the two cards.
 */
export function liveReduce(s: Live[], a: LiveAction): Live[] {
  if (a.t === 'clear') return s.length ? [] : s
  const e = a.ev
  if (!renderers.has(e.name)) return s
  const cur = s.find((x) => x.toolUseId === e.toolUseId)
  if (cur && cur.input.length > e.input.length && !e.done) return s // an out-of-order older chunk
  const next: Live = { toolUseId: e.toolUseId, name: e.name, input: e.input, ...(e.done ? { done: true } : {}) }
  return [...s.filter((x) => x.name !== e.name), next]
}
