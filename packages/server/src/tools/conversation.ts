import type { Entry } from '@boathouse/protocol'
import { optNum, S, type ToolDef } from './types.js'

/** Hard caps: history must not flood the context, however much matches. */
const HITS = 20, HIT_CHARS = 300, SIDE = 4, AROUND_CHARS = 800, TOTAL = 6000

/** Whole lines up to the cap. With `keep`, the line at that index stays and its furthest neighbours go first. */
function capped(lines: string[], keep = 0): string {
  let from = 0, to = lines.length
  const size = () => lines.slice(from, to).reduce((n, l) => n + l.length + 1, 0)
  while (to - from > 1 && size() > TOTAL) if (to - 1 - keep > keep - from) to--; else from++
  return lines.slice(from, to).join('\n') + (to - from < lines.length ? '\n(more cut: narrow the query)' : '')
}

export const conversationTools: ToolDef[] = [
  {
    name: 'conversation_search',
    readOnly: true,
    description:
      'Search all your past chats with the owner (their messages and your replies, with dates). Use for "what did we do last week" or to recall earlier details. Matches any word of the query; best match first. Each hit starts with its number: pass it as `around` to read the messages around it.',
    properties: { query: S('Words to look for'), days: { type: 'number', description: 'Only look this many days back (default: all)' }, around: { type: 'number', description: 'A hit number: show the messages around it instead of searching' } },
    required: [],
    summary: (i) => (i.around ? `Read conversation around #${i.around}` : `Search conversations: ${i.query}`),
    async run(i, c) {
      const tz = c.ctx.settings.timezone()
      const when = (ms: number) => {
        try {
          return new Date(ms).toLocaleString('sv-SE', { timeZone: tz }).slice(0, 16)
        } catch {
          return new Date(ms).toISOString().slice(0, 16)
        }
      }
      const line = (e: Entry, chars: number) =>
        e.body.kind === 'user_message' || e.body.kind === 'assistant_text'
          ? `${when(e.createdAt)} #${e.seq} [${e.body.kind === 'user_message' ? 'owner' : 'you'}]: ${e.body.text.replace(/\s+/g, ' ').slice(0, chars)}`
          : ''
      const around = optNum(i.around)
      if (around !== undefined) {
        const rows = c.ctx.tx.around(c.t.tAgentId, around, SIDE)
        if (!rows.length) return 'No message with that number.'
        return capped(rows.map((e) => line(e, AROUND_CHARS)), Math.max(0, rows.findIndex((e) => e.seq === around)))
      }
      const query = typeof i.query === 'string' ? i.query.slice(0, 200) : ''
      if (!query.trim()) throw new Error('Give a query, or `around` with a hit number.')
      const days = optNum(i.days)
      const hits = c.ctx.tx.searchChats(c.t.tAgentId, query, days ? Date.now() - days * 86_400_000 : 0, HITS)
      return hits.length ? capped(hits.map((e) => line(e, HIT_CHARS))) : 'No matching conversation history.'
    },
  },
]
