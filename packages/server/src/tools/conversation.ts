import { optNum, S, str, type ToolDef } from './types.js'

export const conversationTools: ToolDef[] = [
  {
    name: 'conversation_search',
    readOnly: true,
    description:
      'Search your past conversations with the owner (their messages and your replies, with dates). Use for "what did we do last week" or to recall earlier details. Matches any word of the query; best match first.',
    properties: { query: S('Words to look for'), days: { type: 'number', description: 'Only look this many days back (default: all)' } },
    required: ['query'],
    summary: (i) => `Search conversations: ${i.query}`,
    async run(i, c) {
      const days = optNum(i.days)
      const hits = c.ctx.tx.search(c.t.tAgentId, str(i.query, 'query'), days ? Date.now() - days * 86_400_000 : 0, 20, true)
      if (!hits.length) return 'No matching conversation history.'
      const tz = c.ctx.settings.timezone()
      const when = (ms: number) => {
        try {
          return new Date(ms).toLocaleString('sv-SE', { timeZone: tz }).slice(0, 16)
        } catch {
          return new Date(ms).toISOString().slice(0, 16)
        }
      }
      return hits
        .flatMap((e) =>
          e.body.kind === 'user_message' || e.body.kind === 'assistant_text'
            ? [`${when(e.createdAt)} [${e.body.kind === 'user_message' ? 'owner' : 'you'}]: ${e.body.text.replace(/\s+/g, ' ').slice(0, 400)}`]
            : [],
        )
        .join('\n')
    },
  },
]
