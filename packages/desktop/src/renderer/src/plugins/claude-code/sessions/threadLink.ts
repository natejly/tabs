import type { CodeSession } from '@boathouse/protocol'
import { codeApi } from '../api'

/** The link "Copy link" puts on the clipboard: chips in Markdown, opens from another app (main/links.ts), and becomes an @mention when pasted into a session. */
export const threadLink = (s: Pick<CodeSession, 'agentId' | 'id'>): string => `boathouse://thread/${encodeURIComponent(s.agentId)}/${encodeURIComponent(s.id)}`

/** A pasted link: a session of the same project is named, anything else stays as the text pasted. */
export function pasteThreadLink(s: Pick<CodeSession, 'id' | 'repoId'>, sessionId: string, text: string, mention: (id: string, title: string) => void, insert: (text: string) => void): void {
  void codeApi.session(sessionId).then((o) => { if (o.repoId === s.repoId && o.id !== s.id) mention(o.id, o.title); else insert(text) }, () => insert(text))
}
