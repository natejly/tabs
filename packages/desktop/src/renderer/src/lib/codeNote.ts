import { codeDelivery, type CodeNote, type CodeDelivery } from '@boathouse/protocol'
import { itemOf, shownIds, type StageState } from './stage'

/** Coding sessions whose tab is on screen: the session tab itself or a Diff/Terminal/Files view of it, with the chat view up. */
export function viewingCodeIds(s: StageState, view: string): string[] {
  if (view !== 'chat') return []
  const out: string[] = []
  for (const id of shownIds(s)) {
    const i = itemOf(s, id)
    if (i?.kind === 'code' && !i.ref.startsWith('term:')) out.push(i.ref)
    else if (i?.kind === 'codeview') out.push(i.ref.slice(i.ref.indexOf(':') + 1))
  }
  return out
}

/** What the renderer does with a note: only the in-app toast is its job (a banner is the main process's, for when the window is away). */
export const deliveryHere = (n: Pick<CodeNote, 'sessionId'>, o: { focused: boolean; visible: boolean; stage: StageState; view: string }): CodeDelivery =>
  codeDelivery({ focused: o.focused, visible: o.visible, viewing: viewingCodeIds(o.stage, o.view).includes(n.sessionId) })

/** The main process's click target: `code:<bot>/<session>`. Null for anything else. */
export function parseCodeTarget(t: string): { agentId: string; sessionId: string } | null {
  const m = /^code:([^/\s]+)\/([^/\s]+)$/.exec(t)
  return m ? { agentId: m[1]!, sessionId: m[2]! } : null
}
