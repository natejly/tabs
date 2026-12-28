import { REACTION_EMOJI, type ReactionEmoji } from '@tabs/protocol'
import { S, str, type ToolDef } from '../../tools/types.js'
import type { Ctx } from '../../ctx.js'
import { voiceCallLive } from '../voice/thread.js'

// An owner message gets a reaction or words from the Bot, never both: `react` only notes the reaction, and it shows once the turn did end in silence (`quietEnd`).
// What to write then stands in the description: a model takes an order in a tool's result for somebody else's words.
const NOTED = 'Noted. The reaction shows once your turn ends with NO_REPLY.'
const WORDS = 'Not added: your words are the reply. If something is still open, do it. Else end your turn with NO_REPLY.'
const OWED = 'Not added: words are owed here. Answer in words.'
const ON_CALL = 'Not added: the owner is on a voice call and cannot hear a reaction. Answer in words.'

/** Only the owner's own words: another Bot's message or a script's step waits for an answer. */
const target = (i: Record<string, unknown>, ctx: Ctx, agentId: string, messageId?: string) => {
  const e = ctx.tx.get((typeof i.message_id === 'string' && i.message_id) || messageId || ''), b = e?.body
  return b?.kind === 'user_message' && e!.agentId === agentId && b.initiator === 'user' && !b.from && !b.scripted ? { id: e!.entryId, seq: e!.seq, body: b } : undefined
}

const has = (m: NonNullable<ReturnType<typeof target>>, emoji: unknown): boolean => !!m.body.reactions?.some((r) => r.emoji === emoji && r.by === 'bot')

/** Bookkeeping tools for owner chats: no surface, never counted against the inline budget (core is an INLINE_PLUGIN). */
export const reactTools: ToolDef[] = [
  {
    name: 'react',
    description: 'React to an owner message that needs nothing done or said (thanks, ok, 👍). The reaction is the whole reply: write no text with it, and after it write exactly NO_REPLY, which is never shown. Any other text replaces the reaction. If they asked for something, do it and answer in words, without a reaction.',
    properties: { emoji: { type: 'string', enum: [...REACTION_EMOJI], description: 'The reaction' }, message_id: S('An earlier owner message, by the id in its <msg> tag (default: the one this turn answers)') },
    required: ['emoji'],
    parentOnly: true,
    when: (_c, a) => a.kind === 'bot',
    summary: (i) => `React ${i.emoji}`,
    quietAfter: (out) => out.startsWith(NOTED) || out.startsWith(WORDS), // the loop may add a note behind it
    async run(i, { ctx, t, turn }) {
      if (!REACTION_EMOJI.includes(str(i.emoji, 'emoji') as ReactionEmoji)) throw new Error(`"emoji" must be one of ${REACTION_EMOJI.join(' ')}`)
      if (turn.source !== 'user' && turn.source !== 'task') throw new Error('This turn answers no owner message, so there is nothing to react to') // it may end in silence as it is; an owner's turn picked up again is a task
      if (voiceCallLive(t.agent.id)) return ON_CALL
      if (!turn.soFar) return OWED
      const m = target(i, ctx, t.agent.id, turn.messageId)
      if (!m) throw new Error('No such owner message in this chat')
      if (turn.soFar === 'words') return WORDS
      // A reaction elsewhere leaves a script's step without its answer (the owner's own 👍, which has no entry, waits for none), and one that is there already shows the owner nothing.
      if ((turn.messageId && ctx.tx.get(turn.messageId) && !target({}, ctx, t.agent.id, turn.messageId)) || has(m, i.emoji)) return OWED
      return NOTED
    },
    quietEnd(i, { ctx, t, turn }) {
      const m = target(i, ctx, t.agent.id, turn.messageId)
      if (!m) return
      if (!has(m, i.emoji)) ctx.tx.update(m.id, { reactions: [...(m.body.reactions ?? []), { emoji: i.emoji as ReactionEmoji, by: 'bot', at: Date.now() }] })
      // The quick "Got it" from before the Bot read the message is one reply too many now. A blank finished bubble renders nothing.
      for (const { entryId, body: b } of ctx.tx.after(t.agent.id, m.seq)) if (b.kind === 'assistant_text' && b.ack && b.text && b.replyTo === m.id) ctx.tx.update(entryId, { text: '' })
    },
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
