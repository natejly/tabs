import type { CodeEvent, CodeSession } from '@boathouse/protocol'

/** A side chat's opening: the server logs the whole briefing it gave the agent. The tab shows the owner's question as theirs and keeps the briefing folded; nothing the agent got changes. */
export interface SideBrief { seq: number; title: string; text: string }

export function sideStart(events: CodeEvent[], s: Pick<CodeSession, 'sideOf' | 'prompt'>): { events: CodeEvent[]; brief?: SideBrief } {
  if (!s.sideOf) return { events }
  const first = events.find((e) => e.kind === 'note' && e.from === 'system' && /^Relay: Tabs side chat\./.test(e.text))
  if (!first || first.kind !== 'note') return { events }
  const out = events.flatMap((e): CodeEvent[] => {
    if (e === first) return [{ ...first, from: 'owner', text: `Owner: ${s.prompt}` }]
    return e.kind === 'note' && e.text.startsWith('Side chat from "') && e.from !== 'owner' ? [] : [e] // the second note says what the folded line says
  })
  return { events: out, brief: { seq: first.seq, title: s.sideOf.title ?? '', text: first.text.replace(/^Relay: /, '') } }
}
