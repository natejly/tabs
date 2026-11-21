import type { AgentInput } from '@boathouse/protocol'
import { COLORS } from '../../lib/bean'

export const NAME_MAX = 40
export const ROLE_MAX = 200
export interface BotDraft { name: string; color: string; role: string }

const PALETTE: string[] = Object.values(COLORS)
export const botNameOk = (n: string): boolean => n.trim().length > 0 && n.trim().length <= NAME_MAX
const instructions = (role: string): string | undefined => { const r = role.trim().slice(0, ROLE_MAX).trim(); return r ? `Your job: ${r}` : undefined }

/** Body for creating the extra Bot. */
export function botInput(d: BotDraft): AgentInput {
  const ins = instructions(d.role)
  return { name: d.name.trim(), color: PALETTE.includes(d.color) ? d.color : PALETTE[0]!, ...(ins ? { instructions: ins } : {}) }
}

/** Only what changed, for going Back and Next again after the Bot exists. */
export function botPatch(cur: { name: string; color: string; instructions?: string }, d: BotDraft): AgentInput {
  const next = botInput(d), p: AgentInput = {}
  if (next.name !== cur.name) p.name = next.name
  if (next.color !== cur.color) p.color = next.color
  if (next.instructions !== undefined && next.instructions !== cur.instructions) p.instructions = next.instructions
  return p
}
