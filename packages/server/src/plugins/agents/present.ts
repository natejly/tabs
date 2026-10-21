import type { Presentation } from '@grokbot/protocol'
import type { ToolDef } from '../../tools/types.js'

/** Same resolution as startTask: own Bot, else id, else a unique case-insensitive name. */
export const presentTask: NonNullable<ToolDef['present']> = async (ctx, i, o): Promise<Presentation> => {
  const ref = typeof i.agent === 'string' && i.agent ? i.agent : undefined
  const description = String(i.description ?? i.title ?? '')
  const prompt = String(i.prompt ?? i.instructions ?? '')
  const bots = ref ? ctx.agents.list().filter((a) => a.kind === 'bot') : []
  const hits = ref ? (bots.filter((a) => a.id === ref).length ? bots.filter((a) => a.id === ref) : bots.filter((a) => a.name.toLowerCase() === ref.toLowerCase())) : [o.agent]
  const target = hits.length === 1 ? hits[0] : undefined
  const item = target
    ? { icon: 'bot', primary: `${target.emoji} ${target.name}`.trim(), secondary: ref ? undefined : 'A copy of this Bot' }
    : { icon: 'bot', primary: ref!, secondary: hits.length ? 'Several Bots have this name' : 'Not found: no Bot with this id or name' }
  return {
    title: 'Hand a job to a helper?',
    summary: description,
    items: [item],
    fields: [{ label: 'Instructions', value: prompt }, { label: 'Runs', value: i.background === true || 'instructions' in i ? 'In the background' : 'You wait for the result' }],
  }
}
