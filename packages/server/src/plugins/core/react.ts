import { REACTION_EMOJI, type Entry, type ReactionEmoji } from '@tabs/protocol'
import { S, str, type Target, type ToolCtx, type ToolDef, type TurnState } from '../../tools/types.js'
import type { Ctx } from '../../ctx.js'
import { isBareAck } from '../../ack.js'
import { loadCheckpoint, openSteps } from '../../checkpoint.js'
import { isNarration } from '../../gateapi.js'
import { CtxWeakMap } from '../../rawctx.js'
import { voiceCallLive } from '../voice/thread.js'
import { coreWidgets } from './widgets.js'

/**
 * An owner message gets a reaction or words from the Bot, never both. A reaction that is the whole reply ends the turn (`endsTurn`); words the model wrote beside it are held back and
 * dropped (`takesBack`); where words were said, or are owed because work was done or asked for, they are the reply and no reaction is put. Where the message may ask for something (`need`),
 * the turn goes on and the reaction waits: it shows only when no words came.
 */

const EMOJI_ONLY = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200D\uFE0F\s]+$/u
type Where = { ctx: Ctx; t: Target; turn: TurnState }
type UserEntry = Entry & { body: Extract<Entry['body'], { kind: 'user_message' }> }

// What the model reads back. `endsTurn` and `quietAfter` go by how these start: a note may be added behind them.
const REACTED = 'Reacted. That is the whole reply to it: write nothing about it. If another call beside it failed, tell the owner that in words.'
const WAITS = 'The reaction shows if you now end with no text. If they asked for something, or you have more to do, do it now and answer in words instead. Never mention the reaction.'
const WORDS = 'Not added: your words are the reply.'
const GO = 'Reaction added. Carry on with what is still open and answer that in words. Never mention the reaction.'
const GO_QUIET = 'Reaction added. If something is still open, do it and answer in words. If all is said, end with no text. Never mention the reaction.'
const WORDS_GO = 'Not added: you already wrote to the owner. Carry on with what is still open and answer in words.'
const WORDS_QUIET = 'Not added: you already answered in words. If those words announce something, or something is still open, do it now. If all is said, end with no text.'
const NOTHING = 'There is nothing to react to here. If no reply is needed, end with no text; else answer in words.'
// Plain results, not tool errors: an error would show a failed step, and the loop would press the model to try again.
const BUSY = 'Not added: a reaction is the whole reply. Finish the work, then answer in words.'
const ASKED = 'Not added: the owner asked for something. Do it, then answer in words.'
const OTHERS = 'Not added: that message is not from the owner. Answer it in words.'
const TALKING = 'Not added: the owner is on a voice call and cannot hear a reaction. Answer in words.'

/** Calls that leave nothing to tell the owner: the Bot's own bookkeeping, and tools that put their own line in the chat (`eventLine`). */
const QUIET = new Set(['react', 'reply_to', 'todo_write', 'suggest', 'skill_propose'])
const defOf = (w: Where, name: string): ToolDef | undefined => w.turn.batch?.find((b) => b.name === name)?.def ?? w.ctx.plugins.list().flatMap((p) => p.tools).find((d) => d.name === name)

const PIC = '(?:an? )?(?:thumbs?[ -]?up|heart|emoji|reaction|\\p{Extended_Pictographic}\\uFE0F?)(?: (?:emoji|reaction))?'
const ON_IT = '(?:this|that|it|me|my (?:last )?message)'
/** The whole message asks for the reaction and nothing else. Whole, since "React" and "emoji" are also things to work on. */
const FOR_REACTION = new RegExp(`^\\W*(?:(?:hey|ok|okay|now|just|please|can you|could you|would you|will you)\\W+)*(?:react (?:to|on) ${ON_IT}(?: with ${PIC})?|react with ${PIC}|(?:send|give|leave)(?: ${ON_IT})? ${PIC}(?: (?:to|on) ${ON_IT}| here)?)(?: please)?\\W*$`, 'iu')
/** It plainly asks: an answer is owed, and silence is not one. */
const ASKS = /[?\u2753]|\bplease\b|\b(?:can|could|would|will) you\b/i

