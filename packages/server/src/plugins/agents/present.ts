import type { Presentation } from '@boathouse/protocol'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { ToolDef } from '../../tools/types.js'

const roleOf = (a: Agent) => (a.role || a.instructions.split('\n').find((l) => l.trim()) || '').slice(0, 80)
/** A Bot as a card row: its avatar (by id, the renderer draws it), name and role. */
const botItem = (a: Agent, secondary?: string) => ({ icon: 'bot', primary: a.name, secondary: secondary ?? roleOf(a), bot: a.id })
const find = (ctx: Ctx, ref: string): Agent[] => {
  const bots = ctx.agents.list().filter((a) => a.kind === 'bot')
  const byId = bots.filter((a) => a.id === ref)
  return byId.length ? byId : bots.filter((a) => a.name.toLowerCase() === ref.toLowerCase())
}

/** Same resolution as startTask: own Bot, else id, else a unique case-insensitive name. */
export const presentTask: NonNullable<ToolDef['present']> = async (ctx, i, o): Promise<Presentation> => {
  const ref = typeof i.agent === 'string' && i.agent ? i.agent : undefined
  const description = String(i.description ?? i.title ?? '')
  const prompt = String(i.prompt ?? i.instructions ?? '')
  const bots = ref ? ctx.agents.list().filter((a) => a.kind === 'bot') : []
  const hits = ref ? (bots.filter((a) => a.id === ref).length ? bots.filter((a) => a.id === ref) : bots.filter((a) => a.name.toLowerCase() === ref.toLowerCase())) : [o.agent]
  const target = hits.length === 1 ? hits[0] : undefined
  const item = target
    ? botItem(target, ref ? undefined : 'A copy of this Bot')
    : { icon: 'bot', primary: ref!, secondary: hits.length ? 'Several Bots have this name' : 'Not found: no Bot with this id or name' }
  return {
    title: 'Hand a job to a helper?',
    summary: description,
    items: [item],
    fields: [{ label: 'Instructions', value: prompt }, ...(typeof i.model === 'string' && i.model ? [{ label: 'Model', value: i.model }] : []), { label: 'Runs', value: i.background === true || 'instructions' in i ? 'In the background' : 'You wait for the result' }],
  }
}

/** ask_bot: the Bot being asked (avatar, name, role) and the question. An unknown name is shown as typed. */
export const presentAsk: NonNullable<ToolDef['present']> = async (ctx, i): Promise<Presentation> => {
  const ref = String(i.bot ?? '')
  const hits = find(ctx, ref)
  const item = hits.length === 1 ? botItem(hits[0]) : { icon: 'bot', primary: ref, secondary: hits.length ? 'Several Bots have this name' : 'Not found: no Bot with this id or name' }
  return { title: `Ask ${hits.length === 1 ? hits[0].name : ref}?`, items: [item], fields: [{ label: 'Question', value: String(i.question ?? '') }] }
}

/** message_bot: a Bot (avatar, name, role) or a crew, and the message. */
export const presentMessage: NonNullable<ToolDef['present']> = async (ctx, i): Promise<Presentation> => {
  const ref = String(i.to ?? '')
  const hits = find(ctx, ref)
  const crew = hits.length ? undefined : ctx.store<{ id: string; name: string }>('crews').list().find((c) => c.id === ref || c.name.toLowerCase() === ref.toLowerCase())
  const item = hits.length === 1 ? botItem(hits[0]) : crew ? { icon: 'user', primary: crew.name, secondary: 'Crew' } : { icon: 'bot', primary: ref, secondary: hits.length ? 'Several Bots have this name' : 'Not found: no Bot or crew with this id or name' }
  return {
    title: `Message ${hits.length === 1 ? hits[0].name : crew?.name ?? ref}?`,
    items: [item],
    fields: [{ label: 'Message', value: String(i.text ?? '') }, ...(i.replyTo === 'me' ? [{ label: 'Reply', value: 'Comes back to your chat' }] : [])],
  }
}
