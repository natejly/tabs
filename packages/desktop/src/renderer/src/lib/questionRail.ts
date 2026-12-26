import type { Entry } from '@boathouse/protocol'
import { isQueuedEntry } from './queueOrder'
import { answerText } from './replies'

export interface RailQuestion { id: string; q: string; a: string }

/** The owner's questions among the rows on screen, each with the last reply before the next one (the answer, not the "let me check"). */
export function railQuestions(feed: Entry[]): RailQuestion[] {
  const out: RailQuestion[] = []
  for (const e of feed) {
    const b = e.body
    if (b.kind === 'user_message' && b.initiator === 'user' && !b.from && !b.withdrawn && !isQueuedEntry(e)) out.push({ id: e.entryId, q: answerText(b.text) || b.attachments?.[0]?.name || '', a: '' })
    else if (b.kind === 'assistant_text' && b.text && out.length) out[out.length - 1]!.a = b.text
  }
  return out
}

/** Markdown as one line of plain words, for a preview. */
export const plainText = (md: string): string => md.slice(0, 2000)
  .replace(/```[^\n]*\n?[\s\S]*?(```|$)/g, ' ')
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/<\/?[a-z][^>]*>/gi, ' ')
  .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '')
  .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)+/gm, '')
  // emphasis only where it opens and closes around words, so 5*12*2 keeps its signs
  .replace(/(?<![\w*])(\*{1,3}|__)(?=[^\s*_])([^\n]*?[^\s*_])\1(?![\w*])/g, '$2')
  .replace(/~~|`/g, '')
  .replace(/\|/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