// An "ok" that says yes to something, and what the Bot can have offered.
const YES = /\b(?:ok|okay|okie|k|kk|yes|yep|yeah|yup|sure|sounds good|looks good|lgtm|perfect|great|good|cool|nice|neat|sweet|awesome|amazing|excellent|brilliant|wonderful|fantastic|lovely|love it|love that|fine)\b|\p{Extended_Pictographic}/iu
const PLAIN_YES = /\b(?:yes|yep|yeah|yup|sure)\b/i
const THANKS = /\b(?:thanks|thank (?:you|u)|thx|tysm|ty|cheers|danke|merci|gracias|grazie|obrigad[oa])\b/i
const OFFER = /\b(?:shall|should|may|can|could) (?:i|we)\b|\bi (?:can|could)\b|\b(?:want|like|need) me to\b|\bdo you want\b|\bwould you (?:like|prefer)\b|\b(?:if|once|when|after) you\b|\blet me know\b|\bok(?:ay)? (?:to|if i)\b|\bready (?:to|when)\b|\b(?:reply|say|type|answer)\b[^.!?]{0,20}\b(?:ok|okay|yes|go)\b|\byour (?:ok|okay|go-ahead|approval)\b/i
const CLOSER = /\b(?:any|some)thing else\b|\blet me know if (?:you (?:need|have|run|hit|get|see|notice|spot)|there|anything|that)\b/i // politeness: nothing to say yes to
const OPEN_QUESTION = /^\W*(?:(?:so|and|now)\W+)?(?:what|which|how|where|when|who|why)\b.*\?/i // "What can I help you with?"
const ENDS_ASKING = /\?["')\]*_\s]*$/

const COURTESY = ["you're welcome", "you're very welcome", 'you are welcome', 'anytime', 'any time', 'no problem', 'no worries', 'glad ', 'happy to help', 'my pleasure', 'of course', 'sure thing', 'np']
/** Pure politeness, or the start of it while it still streams. */
const isCourtesy = (s: string): boolean => { const l = s.toLowerCase().replace(/\u2019/g, "'"); return s.length <= 60 && COURTESY.some((c) => c.startsWith(l) || l.startsWith(c)) }

const isOwner = (e: Entry | undefined, agentId: string): e is UserEntry => e?.body.kind === 'user_message' && e.agentId === agentId && e.body.initiator === 'user' && !e.body.from && !e.body.scripted
const reacted = (e: Entry | undefined): boolean => e?.body.kind === 'user_message' && !!e.body.reactions?.some((r) => r.by === 'bot')
/** Where the model met this message (a waiting one keeps its old place in the entry order). */
const metAt = (e: Entry): number => (e.body.kind === 'user_message' ? e.body.deliveredSeq : undefined) ?? e.seq

/** The Bot's own words in this chat after `seq`, in reply to one of `to`. `loose`: also those that name no message, as in a resumed turn. */
function wordsAfter(w: Where, seq: number, to: readonly string[], loose = true): string[] {
  return w.ctx.tx.after(w.t.tAgentId, seq).flatMap(({ body: b, sessionId, authorAgentId }) =>
    b.kind === 'assistant_text' && sessionId === w.t.tSessionId && !authorAgentId && !b.ack && !b.proactive && b.text.trim() && !EMOJI_ONLY.test(b.text.trim()) && (b.replyTo ? to.includes(b.replyTo) : loose) ? [b.text.trim()] : [])
}

/** The message a resumed or retried turn is about: such a turn is told none, its history has it. */
const starts = new WeakMap<TurnState, string | undefined>()
const HEAD = /^<msg id="([^"]+)"\/>$/
const headOf = (content: unknown): string | undefined => (Array.isArray(content) ? (content as { type: string; text?: string }[]) : []).map((b) => (b.type === 'text' ? HEAD.exec(b.text ?? '')?.[1] : undefined)).find(Boolean)
function startOf(w: Where): string | undefined {
  if (w.turn.messageId) return w.turn.messageId
  if (!starts.has(w.turn)) starts.set(w.turn, [...w.ctx.msgs.load(w.t.mSessionId)].reverse().map((m) => (m.role === 'user' ? headOf(m.content) : undefined)).find(Boolean))
  return starts.get(w.turn)
}
/** The messages this turn has read, and the ones among them that still wait for an answer. */
function asked(w: Where): { all: string[]; mine: string[] } {
  const start = startOf(w)
  const all = w.turn.read?.length ? [...w.turn.read] : start ? [start] : []
  return { all, mine: all.slice(w.turn.answered ?? 0) }
}

