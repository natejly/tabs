import { itemOf, shownIds, type StageState } from './stage'

/** The session a `codeview` ref belongs to: `<view>:<session>`, or `file:<session>:<path>` / `sub:<session>:<toolId>` / `app:<session>:<view>` / `render:<session>:<page>` for one file's, subagent's, app view's or page's tab. */
export function codeviewSession(ref: string): string {
  const rest = ref.slice(ref.indexOf(':') + 1)
  const end = ref.startsWith('file:') || ref.startsWith('sub:') || ref.startsWith('app:') || ref.startsWith('render:') ? rest.indexOf(':') : -1
  return end < 0 ? rest : rest.slice(0, end)
}

/** Coding sessions whose tab is on screen: the session tab itself or a Diff/Terminal/Files view of it, with the chat view up. */
export function viewingCodeIds(s: StageState, view: string): string[] {
  if (view !== 'chat') return []
  const out: string[] = []
  for (const id of shownIds(s)) {
    const i = itemOf(s, id)
    if (i?.kind === 'code' && !i.ref.startsWith('term:')) out.push(i.ref)
    else if (i?.kind === 'codeview') out.push(codeviewSession(i.ref))
  }
  return out
}

/** The main process's click target: `code:<bot>/<session>`. Null for anything else. */
export function parseCodeTarget(t: string): { agentId: string; sessionId: string } | null {
  const m = /^code:([^/\s]+)\/([^/\s]+)$/.exec(t)
  return m ? { agentId: m[1]!, sessionId: m[2]! } : null
}
