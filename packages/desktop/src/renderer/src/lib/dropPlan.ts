import type { DropZone } from './tiles'
import type { WbTab } from './workbench'

/**
 * What a tab or Bot dragged over the workbench would do (the pure rule; components/Workbench.tsx measures the pointer and draws it).
 *  attach  a Browser or Bot-browser tab onto a chat's composer, or the middle of its transcript: the page goes onto the chat as a chip
 *  open    a Bot from the rail with nothing to split (an empty workbench, or a window too narrow to tile): its Main chat opens as the one pane
 *  narrow  a tab in a window too narrow to tile: refused, and the workbench says why
 *  tile    everything else: the five-way drop (an edge splits, the middle replaces)
 */
export type DropKind = 'attach' | 'open' | 'narrow' | 'tile'
export const isPageTab = (t: Pick<WbTab, 'kind'> | undefined): boolean => t?.kind === 'web' || t?.kind === 'browser'

export function dropKind(o: { dragged?: Pick<WbTab, 'kind'>; host?: Pick<WbTab, 'kind'>; fromRail: boolean; inComposer: boolean; zone: DropZone; narrow: boolean; empty: boolean }): DropKind {
  if (o.empty) return o.fromRail ? 'open' : 'tile'
  if (isPageTab(o.dragged) && (o.host?.kind === 'thread' || o.host?.kind === 'main') && (o.inComposer || o.zone === 'center')) return 'attach'
  if (o.narrow) return o.fromRail ? 'open' : 'narrow'
  return 'tile'
}
