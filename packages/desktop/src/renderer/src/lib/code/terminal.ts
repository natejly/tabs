import type { CodeEvent } from '@boathouse/protocol'

export interface TermLine { kind: 'text' | 'cmd' | 'out' | 'err' | 'note' | 'done'; text: string }

const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }
/** One-line gist of a tool input: the first string field of an object, or the string itself. */
export const inputSummary = (input: unknown): string => {
  if (typeof input === 'string') return clip(input, 100)
  if (input && typeof input === 'object') {
    const v = Object.values(input).find((x) => typeof x === 'string')
    return v ? clip(v as string, 100) : ''
  }
  return ''
}
const tail = (s: string, lines = 6) => s.replace(/\s+$/, '').split('\n').slice(-lines).join('\n')

/** Session events -> terminal lines (status events are skipped except as a note when it ends). */
export function eventsToLines(events: CodeEvent[]): TermLine[] {
  const out: TermLine[] = []
  for (const e of events) {
    switch (e.kind) {
      case 'text': out.push({ kind: 'text', text: e.text }); break
      case 'note': out.push({ kind: 'note', text: e.text }); break
      case 'tool_use': out.push({ kind: 'cmd', text: `$ ${e.name} ${inputSummary(e.input)}`.trimEnd() }); break
      case 'tool_result': if (e.tail.trim()) out.push({ kind: e.isError ? 'err' : 'out', text: tail(e.tail) }); break
      case 'result': out.push({ kind: 'done', text: `Finished · $${e.costUsd.toFixed(2)} · ${e.turns} ${e.turns === 1 ? 'turn' : 'turns'}${e.subtype && e.subtype !== 'success' ? ` · ${e.subtype}` : ''}` }); break
      case 'status': out.push({ kind: 'note', text: `[${e.state}]` }); break
    }
  }
  return out
}
