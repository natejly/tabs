import type { BotFile, MeetingNotesView } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { baseName } from '../files/paths.js'
import { createFile, files, freePath, writeFile } from '../files/tools.js'
import { day, meetingFileName } from './summarize.js'
import type { Rec } from './store.js'

const LINK = /\s*\[[^\]]*\]\(meeting:[^)]*\)/g // transcript links are for the markdown file, not the cards
const NONE = /^(not discussed|none|n\/a)\.?$/i

/** The enhanced-notes markdown as the screen's sections. Missing sections come back empty; "Not discussed" lines are dropped. */
export function parseNotes(md: string): Omit<MeetingNotesView, 'fileId'> {
  const sec = new Map<string, string[]>()
  let cur = ''
  for (const line of md.replace(LINK, '').split('\n')) {
    const h = /^##\s+(.+?)\s*$/.exec(line)
    if (h) { cur = h[1]!.toLowerCase(); sec.set(cur, []) } else if (cur) sec.get(cur)!.push(line)
  }
  const bullets = (k: string) => (sec.get(k) ?? []).flatMap((l) => { const m = /^\s*[-*]\s+(?!\[[ xX]\]\s)(.+)$/.exec(l); return m && !NONE.test(m[1]!.trim()) ? [m[1]!.trim()] : [] })
  const actions = (sec.get('action items') ?? []).flatMap((l) => {
    const m = /^\s*[-*]\s+\[([ xX])\]\s+(.+)$/.exec(l)
    if (!m || NONE.test(m[2]!.trim())) return []
    const who = /^([^:]{1,30}):\s+(.+)$/.exec(m[2]!.trim())
    const rest = who ? who[2]! : m[2]!.trim()
    const due = /,?\s+by\s+(.+?)\.?$/i.exec(rest)
    const text = (due ? rest.slice(0, due.index) : rest).trim()
    return [{ text, ...(who ? { owner: who[1]!.trim() } : {}), ...(due ? { due: due[1]!.trim() } : {}), done: m[1] !== ' ' }]
  })
  const summary = (sec.get('summary') ?? []).join(' ').replace(/\s+/g, ' ').trim()
  return { summary: NONE.test(summary) ? '' : summary, decisions: bullets('decisions'), actions, questions: bullets('open questions') }
}

/** The notes view for an ended meeting, read from its notes file. Null while there is no file. */
export function notesView(ctx: Ctx, m: Rec): MeetingNotesView | null {
  const f = m.fileId ? files(ctx).get(m.fileId) : undefined
  return f?.text === undefined ? null : { ...parseNotes(f.text), fileId: f.id }
}

const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : 'None.')
/** Save the sections as their own short markdown file in the Bot's library. Same file every time; a second save updates it. */
export function saveBrief(ctx: Ctx, m: Rec, v: Omit<MeetingNotesView, 'fileId'>): BotFile {
  const date = day(ctx, m.startedAt)
  const md = `# ${m.title}\n\n${date}\n\n## Summary\n${v.summary || 'Not discussed.'}\n\n## Decisions\n${list(v.decisions)}\n\n## Action items\n${v.actions.length ? v.actions.map((a) => `- [${a.done ? 'x' : ' '}] ${a.owner ? `${a.owner}: ` : ''}${a.text}${a.due ? `, by ${a.due}` : ''}`).join('\n') : 'None.'}\n\n## Open questions\n${list(v.questions)}\n`
  const name = meetingFileName(m.title, date).replace(/\.md$/, ' (brief).md')
  const ref = { id: m.agentId, shared: false as const }
  files(ctx).reconcile(ref)
  const old = files(ctx).byPath(ref, name)
  if (old && !old.blobId && old.kind !== 'other') return old.text === md ? old : writeFile(ctx, { ...old, text: md, name: baseName(old.path ?? old.name) }, 'agent')
  return createFile(ctx, m.agentId, freePath(ctx, m.agentId, name), md, 'agent', 'plugin:meetings')
}
