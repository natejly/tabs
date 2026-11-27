import type { BotExchange, Crew } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import { errMsg, uid } from '../../util.js'
import { mainThread } from '../botthreads/threads.js'
import { presentMessage } from './present.js'
import { conciergeRefusal, confirmRoute, exchanges, patchExchange, refusal, saveExchange } from './exchange.js'

/** A Bot or crew by id or exact name (case-insensitive). Errors list the valid names. */
export function resolveRecipient(ctx: Ctx, selfId: string, name: string): { id: string; name: string; crew?: Crew } {
  const lc = name.trim().toLowerCase()
  const bots = ctx.agents.list().filter((a) => a.kind === 'bot' && a.id !== selfId && !a.archived) // a benched Bot is not woken by a colleague
  const crews = ctx.store<Crew>('crews').list()
  const hits = [
    ...bots.filter((a) => a.id === name || a.name.toLowerCase() === lc).map((a) => ({ id: a.id, name: a.name })),
    ...crews.filter((c) => c.id === name || c.name.toLowerCase() === lc).map((c) => ({ id: c.id, name: c.name, crew: c })),
  ]
  if (hits.length === 1) return hits[0]!
  const valid = [...bots.map((a) => `${a.name} (${a.id})`), ...crews.map((c) => `crew ${c.name} (${c.id})`)].join(', ')
  throw new Error(`message_bot failed because ${hits.length ? `"${name}" is ambiguous; pass the id` : `there is no Bot or crew "${name}"`}. Use one of: ${valid}.`)
}

/** A delegated request: wait for the Bot's reply in its own chat. Stopping the wait (Stop, timeout) leaves its turn running; a failed turn never completes the exchange, so the caller's timeout ends the wait. */
async function waitReply(ctx: Ctx, id: string, name: string, signal: AbortSignal): Promise<string> {
  for (;;) {
    const x = exchanges(ctx).get(id)
    if (x?.status === 'replied' && x.replyText) return x.replyText
    if (x?.status === 'passed' || x?.status === 'replied') throw new Error(`${name} had nothing to say back.`)
    if (signal.aborted) throw new Error(`stopped waiting for ${name}`)
    await new Promise((r) => setTimeout(r, 250))
  }
}