/** Calls of this turn since its last real words, the ones beside this call included. `quiet`: nothing about it needs telling. */
function callsSince(w: Where): { name: string; beside: boolean; quiet: boolean }[] {
  const msgs = w.ctx.msgs.load(w.t.mSessionId)
  let from = msgs.length
  while (from > 0 && !(msgs[from - 1]!.role === 'user' && headOf(msgs[from - 1]!.content))) from--
  let open: { id: string; name: string }[] = []
  for (const m of msgs.slice(from)) {
    if (m.role !== 'assistant') continue
    for (const b of typeof m.content === 'string' ? [{ type: 'text' as const, text: m.content }] : m.content) {
      if (b.type === 'text' && b.text.trim() && !isNarration(b.text) && !EMOJI_ONLY.test(b.text.trim()) && !isCourtesy(b.text.trim())) open = []
      else if ((b.type === 'tool_use' || b.type === 'server_tool_use') && !b.name.startsWith('tool_search')) open.push({ id: b.id, name: b.name })
    }
  }
  const now = new Set(w.turn.batch?.map((b) => b.id))
  for (const b of w.turn.batch ?? []) if (!open.some((o) => o.id === b.id)) open.push({ id: b.id, name: b.name })
  return open.map((o) => ({ name: o.name, beside: now.has(o.id), quiet: QUIET.has(o.name) || !!defOf(w, o.name)?.eventLine }))
}

/**
 * What this message still wants. `no`: it only acknowledges, or asks for the reaction itself, so a reaction is the whole answer. `yes`: it plainly asks. `maybe`: all the rest, since no list of
 * words knows every request in every language: the model gets one more step, in which it does the work or stays silent.
 */
