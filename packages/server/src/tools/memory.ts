import type { Memory } from '@grokbot/protocol'
import { uid } from '../util.js'
import { S, str, type ToolDef } from './types.js'

export const MAX_PINNED = 20
const live = (m: Memory) => m.invalidAt === undefined

/** Current pinned ("core") memory texts, oldest first. Injected into the persona system block. */
export const coreMemories = (all: Memory[]): string[] => all.filter((m) => m.pinned && live(m)).slice(-MAX_PINNED).map((m) => m.text)

const PIN = { type: 'boolean', description: `true to pin as a core memory shown in every conversation (max ${MAX_PINNED}; use sparingly)` }

export const memoryTools: ToolDef[] = [
  {
    name: 'memory_save',
    description: 'Save a durable fact or preference to your long-term memory (e.g. "owner prefers metric units"). One fact per call, written as a self-contained sentence.',
    properties: { text: S('The fact to remember'), pinned: PIN },
    required: ['text'],
    summary: (i) => `Save memory: ${i.text}`,
    async run(i, c) {
      const source = [...c.turn.sources][0] // ponytail: first untrusted source of the turn; a memory shaped by several is purged with the first
      const m: Memory = { id: uid(), agentId: c.t.agent.id, text: str(i.text, 'text').trim(), createdAt: Date.now(), pinned: i.pinned === true, ...(source ? { source } : {}) }
      if (!m.text) throw new Error('Memory text is empty')
      if (m.pinned && c.ctx.memories.list(m.agentId).filter((x) => x.pinned && live(x)).length >= MAX_PINNED)
        throw new Error(`Already ${MAX_PINNED} pinned memories; delete one first`)
      c.ctx.memories.put(m)
      return `Saved memory ${m.id}`
    },
  },
  {
    name: 'memory_update',
    description: 'Replace a memory with a corrected version (the old one is kept as history, marked superseded). Use when a fact changed.',
    properties: { id: S('Memory id (from memory_search)'), text: S('The new text') },
    required: ['id', 'text'],
    summary: (i) => `Update memory ${i.id}: ${i.text}`,
    async run(i, c) {
      const old = c.ctx.memories.get(str(i.id, 'id'))
      if (!old || old.agentId !== c.t.agent.id || !live(old)) throw new Error('No such memory')
      const text = str(i.text, 'text').trim()
      if (!text) throw new Error('Memory text is empty')
      const next: Memory = { id: uid(), agentId: old.agentId, text, createdAt: Date.now(), pinned: !!old.pinned }
      c.ctx.memories.put(next)
      c.ctx.memories.put({ ...old, invalidAt: next.createdAt, supersededBy: next.id })
      return `Updated: new memory ${next.id} supersedes ${old.id}`
    },
  },
  {
    name: 'memory_search',
    description:
      'Search your long-term memory. Call this when earlier context about the owner or past work may matter. Matches any word of the query; newest first. Outdated memories are hidden unless includeHistory is true.',
    properties: { query: S('Words to look for'), includeHistory: { type: 'boolean', description: 'Also show superseded/deleted memories' } },
    required: ['query'],
    summary: (i) => `Search memory: ${i.query}`,
    async run(i, c) {
      const words = str(i.query, 'query').toLowerCase().split(/\s+/).filter(Boolean)
      const hits = c.ctx.memories
        .list(c.t.agent.id)
        .filter((m) => (i.includeHistory === true || live(m)) && (!words.length || words.some((w) => m.text.toLowerCase().includes(w))))
        .reverse()
        .slice(0, 20)
      const tag = (m: Memory) => `${m.pinned ? ' [pinned]' : ''}${live(m) ? '' : m.supersededBy ? ' [superseded]' : ' [deleted]'}`
      return hits.length ? hits.map((m) => `${m.id}: ${m.text}${tag(m)}`).join('\n') : 'No matching memories.'
    },
  },
  {
    name: 'memory_delete',
    description: 'Forget a memory by id (ids come from memory_search). It is hidden from search but kept as history.',
    properties: { id: S('Memory id') },
    required: ['id'],
    summary: (i) => `Delete memory ${i.id}`,
    async run(i, c) {
      const m = c.ctx.memories.get(str(i.id, 'id'))
      if (!m || m.agentId !== c.t.agent.id || !live(m)) throw new Error('No such memory')
      c.ctx.memories.put({ ...m, invalidAt: Date.now() }) // bi-temporal: never delete
      return 'Deleted'
    },
  },
]
