import type { CodeMediaRef, CodeSession } from '@boathouse/protocol'
import { openItem, stageGet } from '../../../lib/stage'

/** One html_render page as its own Stage tab beside the session: ref `render:<session>:<media id>`, a `codeview`. */
export const parsePageRef = (ref: string): { sessionId: string; id: string } | null => {
  const m = /^render:([^:]+):([^:]+)$/.exec(ref)
  return m ? { sessionId: m[1]!, id: m[2]! } : null
}
export const pageTitle = (m: Pick<CodeMediaRef, 'name'>): string => m.name.replace(/\.html$/, '')
export function openPageTab(s: Pick<CodeSession, 'id' | 'agentId' | 'title'>, m: Pick<CodeMediaRef, 'id' | 'name'>): void {
  openItem({ kind: 'codeview', ref: `render:${s.id}:${m.id}`, botId: stageGet().items.find((i) => i.kind === 'code' && i.ref === s.id)?.botId ?? s.agentId, title: `${pageTitle(m)} · ${s.title}` }, { beside: true })
}
