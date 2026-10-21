import type { Agent, Entry } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { errMsg } from '../../util.js'
import type { TurnDone } from '../types.js'
import { mentionedIds } from './mentions.js'

export const INVITE = { owner: 3, bot: 1, history: 20 }

/** One tag in a 1:1 chat invites that Bot to chime in once; it reads the recent context, replies in this thread with its own avatar and does not stay. */
export function inviteFromTurn(ctx: Ctx, e: TurnDone): void {
  // Only a turn the owner started: a routine or another Bot's message is not a conversation the owner is in.
  if (e.source !== 'user') return
  const host = ctx.agents.get(e.agentId)
  if (!host) return
  const others = ctx.agents.list().filter((a) => a.id !== host.id).map((a) => ({ id: a.id, name: a.name }))
  const key = `invite:${host.id}`
  let st: { msg: string; invited: string[]; byBot: number } = { msg: '', invited: [], byBot: 0 }
  try { st = JSON.parse(kvGet(ctx.db, key) ?? '') } catch { /* first one */ }
  if (st.msg !== e.messageId) st = { msg: e.messageId, invited: [], byBot: 0 }
  const owner = mentionedIds(e.messageText, others, e.mentions).ids.slice(0, INVITE.owner)
  // A Bot may tag a colleague too, but only one invite per owner message, so two Bots cannot keep inviting each other.
  const bot = mentionedIds(e.text, others).ids.filter((id) => !owner.includes(id)).slice(0, INVITE.bot - st.byBot)
  const guests = [...owner, ...bot].filter((id) => !st.invited.includes(id))
  st = { ...st, invited: [...st.invited, ...guests], byBot: st.byBot + guests.filter((id) => bot.includes(id)).length }
  kvSet(ctx.db, key, JSON.stringify(st))
  if (!guests.length) return
  void (async () => {
    for (const id of guests) {
      const guest = ctx.agents.get(id)
      if (!guest) continue
      try { await invite(ctx, host, guest, bot.includes(id) ? host.name : 'the owner') } catch (err) { ctx.audit.log('invite_failed', id, { host: host.id, error: errMsg(err) }) }
    }
  })()
}

const lineOf = (ctx: Ctx, host: Agent, e: Entry): string | undefined => {
  const b = e.body
  if (b.kind === 'user_message') return `[${b.from ? b.from.name : 'Owner'}]: ${b.text.slice(0, 1500)}`
  if (b.kind === 'assistant_text' && !b.streaming) return `[${ctx.agents.get(e.authorAgentId ?? host.id)?.name ?? host.name}]: ${b.text.slice(0, 1500)}`
  return undefined
}

async function invite(ctx: Ctx, host: Agent, guest: Agent, by: string): Promise<void> {
  ctx.agents.touch(guest.id)
  const aux = ctx.loop.trackAux(host.id)
  try {
    const history = ctx.tx.page(host.id, undefined, 40, host.currentSessionId).flatMap((e) => lineOf(ctx, host, e) ?? []).slice(-INVITE.history)
    const text = [
      `You are ${guest.name}. ${by === 'the owner' ? 'The owner' : by} invited you to chime in on a chat between the owner and ${host.name}.`,
      `Recent messages:\n\n${history.join('\n')}`,
      'Reply once, briefly, addressed to the owner, with something new. You are not staying in this chat. If you have nothing to add, reply with exactly NO_REPLY.',
    ].join('\n\n')
    const parts: string[] = []
    const t = { agent: guest, tAgentId: host.id, tSessionId: host.currentSessionId, mSessionId: `${host.currentSessionId}:${guest.id}`, author: guest.id }
    if (ctx.loop.providerSwitched(guest, t.mSessionId)) ctx.msgs.clear(t.mSessionId)
    await ctx.loop.runTurn(t, { text }, aux.signal, 'user', { hold: (x) => parts.push(x) })
    const reply = parts.join('\n\n').trim()
    if (aux.signal.aborted || !reply || reply === 'NO_REPLY') return
    ctx.tx.add(host.id, host.currentSessionId, { kind: 'assistant_text', text: reply, streaming: false }, guest.id)
    // The host sees it on its next turn.
    ctx.suggestions.addNotice(host.id, `${guest.name} joined the chat and said: ${reply.slice(0, 1500)}`)
  } finally {
    aux.end()
  }
}
