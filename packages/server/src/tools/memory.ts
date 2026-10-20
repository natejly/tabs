import { uid } from '../util.js'
import { S, str, type ToolDef } from './types.js'

export const memoryTools: ToolDef[] = [
  {
    name: 'memory_save',
    description: 'Save a durable fact or preference to your long-term memory (e.g. "owner prefers metric units"). One fact per call, written as a self-contained sentence.',
    properties: { text: S('The fact to remember') },
    required: ['text'],
    summary: (i) => `Save memory: ${i.text}`,
    async run(i, c) {
      const m = { id: uid(), agentId: c.t.agent.id, text: str(i.text, 'text').trim(), createdAt: Date.now() }
      if (!m.text) throw new Error('Memory text is empty')
      c.ctx.memories.put(m)
      return `Saved memory ${m.id}`
    },
  },
  {
    name: 'memory_search',
    description: 'Search your long-term memory. Call this when earlier context about the owner or past work may matter. Matches any word of the query; newest first.',
    properties: { query: S('Words to look for') },
    required: ['query'],
    summary: (i) => `Search memory: ${i.query}`,
    async run(i, c) {
      const words = str(i.query, 'query').toLowerCase().split(/\s+/).filter(Boolean)
      const hits = c.ctx.memories
        .list(c.t.agent.id)
        .filter((m) => !words.length || words.some((w) => m.text.toLowerCase().includes(w)))
        .reverse()
        .slice(0, 20)
      return hits.length ? hits.map((m) => `${m.id}: ${m.text}`).join('\n') : 'No matching memories.'
    },
  },
  {
    name: 'memory_delete',
    description: 'Delete a memory by id (ids come from memory_search).',
    properties: { id: S('Memory id') },
    required: ['id'],
    summary: (i) => `Delete memory ${i.id}`,
    async run(i, c) {
      const m = c.ctx.memories.get(str(i.id, 'id'))
      if (!m || m.agentId !== c.t.agent.id) throw new Error('No such memory')
      c.ctx.memories.del(m.id)
      return 'Deleted'
    },
  },
]
