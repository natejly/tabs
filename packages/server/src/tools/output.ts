import { optNum, S, str, type ToolDef } from './types.js'

export const outputTools: ToolDef[] = [
  {
    name: 'output_read',
    readOnly: true,
    description: 'Read more of a long tool result that was cut short (the cut-off message gives the id). Pass offset and limit in characters.',
    properties: { id: S('The output id from the cut-off message'), offset: { type: 'number', description: 'Start position in characters (default 0)' }, limit: { type: 'number', description: 'How many characters (default 8000)' } },
    required: ['id'],
    summary: (i) => `Read output ${i.id}`,
    async run(i, c) {
      const max = c.ctx.settings.contextFor(c.t.agent).spillChars
      const offset = Math.max(0, Math.floor(optNum(i.offset) ?? 0))
      const limit = Math.min(Math.max(1, Math.floor(optNum(i.limit) ?? 8000)), max)
      const r = c.ctx.outputs.read(c.t.agent.id, str(i.id, 'id'), offset, limit)
      if (!r) throw new Error('output_read failed because that output id is unknown or has expired (outputs are kept 7 days). Run the original tool again.')
      if (offset >= r.total) return `(offset ${offset} is past the end; the output has ${r.total} chars)`
      return `${r.text}\n[chars ${offset}-${offset + r.text.length} of ${r.total}]`
    },
  },
]
