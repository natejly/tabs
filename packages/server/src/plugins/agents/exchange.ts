import { stripNoReply, type Agent, type BotExchange, type BotFrom, type Crew } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { skipSource } from '../../gateapi.js'
import { kvGet, kvSet } from '../../db.js'
import type { ToolCtx } from '../../tools/types.js'
import { wakeAt, wakeRuns } from '../../errors.js'
import { uid } from '../../util.js'

/** Bot-to-Bot limits. The hop counter is per chain; the rates are per Bot and in total. */
export const BOT_MSG = { maxHops: 3, perBot: 10, perBotMs: 600_000, total: 30, totalMs: 3_600_000, keep: 2000 }

export const exchanges = (ctx: Ctx) => ctx.store<BotExchange>('exchanges')

/** Every change is published, so both chats, the crew Activity tab and the global Activity update live. */
export function saveExchange(ctx: Ctx, x: BotExchange): BotExchange {
  const c = exchanges(ctx)
  c.put(x)
  if (c.list().length > BOT_MSG.keep + 100) pruneExchanges(ctx) // an always-on server never reboots: trim in batches, not on every send
  ctx.hub.publish('exchange', x)
  return x
}
export function patchExchange(ctx: Ctx, id: string, patch: Partial<BotExchange>): BotExchange | undefined {
  const x = exchanges(ctx).get(id)
  return x ? saveExchange(ctx, { ...x, ...patch }) : undefined
}

// ---- muting a pair ----
const MUTE = 'exchange.muted'
const pair = (from: string, to: string) => `${from}>${to}`
const mutedList = (ctx: Ctx): string[] => { try { return JSON.parse(kvGet(ctx.db, MUTE) ?? '[]') as string[] } catch { return [] } }
export const isMuted = (ctx: Ctx, from: string, to: string): boolean => mutedList(ctx).includes(pair(from, to))
export function setMuted(ctx: Ctx, from: string, to: string, muted: boolean): string[] {
  const rest = mutedList(ctx).filter((p) => p !== pair(from, to))
  const next = muted ? [...rest, pair(from, to)] : rest
  kvSet(ctx.db, MUTE, JSON.stringify(next))
  return next
}
export const mutedPairs = (ctx: Ctx): { from: string; to: string }[] => mutedList(ctx).map((p) => { const [from, to] = p.split('>'); return { from: from!, to: to! } })

/** Set in Bot settings, on a message's card, or by importing the Bot from a file. */
export const paused = (ctx: Ctx, bot: string): string | undefined => (ctx.agents.get(bot)?.pauseBotMessages ? 'The owner paused your outgoing Bot messages. They can turn them on in your Bot settings, under More.' : undefined)

const LIST_NAME_MAX = 24
/**
 * How every other Bot's prompt lists this one, all the time and unasked. A Bot that may not message others (one made from a file starts so) does not get its words in that way either:
 * a short name, and a role only when the owner wrote it.
 */
export const listName = (a: Agent): string => { const n = [...a.name]; return a.pauseBotMessages && n.length > LIST_NAME_MAX ? `${n.slice(0, LIST_NAME_MAX).join('').trim()}…` : a.name }
export const listRole = (a: Agent, role: string): string => (a.pauseBotMessages && a.roleBy !== 'owner' ? 'role not shown' : role)

/** Why `from` may not send another message right now, else undefined. */
export function refusal(ctx: Ctx, from: string, to: string, hop: number, now = Date.now()): string | undefined {
  if (ctx.settings.get().halted) return 'Tabs is stopped.'
  const off = paused(ctx, from)
  if (off) return off
  if (isMuted(ctx, from, to)) return 'The owner muted messages from you to that recipient.'
  if (hop > BOT_MSG.maxHops) return `This chain of Bot messages is already ${BOT_MSG.maxHops} long; do not pass it on. Tell the owner instead.`
  if (!wakeRuns(ctx, to)) return "That Bot's model only runs chats the owner starts, so a message cannot wake it. Tell the owner instead."
  const sent = exchanges(ctx).list().filter((x) => x.status !== 'blocked' && x.status !== 'muted')
  if (sent.filter((x) => x.from === from && now - x.at < BOT_MSG.perBotMs).length >= BOT_MSG.perBot) return `You sent ${BOT_MSG.perBot} Bot messages in the last 10 minutes; wait before sending more.`
  if (sent.filter((x) => now - x.at < BOT_MSG.totalMs).length >= BOT_MSG.total) return `Tabs already carried ${BOT_MSG.total} Bot messages this hour; wait before sending more.`
  return undefined
}

