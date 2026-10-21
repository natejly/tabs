import { EMPTY_LAYOUT, normalizeLayout, type Agent, type Section, type SectionLayout, type SectionsState } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'

const KEY = 'sections.layout'
export const sections = (ctx: Ctx) => ctx.store<Section>('sections')

/** The section whose context applies: a group chat's own section (context follows the conversation), else the Bot's. */
export function sectionFor(ctx: Ctx, agent: Agent, chat?: Agent): Section | undefined {
  const holder = chat?.kind === 'room' ? chat : agent
  return holder.sectionId ? sections(ctx).get(holder.sectionId) : undefined
}

export function readLayout(ctx: Ctx): SectionLayout {
  try { return { ...EMPTY_LAYOUT, ...(JSON.parse(kvGet(ctx.db, KEY) ?? '{}') as Partial<SectionLayout>) } } catch { return EMPTY_LAYOUT }
}
export const writeLayout = (ctx: Ctx, l: SectionLayout): void => kvSet(ctx.db, KEY, JSON.stringify(l))

export function state(ctx: Ctx): SectionsState {
  const secs = sections(ctx).list()
  return { sections: secs, layout: normalizeLayout(readLayout(ctx), ctx.agents.list(), secs.map((s) => s.id)) }
}
export const announce = (ctx: Ctx): SectionsState => {
  const s = state(ctx)
  ctx.hub.publish('sections', s)
  return s
}
