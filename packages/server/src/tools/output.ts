import { optNum, S, str, type ToolDef } from './types.js'

const HITS = 20, AROUND = 2, LINE = 300, REPLY = 8000

/** Literal, case-insensitive search (never a regex: the pattern comes from the model). Matches with `AROUND` lines each side, 1-based line numbers (`:` match, `-` context), at most HITS matches and REPLY chars. */
function find(all: string, q: string): string {
  const lines = all.split('\n'), want = q.toLowerCase(), out: string[] = []
  let hits = 0, total = 0, shown = 0, next = 0, size = 0
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]!.toLowerCase().includes(want)) continue
    total++
    if (hits >= HITS || size >= REPLY) continue
    hits++
    const from = Math.max(next, i - AROUND), to = Math.min(lines.length - 1, i + AROUND)
    if (from > next && out.length) out.push('--')
    for (let j = from; j <= to; j++) { const t = `${j + 1}${j === i ? ':' : '-'} ${lines[j]!.length > LINE ? `${lines[j]!.slice(0, LINE)}...` : lines[j]}`; size += t.length; out.push(t) }
    next = to + 1
    shown = hits
  }
  if (!total) return `[no lines contain "${q}" among ${lines.length} lines]`
  return `${out.join('\n')}\n[${total} matching lines of ${lines.length}${total > shown ? `, showing the first ${shown}; narrow the query` : ''}]`
}

export const outputTools: ToolDef[] = [
  {
    name: 'output_read',
    readOnly: true,
    description: 'Read more of a long tool result that was cut short (the cut-off message gives the id). Pass offset (characters, 8000 per read) or query to find lines containing some text.',
    properties: { id: S('The output id from the cut-off message'), offset: { type: 'number', description: 'Start position in characters (default 0)' }, limit: { type: 'number', description: 'Characters to read (default 8000, at most the spill size)' }, query: S('Plain text (not a regex): return matching lines with line numbers instead') },
    required: ['id'],
    summary: (i) => `Read output ${i.id}`,
    async run(i, c) {
      const max = c.ctx.settings.contextFor(c.t.agent).spillChars
      const offset = Math.max(0, Math.floor(optNum(i.offset) ?? 0))
      const limit = Math.min(Math.max(1, Math.floor(optNum(i.limit) ?? 8000)), max)
      const q = typeof i.query === 'string' ? i.query.slice(0, 200) : ''
      const r = c.ctx.outputs.read(c.t.agent.id, str(i.id, 'id'), q ? 0 : offset, q ? Infinity : limit)
      if (!r) throw new Error('output_read failed because that output id is unknown or has expired (outputs are kept 7 days). Run the original tool again.')
      if (r.taint) (c.turn.tainted = true, r.taint.forEach((x) => (c.turn.sources.add(x), c.turn.chat?.add(x)))) // what was stored under taint is untrusted wherever it is read again
      if (q) return find(r.text, q)
      if (offset >= r.total) return `(offset ${offset} is past the end; the output has ${r.total} chars)`
      return `${r.text}\n[chars ${offset}-${offset + r.text.length} of ${r.total}]`
    },
  },
]
