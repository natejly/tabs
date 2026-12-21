import { openItem, stageGet } from '../../../lib/stage'
import type { CodeSession } from '@boathouse/protocol'
import type { Item, Work } from './timeline'

/** A subagent as its own Stage tab beside the session (T3's child thread): ref `sub:<session>:<Agent call id>`, a `codeview`. */
export const subRef = (sessionId: string, toolId: string): string => `sub:${sessionId}:${toolId}`
export const parseSubRef = (ref: string): { sessionId: string; toolId: string } | null => {
  if (!ref.startsWith('sub:')) return null
  const rest = ref.slice(4), at = rest.indexOf(':')
  return at > 0 && at < rest.length - 1 ? { sessionId: rest.slice(0, at), toolId: rest.slice(at + 1) } : null
}
/** Open a subagent's timeline as a read-only tab. One tab per subagent: opening it again focuses it. */
export function openSubagentTab(s: Pick<CodeSession, 'id' | 'agentId' | 'title'>, w: Pick<Work, 'id' | 'label'>, focus = true): void {
  openItem({ kind: 'codeview', ref: subRef(s.id, w.id), botId: stageGet().items.find((i) => i.kind === 'code' && i.ref === s.id)?.botId ?? s.agentId, title: `${w.label} · ${s.title}` }, { beside: true, focus })
}

/** The subagent card with this Agent call id, anywhere in a built timeline (folds, groups and other subagents' children included). */
export function findAgent(items: readonly Item[], id: string): Work | undefined {
  const inWorks = (ws: readonly Work[]): Work | undefined => { for (const w of ws) { if (w.tone === 'agent') { if (w.id === id) return w; const k = inWorks(w.children ?? []); if (k) return k } } return undefined }
  for (const it of items) {
    const f = it.kind === 'work' ? inWorks([it.w]) : it.kind === 'agents' ? inWorks(it.agents) : it.kind === 'fold' ? findAgent(it.items, id) : it.kind === 'group' ? inWorks(it.works) : undefined
    if (f) return f
  }
  return undefined
}