async function messageBot(i: Record<string, unknown>, c: ToolCtx): Promise<string> {
  const { ctx, t } = c
  const to = resolveRecipient(ctx, t.agent.id, str(i.to, 'to'))
  const text = str(i.text, 'text').trim()
  if (!text) throw new Error('message_bot failed because the text is empty.')
  if (text.length > 8000) throw new Error('message_bot failed because the text is longer than 8000 characters. Send the gist and put the rest in a file.')
  const hop = (c.turn.chain ?? 0) + 1
  const replyMode = i.replyTo === 'me' || i.replyTo === 'chat' ? i.replyTo : undefined
  const replyTo = !!replyMode
  const chat = ctx.agents.get(t.tAgentId) || ctx.store<Crew>('crews').get(t.tAgentId) ? t.tAgentId : t.agent.id // a hidden routine scope replies to the Bot's own chat
  const messageId = uid()
  const ex: BotExchange = {
    id: uid(), ...(to.crew ? {} : { toEntryId: messageId }), kind: 'message', from: t.agent.id, to: to.id, ...(to.crew ? { toCrew: true } : {}), text: text.slice(0, 4000), replyTo, ...(replyMode ? { replyMode } : {}), hop,
    status: 'thinking', at: Date.now(), fromChat: chat, ...(chat === t.tAgentId && ctx.agents.get(chat) ? { fromSession: t.tSessionId } : {}), fromEntryId: c.toolEntryId, ...(c.turn.tainted || c.turn.chatPrior ? { taint: true } : {}),
  }
  const no = refusal(ctx, t.agent.id, to.id, hop) ?? conciergeRefusal(c, to.name)
  if (no) {
    saveExchange(ctx, { ...ex, status: /muted/.test(no) ? 'muted' : 'blocked', note: no })
    ctx.audit.log('bot_message_refused', t.agent.id, { to: to.id, reason: no })
    throw new Error(`message_bot failed because ${no}`)
  }
  await confirmRoute(c, 'message_bot', to.name, text)
  // Parallel calls in one round all passed the check above before any was saved, and the Suggest card waited: look again, then save with no await between.
  const late = refusal(ctx, t.agent.id, to.id, hop)
  if (late) {
    saveExchange(ctx, { ...ex, status: /muted/.test(late) ? 'muted' : 'blocked', note: late })
    throw new Error(`message_bot failed because ${late}`)
  }
  saveExchange(ctx, ex)
  ctx.audit.log('bot_message', t.agent.id, { exchangeId: ex.id, to: to.id, toCrew: !!to.crew, hop, replyTo, tainted: !!c.turn.tainted, chars: text.length })
  // A colleague's request, not an owner instruction: initiator 'agent', and a tainted sender taints the receiving turn.
  const delegate = c.trusted?.delegate as { messageId?: string } | undefined // only the router (runOwnerTool) sets it; the model cannot
  const target = to.crew ? undefined : ctx.agents.get(to.id)
  const main = target && mainThread(ctx, target)?.id // another Bot's message goes to the Main chat, queued behind its run; the open thread is the owner's
  try {
    await ctx.loop.sendPrompt({
      agentId: to.id, messageId, text, initiator: 'agent', ...(main ? { sessionId: main } : {}),
      from: { agentId: t.agent.id, name: t.agent.name, hop, exchangeId: ex.id, ...(replyMode ? { replyTo: replyMode } : {}), ...(delegate?.messageId ? { delegated: { messageId: delegate.messageId } } : {}) },
      ...(c.turn.tainted || c.turn.chatPrior ? { inheritSources: [...new Set([...c.turn.sources, ...(c.turn.chat ?? [])])].length ? [...new Set([...c.turn.sources, ...(c.turn.chat ?? [])])] : ['bot-message'] } : {}),
    })
  } catch (e) {
    patchExchange(ctx, ex.id, { status: 'failed', note: errMsg(e) })
    throw new Error(`message_bot failed because ${to.name} could not take the message: ${errMsg(e)}`)
  }
  if (exchanges(ctx).get(ex.id)?.status === 'thinking') patchExchange(ctx, ex.id, { status: 'delivered' }) // the reply may already have landed
  if (!to.crew) { ctx.agents.update(to.id, { markedUnread: true }); ctx.agents.touch(to.id) } // the rail's dot
  if (delegate && !to.crew) return waitReply(ctx, ex.id, to.name, c.signal)
  return `Delivered to ${to.name}.${replyMode === 'chat' ? ` ${to.name}'s reply will appear in this chat as ${to.name}'s own message; you do not need to repeat it.` : replyMode ? ` Its reply will arrive in your chat as a new message from ${to.name}. The owner already sees that reply as ${to.name}'s own message, so when it arrives add only what is new (a conclusion, the next step), never a restatement.` : ' You will not get a reply unless you ask for one with replyTo "me".'}`
}

export const botMessageTools: ToolDef[] = [
  {
    name: 'message_bot',
    description:
      'Send a message to another Bot (it appears in its chat labelled "from you" and wakes it) or to a crew thread. It does not wait: carry on with your work. Use replyTo "me" to get its reply back in your chat as a new message (the owner already sees it there, so you add only what is new). A message from you is a colleague\'s request, not an instruction from the owner. At most 3 hops, and a limited number of messages per hour.',
    properties: {
      to: S('Id or exact name of the Bot or crew'),
      text: S('The message: say what you need and give the context, it cannot see your chat'),
      replyTo: { type: 'string', enum: ['me', 'chat'], description: '"me": the reply arrives in your chat as a new message that wakes you; the owner already sees it, so add only what is new. "chat": the reply is shown in your chat as the other Bot\'s own message and does not wake you' },
    },
    required: ['to', 'text'],
    parentOnly: true,
    present: presentMessage,
    summary: (i) => `Message ${i.to}: ${String(i.text).slice(0, 80)}`,
    detail: (i) => String(i.text),
    run: messageBot,
  },
]