function need(w: Where, e: UserEntry): 'no' | 'maybe' | 'yes' {
  const s = e.body.text.trim(), quoted = e.body.replyTo ? w.ctx.tx.get(e.body.replyTo)?.body : undefined
  if (FOR_REACTION.test(s)) return 'no'
  if (s.startsWith('[') || quoted?.kind === 'widget') return 'yes' // the answer to a card
  if (!isBareAck(s, w.t.agent.name)) return ASKS.test(s) ? 'yes' : 'maybe'
  if (e.body.attachments?.length || e.body.images?.length) return 'maybe'
  if (!YES.test(s) || /^\W*no\b/i.test(s)) return 'no'
  // An "ok" may say yes to what the Bot offered: in the message it quotes, else in the Bot's last one.
  const before = quoted?.kind === 'assistant_text' ? quoted : [...w.ctx.tx.page(e.agentId, metAt(e) + 1, 20, e.sessionId)].reverse().map((x) => x.body).find((b) => (b.kind === 'assistant_text' && !b.ack && !!b.text.trim()) || (b.kind === 'widget' && Object.hasOwn(coreWidgets, b.type)))
  if (before?.kind === 'widget') return 'yes'
  const text = before?.kind === 'assistant_text' ? before.text.trim() : '', plain = PLAIN_YES.test(s), sure = plain || !THANKS.test(s)
  const near = (sure ? text.slice(-1000) : text.split(/\n\s*\n/).slice(-2).join('\n')).split(/(?<=[.!?]["')\]*_]*)\s+|\n+/).filter((x) => !CLOSER.test(x))
  const offers = near.filter((x) => OFFER.test(x) && !OPEN_QUESTION.test(x))
  if (sure && offers.some((x) => ENDS_ASKING.test(x))) return 'yes'
  return offers.length || plain || (sure && near.some((x) => ENDS_ASKING.test(x))) ? 'maybe' : 'no'
}

/**
 * The newest message is the owner's; it only acknowledges (`bare`); and nothing was done or is owed besides (`alone`): then short words beside a reaction to it say nothing the reaction does not.
 * Kept per tool round: `takesBack` asks for every piece of text.
 */
type Idle = { owner: boolean; bare: boolean; alone: boolean }
const idle = new WeakMap<TurnState, Idle & { batch: unknown; read: number }>()
function onlyThanked(w: Where): Idle {
  const { batch } = w.turn, read = w.turn.read?.length ?? 0
  const was = idle.get(w.turn)
  if (was && was.batch === batch && was.read === read) return was
  const { mine } = asked(w)
  const e = mine.length ? w.ctx.tx.get(mine.at(-1)!) : undefined
  const owner = isOwner(e, w.t.agent.id)
  const bare = owner && need(w, e) === 'no'
  const alone = bare && mine.slice(0, -1).every((id) => taken(w, id)) && callsSince(w).every((c) => c.quiet || defOf(w, c.name)?.readOnly)
  const now = { batch, read, owner, bare, alone }
  idle.set(w.turn, now)
  return now
}

/** Reactions of turns still running, by model session. One that `waits` is not in the chat yet; the others are taken off again when words come (`settleReactions`). */
interface Put { id: string; emoji: ReactionEmoji; waits: boolean; seq: number; alone: boolean; read: number; round?: number; w: Where }
const put = new CtxWeakMap<Map<string, Put[]>>()
const putBy = (w: Where): Put[] => (put.get(w.ctx)?.get(w.t.mSessionId) ?? []).filter((p) => p.w.turn === w.turn)
/** This message has its reaction, or one that waits. */
const taken = (w: Where, id: string): boolean => reacted(w.ctx.tx.get(id)) || putBy(w).some((p) => p.id === id)

function addReaction(w: Where, e: UserEntry, emoji: ReactionEmoji, alone: boolean, waits = false): void {
  const { ctx, t } = w
  if (!waits) show(w, e, emoji)
  const all = put.get(ctx) ?? put.set(ctx, new Map()).get(ctx)!
  all.set(t.mSessionId, [...putBy(w).filter((p) => p.id !== e.entryId), { id: e.entryId, emoji, waits, seq: ctx.tx.lastSeq(t.agent.id), alone, read: w.turn.read?.length ?? 0, round: w.turn.round, w }])
}
function show({ ctx, t, turn }: Where, e: UserEntry, emoji: ReactionEmoji): void {
  const cur = e.body.reactions ?? []
  if (!cur.some((r) => r.emoji === emoji && r.by === 'bot')) ctx.tx.update(e.entryId, { reactions: [...cur, { emoji, by: 'bot', at: Date.now() }] })
  for (const x of ctx.tx.after(t.agent.id, e.seq)) if (x.body.kind === 'assistant_text' && x.body.ack && x.body.replyTo === e.entryId && x.body.text) ctx.tx.update(x.entryId, { text: '' }) // the quick "Got it" posted before the Bot read the message
  if (turn.messageId) dropEmojiEcho(ctx, t.agent.id, turn.messageId)
}

/** The run is over: a message that got words after its reaction keeps only the words, and one whose reaction waited gets it when none came. Runs on every end, also a Stop, an error and a resumed turn. */
export function settleReactions(ctx: Ctx, sessionId: string): void {
  const list = put.get(ctx)?.get(sessionId) ?? []
  put.get(ctx)?.delete(sessionId)
  const ended = ctx.msgs.last(sessionId)?.role === 'assistant' // a Stop or an error in the middle left the work open: no reaction may stand for it
  for (const p of list) {
    const e = ctx.tx.get(p.id)
    if (!isOwner(e, p.w.t.agent.id)) continue
    // Words after a newer message are the answer to that one, unless the Bot said which one it replies to, or this one may have asked for them.
    const own = p.alone && (p.w.turn.read?.length ?? 0) === p.read
    const to = own ? asked(p.w).all : p.waits || p.w.turn.replyTo === p.id ? [p.id] : []
    const words = to.length > 0 && wordsAfter(p.w, p.seq, to).length > 0
    if (p.waits) { if (ended && !words) show(p.w, e, p.emoji) }
    else if (words) ctx.tx.update(p.id, { reactions: (e.body.reactions ?? []).filter((r) => r.by !== 'bot') })
    else if (to.length) dropEmojiEcho(ctx, e.agentId, p.id)
  }
}

/** A reaction is the whole reply: blank this turn's emoji-only bubbles (a blank finished bubble renders nothing). Real text stays. */
export function dropEmojiEcho(ctx: Ctx, agentId: string, ownerMsgId: string): void {
  const owner = ctx.tx.get(ownerMsgId)
  if (!owner || !reacted(owner)) return
  for (const e of ctx.tx.after(agentId, owner.seq)) {
    const b = e.body
    if (b.kind === 'assistant_text' && !b.streaming && b.replyTo === ownerMsgId && b.text.trim() && EMOJI_ONLY.test(b.text.trim())) ctx.tx.update(e.entryId, { text: '' })
  }
}

async function react(i: Record<string, unknown>, c: ToolCtx): Promise<string> {
  const emoji = str(i.emoji, 'emoji') as ReactionEmoji
  if (!REACTION_EMOJI.includes(emoji)) throw new Error(`"emoji" must be one of ${REACTION_EMOJI.join(' ')}`)
  const w: Where = { ctx: c.ctx, t: c.t, turn: c.turn }
  const { all, mine } = asked(w)
  const given = typeof i.message_id === 'string' && i.message_id ? i.message_id : undefined
  const id = given ?? mine.at(-1)
  const e = id ? c.ctx.tx.get(id) : undefined
  if (!isOwner(e, c.t.agent.id)) {
    if (given) throw new Error('No such owner message in this chat')
    return e ? OTHERS : NOTHING
  }
  if (voiceCallLive(c.t.agent.id)) return TALKING
  const { turn } = c
  const said = (m: string): string[] => { const x = c.ctx.tx.get(m); return x ? wordsAfter(w, metAt(x), turn.replyTo ? [m] : all) : [] }
  const calls = callsSince(w), work = calls.filter((x) => !x.quiet)
  const steps = !!turn.planEntryId && openSteps(loadCheckpoint(c.ctx.db, c.t.agent.id), c.t.mSessionId).length > 0
  // What else is owed: the turn's other messages without a reaction, and one it was told to reply to instead.
  const open = mine.filter((m) => m !== e.entryId && !taken(w, m))
  const elsewhere = turn.batch?.some((b) => b.name === 'reply_to') || (!!turn.replyTo && turn.replyTo !== e.entryId && !said(turn.replyTo).length)
  const more = open.length > 0 || elsewhere
  // A message without an entry (the owner's own reaction) never needs words.
  const allSaid = !elsewhere && !steps && !work.length && open.every((m) => !c.ctx.tx.get(m) || said(m).some((s) => !isNarration(s)))

  const words = !mine.includes(e.entryId) ? wordsAfter(w, metAt(e), [e.entryId], false) : !more || turn.replyTo === e.entryId ? said(e.entryId) : []
  const want = need(w, e)
  const enough = want === 'no' && emoji !== '👀' && emoji !== '❓' // these two say themselves that more is to come
  const over = enough && mine.every((m) => { const x = c.ctx.tx.get(m); return !isOwner(x, c.t.agent.id) || need(w, x) === 'no' })
  if (words.some((s) => !isNarration(s))) return more ? (allSaid ? WORDS_QUIET : WORDS_GO) : work.length || steps ? WORDS_GO : over ? WORDS : WORDS_QUIET
  if (want === 'yes') return ASKED
  if (more) { addReaction(w, e, emoji, false, !enough && (turn.replyTo ?? turn.messageId) === e.entryId); return allSaid ? GO_QUIET : GO } // the words still to come would be the reply to that one
  if (steps || words.length || work.some((x) => x.beside || want !== 'no' || !defOf(w, x.name)?.readOnly)) return BUSY // looking something up before a "thanks" got its reaction is no news
  const again = putBy(w).some((p) => p.waits && p.id === e.entryId && p.round !== turn.round) // in the step it was given to go on, it only reacts once more: that is all it has to say
  if (!over && !again) { addReaction(w, e, emoji, !enough, !enough); return enough ? GO_QUIET : WAITS }
  addReaction(w, e, emoji, true)
  return REACTED
}

/** Bookkeeping tools for owner chats: no surface, never counted against the inline budget (core is an INLINE_PLUGIN). */
export const reactTools: ToolDef[] = [
  {
    name: 'react',
    description: 'React to an owner message that needs nothing done or said (thanks, ok, 👍). The reaction is the whole reply: it ends your turn, shows no text, and you never write about it. If they asked for something, do it and answer in words, without a reaction.',
    properties: { emoji: { type: 'string', enum: [...REACTION_EMOJI], description: 'The reaction' }, message_id: S('An earlier owner message, by the id in its <msg> tag (default: the newest)') },
    required: ['emoji'],
    parentOnly: true,
    when: (_c, a) => a.kind === 'bot' && !voiceCallLive(a.id),
    whenNot: 'the owner is on a voice call with this Bot: answer in words',
    summary: (i) => `React ${i.emoji}`,
    endsTurn: (out, failed) => !failed && [REACTED, WORDS].some((s) => out.startsWith(s)),
    quietAfter: (out) => [WAITS, GO_QUIET, WORDS_QUIET, NOTHING].some((s) => out.startsWith(s)),
    takesBack(text, c) {
      const s = text.trim()
      if (!s || s.length > 120 || /[?\n]/.test(s) || voiceCallLive(c.t.agent.id)) return false
      const { owner, bare, alone } = onlyThanked(c)
      return EMOJI_ONLY.test(s) ? owner : bare && (alone || isCourtesy(s))
    },
    run: react,
  },
  {
    name: 'reply_to',
    description: 'Make the rest of this turn\'s text a reply to an earlier message: for when the owner sent several things and you are answering an older one.',
    properties: { message_id: S('The id in that message\'s <msg> tag') },
    required: ['message_id'],
    parentOnly: true,
    when: (_c, a) => a.kind === 'bot',
    summary: () => 'Reply to an earlier message',
    async run(i, c) {
      const id = str(i.message_id, 'message_id')
      const k = c.ctx.tx.get(id)?.body.kind
      if (k !== 'user_message' && k !== 'assistant_text') throw new Error('No such message')
      c.turn.replyTo = id
      return 'Replying to that message.'
    },
  },
]
