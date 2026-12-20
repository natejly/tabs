import { openItem, stageGet } from '../../../lib/stage'
import type { CodeSession } from '@boathouse/protocol'

/** An MCP App view from a session's own MCP server as its own Stage tab beside the session: ref `app:<session>:<view ref>`, a `codeview`. */
export const appRef = (sessionId: string, ref: string): string => `app:${sessionId}:${ref}`
export const parseAppRef = (ref: string): { sessionId: string; ref: string } | null => {
  if (!ref.startsWith('app:')) return null
  const rest = ref.slice(4), at = rest.indexOf(':')
  return at > 0 && at < rest.length - 1 ? { sessionId: rest.slice(0, at), ref: rest.slice(at + 1) } : null
}
/** The route the view's frame talks to (the same one the transcript card uses). */
export const appBase = (sessionId: string): string => `/api/claude-code/sessions/${encodeURIComponent(sessionId)}/mcp-app`
/** Open the view as a tab. One tab per view: opening it again focuses it. */
export function openAppTab(s: Pick<CodeSession, 'id' | 'agentId' | 'title'>, ref: string, title: string): void {
  openItem({ kind: 'codeview', ref: appRef(s.id, ref), botId: stageGet().items.find((i) => i.kind === 'code' && i.ref === s.id)?.botId ?? s.agentId, title: `${title} · ${s.title}` }, { beside: true })
}
