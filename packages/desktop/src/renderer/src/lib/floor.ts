import { MAX_DISCUSS_ROUNDS, type Crew, type CrewFloor, type CrewStyle, type FloorOverride, type FloorTestResponse, type FloorTestRow } from '@boathouse/protocol'
import { chatMood } from '../plugins/avatar/mood'

// Pure view logic for the crew floor (member strip, "Next up" line, owner chips, Test the floor). Unit-tested.

export type FloorTag = 'lead' | 'next' | 'then' | 'passed' | 'muted' | 'thinking' | ''
export interface Overlay { tag: FloorTag; star: boolean; ring: boolean; dim: boolean; dashed: boolean; focus?: string }

/** Staged speakers only read as "then" when the style is sequential; parallel picks are all "next". */
const SEQUENTIAL = new Set(['round-robin', 'discuss'])

/** What the member strip shows for one Bot. Precedence: muted, passed, thinking, next/then, lead. */
export function memberOverlay(crew: Pick<Crew, 'leadId' | 'participation'>, id: string, floor?: CrewFloor): Overlay {
  const star = crew.leadId === id
  const base = { star, ring: false, dim: false, dashed: false }
  if (crew.participation?.[id] === 'muted') return { ...base, tag: 'muted', dashed: true }
  if (floor?.passed?.includes(id)) return { ...base, tag: 'passed', dim: true }
  const at = floor?.next?.findIndex((p) => p.id === id) ?? -1
  const focus = at >= 0 ? floor!.next![at]!.focus || undefined : undefined
  const thinking = !!floor?.thinking.includes(id)
  if (thinking) return { ...base, tag: 'thinking', ring: true, focus }
  if (at >= 0) {
    const later = at > 0 && SEQUENTIAL.has(floor!.how ?? '')
    return { ...base, tag: later ? 'then' : 'next', ring: !later, focus }
  }
  return { ...base, tag: star ? 'lead' : '' }
}

/** A member's character mood: holding the floor beats its status. */
export const memberMood = (status: Parameters<typeof chatMood>[0], thinking: boolean): string => (thinking ? 'thinking' : chatMood(status, false))

export interface NextLine { head: string; tail: string; reason: string; confidence: number }
/** The line above the composer. Null when the chip or tag already says who answers, or nothing is queued. */
export function nextLine(floor: CrewFloor | undefined, nameOf: (id: string) => string): NextLine | null {
  const next = floor?.next
  if (!floor || !next?.length || floor.how === 'tagged' || floor.how === 'reply') return null
  const first = next[0]!
  const names = next.map((p) => nameOf(p.id))
  const tail = next.length === 1 && first.focus ? ` — ${first.focus}` : ''
  const meta = { reason: first.reason, confidence: first.confidence }
  if (floor.how === 'everyone') return { head: 'Next up: everyone', tail: '', ...meta }
  if (floor.how === 'solo') return { head: `Just ${names[0]}`, tail, ...meta }
  if (floor.how === 'discuss' && floor.round) return { head: `Round ${floor.round.n} of ${floor.round.of}: ${names[0]} opens`, tail, ...meta }
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!
  return { head: `Next up: ${list}`, tail, ...meta }
}

export const clampRounds = (n: number): number => Math.min(MAX_DISCUSS_ROUNDS, Math.max(1, Math.round(n) || 1))

export interface Chips {
  everyone: { pressed: boolean }
  just: { pressed: boolean; botId: string; label: string }
  discuss: { pressed: boolean; rounds: number; label: string }
}
/** The owner chips. `just` picks the armed Bot, else `justId` (the select's current value), else the first member. */
export function chipsModel(members: { id: string; name: string }[], armed: FloorOverride | null, d: { rounds: number; justId?: string }): Chips {
  const botId = armed?.mode === 'just' ? armed.botId : members.some((m) => m.id === d.justId) ? d.justId! : members[0]?.id ?? ''
  const rounds = armed?.mode === 'discuss' ? armed.rounds : clampRounds(d.rounds)
  return {
    everyone: { pressed: armed?.mode === 'everyone' },
    just: { pressed: armed?.mode === 'just', botId, label: `Just ${members.find((m) => m.id === botId)?.name ?? 'one Bot'}` },
    discuss: { pressed: armed?.mode === 'discuss', rounds, label: `Let them discuss (${rounds} ${rounds === 1 ? 'round' : 'rounds'})` },
  }
}

