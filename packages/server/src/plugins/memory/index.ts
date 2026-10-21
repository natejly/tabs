import { oneLine, parseBlock } from '../../memory.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'

const range = (i: Record<string, unknown>) => parseBlock(str(i.range, 'range'))
const RANGE = S('Block id as shown in your memory, like 16-31 (inclusive)')
const idOf = (lo: number, hi: number) => `${lo}-${hi - 1}`

// Sub-agents never get these (parentOnly): they cannot judge what is already known.
const tools: ToolDef[] = [
  {
    name: 'memory_note',
    description: 'Record one permanent memory: one line, max 280 bytes. Use whenever you learn something new or something worth keeping happens. If the result asks for a compression, do it (memory_nap) before your next action.',
    properties: { text: S('One line, max 280 bytes') },
    required: ['text'],
    parentOnly: true,
    summary: (i) => `Note: ${i.text}`,
    async run(i, c) {
      const source = [...c.turn.sources][0] // ponytail: first untrusted source of the turn; a memory shaped by several is purged with the first
      const n = c.ctx.mem.append(c.t.agent.id, str(i.text, 'text'), source)
      const nap = c.ctx.mem.nextNap(c.t.agent.id)
      return `Saved as #${n}.${nap ? `\n\n${nap}` : ''}`
    },
  },
  {
    name: 'memory_nap',
    description: 'Answer a due compression: store the one-line summary (max 280 bytes) of a block, exactly as a memory_note result or your memory asked.',
    properties: { range: RANGE, text: S('The summary, one line, max 280 bytes') },
    required: ['range', 'text'],
    parentOnly: true,
    summary: (i) => `Compress #${i.range}`,
    async run(i, c) {
      const { mem } = c.ctx, a = c.t.agent.id
      const [lo, hi] = range(i)
      const first = mem.pending(a)[0]
      if (!first) return 'Nothing left to compress.'
      if (first[0] !== lo || first[1] !== hi) {
        if (mem.node(a, lo, hi) !== undefined) return `${idOf(lo, hi)} is already settled.`
        throw new Error(`Wrong block: ${idOf(lo, hi)} is not due. Blocks are built in order; the next is ${idOf(first[0], first[1])}.`)
      }
      mem.putNode(a, lo, hi, oneLine(str(i.text, 'text')))
      const nap = mem.nextNap(a)
      return `${idOf(lo, hi)} saved.${nap ? `\n\n${nap}` : '\nNothing left to compress.'}`
    },
  },
  {
    name: 'memory_recall',
    description: 'Search every memory ever recorded, word for word, with a case-insensitive regex. Newest matches first fit; use it when your memory block does not have the detail.',
    properties: { regex: S('JavaScript regular expression') },
    required: ['regex'],
    parentOnly: true,
    summary: (i) => `Recall: ${i.regex}`,
    async run(i, c) {
      return c.ctx.mem.recall(c.t.agent.id, str(i.regex, 'regex'))
    },
  },
  {
    name: 'memory_zoom',
    description: 'Open a summary node ("#a-b" line in your memory) into its two halves, down to the raw memories.',
    properties: { range: RANGE },
    required: ['range'],
    parentOnly: true,
    summary: (i) => `Zoom #${i.range}`,
    async run(i, c) {
      return c.ctx.mem.zoom(c.t.agent.id, ...range(i))
    },
  },
  {
    name: 'memory_forget',
    description: 'Drop a bad summary node (and the nodes built on it); it is re-requested at the next compression. The raw memories are never lost.',
    properties: { range: RANGE },
    required: ['range'],
    parentOnly: true,
    summary: (i) => `Forget summary #${i.range}`,
    async run(i, c) {
      const { mem } = c.ctx, a = c.t.agent.id
      const [lo, hi] = range(i)
      if (mem.node(a, lo, hi) === undefined) throw new Error(`No summary at ${idOf(lo, hi)}.`)
      const n = mem.forget(a, lo, hi)
      const nap = mem.nextNap(a)
      return `Forgot ${n} summar${n === 1 ? 'y' : 'ies'}, from ${idOf(lo, hi)} up.${nap ? `\n\n${nap}` : ''}`
    },
  },
]

const memory: PluginManifest = {
  id: 'memory',
  name: 'Memory',
  icon: 'brain',
  version: '1.0.0',
  description: 'Permanent memory: append-only log with a summary tree (OptMem)',
  tools,
  hot: ['memory_note', 'memory_recall'],
  outbound: [],
  defaultEnabled: true,
}
export default memory