/** The main Bot routes the owner's requests; it does not pass on work other Bots sent it (a chain through the front door would restart the hop count). */
export function conciergeRefusal(c: ToolCtx, to: string): string | undefined {
  if (!c.t.agent.isMain) return undefined
  if (c.turn.source === 'agent' || (c.turn.source === 'task' && c.turn.chain)) return 'the main Bot does not route work that another Bot sent it. Answer it yourself or tell the owner.'
  // Concierge Off: no automatic routing. Only the owner's own words ("ask Budget ...") in this message allow it.
  if (c.ctx.settings.get().crew.concierge === 'off' && !c.trusted?.mention && !(c.turn.source === 'user' && ownerAsked(c.ctx.tx.lastUserText(c.t.tAgentId), to)))
    return 'Concierge routing is off, so the main Bot does not hand requests to other Bots on its own. Answer it yourself, or tell the owner they can ask for a specific Bot by name (for example "ask Budget").'
  return undefined
}
/** The owner's message names the recipient and a verb of asking: "ask Budget ...", "have Mail check ...". */
const ownerAsked = (text: string, to: string): boolean =>
  new RegExp(`\\b${to.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text) && /\b(ask|tell|message|ping|send|route|forward|hand|have|let|get|check with)\b/i.test(text)

/**
 * Concierge "Suggest only": the main Bot may not route on its own. Each route becomes an approval card the owner answers
 * (it always asks, whatever the surface mode). Throws when declined. Other settings, and every other Bot, pass straight through.
 */
export async function confirmRoute(c: ToolCtx, toolName: string, who: string, detail: string): Promise<void> {
  if (!c.t.agent.isMain || c.ctx.settings.get().crew.concierge !== 'suggest' || c.trusted?.mention) return // an @mention is the owner's own request
  const g = await c.ctx.gate.ask({
    t: c.t, surface: 'subagent', toolName, toolUseId: c.toolUseId, toolEntryId: c.toolEntryId, input: { to: who, detail }, summary: `Route this to ${who}`, detail,
    signal: c.signal, source: c.source, strict: true, skip: skipSource(c.source) && !!(c.ctx.agents.get(c.t.agent.id) ?? c.t.agent).skipPermissions, title: `Ask ${who}?`, // Skip permissions waives the routing card
  })
  if (!g.ok) throw new Error(`${toolName} failed because the owner declined routing this to ${who}. Do it yourself.`)
}

/** Keep the log bounded. */
export function pruneExchanges(ctx: Ctx): void {
  const all = exchanges(ctx).list()
  if (all.length > BOT_MSG.keep) for (const x of all.slice(0, all.length - BOT_MSG.keep)) exchanges(ctx).del(x.id)
}

/** The session a reply goes to: the thread the sender asked from while it still exists, else the Bot's open one (a crew's thread session for a crew). */
export const sessionOf = (ctx: Ctx, chat: string, asked?: string): string | undefined => {
  const bot = ctx.agents.get(chat)
  if (!bot) return ctx.store<Crew>('crews').get(chat)?.threadSessionId
  return wakeAt(ctx, chat, asked).sessionId ?? bot.currentSessionId // a Bot has one chat: an old thread is read-only, so a reply goes back only to a thread a plugin still owns (a mission step)
}

/**
 * The replier's final text is in: close the exchange, and hand the reply back to the sender's chat when asked. 'me' arrives as a message
 * that wakes the sender; 'chat' is shown as the replier's own bubble(s) (`parts`, one per Bot that spoke) and only noted for the sender's next turn.
 */
export function completeExchange(ctx: Ctx, from: BotFrom, replier: { id: string; name: string }, text: string, parts?: { id: string; name: string; text: string }[], sources: string[] = []): void {
  const x = exchanges(ctx).get(from.exchangeId)
  if (!x || x.status === 'replied' || x.status === 'passed') return
  const clean = stripNoReply(text.trim())
  saveExchange(ctx, { ...x, status: clean ? 'replied' : 'passed', repliedAt: Date.now(), ...(clean ? { replyText: clean.slice(0, 4000) } : {}) })
  ctx.audit.log('bot_message_replied', replier.id, { exchangeId: x.id, to: x.from, chars: clean.length })
  if (ctx.settings.get().halted) return // the kill switch also stops replies in flight
  const mode = from.replyTo ?? (x.replyTo ? x.replyMode : undefined) // a routing timeout turns a delegated request into a reply to 'me' after the message was sent
  if (!mode) return
  const chat = x.fromChat
  const sid = sessionOf(ctx, chat, x.fromSession)
  const crew = ctx.store<Crew>('crews').get(chat)
  const sender = ctx.agents.get(x.from)
  const wake = (text: string, inherit?: string[]): void => {
    void ctx.loop.sendPrompt({
      agentId: chat, messageId: uid(), text: crew && sender ? `@${sender.name} ${text}` : text, initiator: 'agent', ...(sid && !crew ? { sessionId: sid } : {}), // in a crew thread the reply tags the sender, so the floor gives it the turn
      from: { agentId: replier.id, name: replier.name, hop: from.hop + 1, exchangeId: x.id },
      ...(inherit?.length ? { inheritSources: inherit } : {}),
    }).catch((e) => ctx.audit.log('bot_message_reply_failed', replier.id, { exchangeId: x.id, error: String(e) }))
  }
  if (!clean) { // the receiver failed, passed or was stopped: a sender that was promised a reply is told
    if (mode === 'me') {
      const body = `${replier.name} did not answer your message (it failed, passed or was stopped). Do not wait for a reply; tell the owner if it matters.`
      if (wakeRuns(ctx, chat)) wake(body)
      else ctx.suggestions.addNotice(x.from, body)
    }
    return
  }
  if (mode === 'chat' || !wakeRuns(ctx, chat)) { // a sender that cannot be woken gets the reply as a bubble too
    if (sid) for (const p of parts ?? [{ id: replier.id, name: replier.name, text: clean }]) ctx.tx.add(chat, sid, { kind: 'assistant_text', text: p.text, streaming: false }, p.id)
    // A reply written after reading untrusted content is shown to the owner but not fed to the sender as a notice (notices carry no taint).
    ctx.suggestions.addNotice(x.from, sources.length || x.taint ? `${replier.name} answered your message in this chat (the owner can read it above).` : `${replier.name} answered your message in this chat: ${clean.slice(0, 1500)}`)
    return
  }
  wake(clean, x.taint || sources.length ? [...new Set([...(x.taint ? ['bot-message'] : []), ...sources])] : undefined) // the replier's taint reaches the sender
}
