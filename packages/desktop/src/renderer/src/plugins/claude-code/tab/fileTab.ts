import { openItem, stageGet } from '../../../lib/stage'
import type { CodeSession } from '@boathouse/protocol'

/** A file as its own Stage tab beside the session: ref `file:<session>:<path>` (a `codeview`). */
export const fileRef = (sessionId: string, path: string): string => `file:${sessionId}:${path}`
export const parseFileRef = (ref: string): { sessionId: string; path: string } | null => {
  if (!ref.startsWith('file:')) return null
  const rest = ref.slice(5), at = rest.indexOf(':')
  return at > 0 && at < rest.length - 1 ? { sessionId: rest.slice(0, at), path: rest.slice(at + 1) } : null
}
/** Open `path` as a tab. `preview`: the reusable tab the next file replaces (double-click or Keep open makes it permanent). */
export function openFileTab(s: Pick<CodeSession, 'id' | 'agentId' | 'title'>, path: string, preview: boolean): void {
  openItem({ kind: 'codeview', ref: fileRef(s.id, path), botId: stageGet().items.find((i) => i.kind === 'code' && i.ref === s.id)?.botId ?? s.agentId, title: `${path.split('/').pop() ?? path} · ${s.title}`, ...(preview ? { preview: true } : {}) }, { beside: true })
}