export const STYLE_LABEL: Record<CrewStyle, string> = { 'one-voice': 'One voice', discuss: 'Discuss', 'round-robin': 'Round-robin' }
export const styleLabel = (s: CrewStyle): string => STYLE_LABEL[s] ?? STYLE_LABEL['one-voice']
export const styleNote = (s: CrewStyle, rounds: number): string =>
  s === 'discuss' ? `The opener answers, then up to ${clampRounds(rounds)} ${clampRounds(rounds) === 1 ? 'round' : 'rounds'} where Bots only add new points.`
    : s === 'round-robin' ? 'Every member who takes part answers in roster order, each seeing the last.'
      : 'One Bot answers, two when the jobs are distinct. No Bot-to-Bot rounds.'

/** Generic samples for Test the floor; none is tied to a crew's topic. */
export const TEST_PRESETS = [
  { label: 'One domain', text: 'What is the status of my latest order?' },
  { label: 'Two domains', text: 'Check my calendar for Friday and draft a reply to the last email.' },
  { label: 'Unclear', text: 'Can you sort that out before Friday?' },
  { label: 'Thanks', text: 'Thanks, that works.' },
] as const

const pickedCount = (res: Pick<FloorTestResponse, 'rows'>) => res.rows.filter((r) => r.picked).length
export function planLabel(res: Pick<FloorTestResponse, 'plan' | 'rows'>): string {
  if (res.plan === 'lead') return 'Lead answers'
  if (res.plan === 'clarify') return 'Clarify card'
  if (res.plan === 'none') return 'No one is taking part'
  return pickedCount(res) > 1 ? 'Two voices, in parallel' : 'One voice'
}
export function planNote(res: Pick<FloorTestResponse, 'plan' | 'rows'>): string {
  if (res.plan === 'lead') return 'No one reached the line, so the lead Bot answers.'
  if (res.plan === 'clarify') return 'No one is sure who should take this, so the lead posts a card asking you.'
  if (res.plan === 'none') return 'Every member is muted, so no one answers unless you tag them.'
  return pickedCount(res) > 1 ? 'Two Bots reached the line and answer at the same time, each on its own part.' : 'One Bot reached the line and answers.'
}

/** Badge for a ranked row: pick order, lead, or why it is out. */
export function rowBadge(res: Pick<FloorTestResponse, 'plan' | 'lead' | 'rows'>, row: FloorTestRow): string {
  if (!row.takesPart) return 'muted'
  if (res.plan === 'lead' && row.id === res.lead) return 'lead'
  if (!row.picked) return 'below the line'
  const rank = res.rows.filter((r) => r.picked).findIndex((r) => r.id === row.id)
  return rank === 0 ? 'first pick' : rank === 1 ? 'second pick' : 'pick'
}
export const rowStatus = (row: FloorTestRow): string => (row.takesPart ? '' : 'not taking part')

const tokens = (n: number) => (n < 1000 ? `${n}` : `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`)
/** Two lines for the cost block. Estimate: the real call runs on the Background model. */
export function costLine(res: Pick<FloorTestResponse, 'calls' | 'inputTokens' | 'outputTokens' | 'usd'>): { title: string; sub: string } {
  if (res.calls === 0) return { title: 'No model call', sub: 'Nothing was sent to a model.' }
  const t = res.inputTokens + res.outputTokens
  return {
    title: `${res.calls} quick ${res.calls === 1 ? 'call' : 'calls'}, about ${tokens(t)} tokens`,
    sub: res.usd > 0 && res.usd < 0.0001 ? 'Under $0.0001 on the Background model' : `About $${res.usd.toFixed(4)} on the Background model`,
  }
}

/** A crew_event entry: passes and floor handoffs are quiet rows; agreement is a reaction pill. */
export function crewEventView(type: 'passed' | 'agreed' | 'handoff', botName: string, focus = ''): { kind: 'row' | 'pill'; text: string; title?: string } {
  return type === 'handoff'
    ? { kind: 'row', text: `Floor → ${botName}${focus ? `: ${focus}` : ''}` }
    : type === 'passed'
    ? { kind: 'row', text: `${botName} passed` }
    : { kind: 'pill', text: `${botName} agreed`, title: `${botName} drafted a reply that only agreed, so it was held back` }
}
