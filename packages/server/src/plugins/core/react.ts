import { REACTION_EMOJI, type ReactionEmoji } from '@boathouse/protocol'
import { S, str, type ToolDef } from '../../tools/types.js'

/** Bookkeeping tools for owner chats: no surface, never counted against the inline budget (core is an INLINE_PLUGIN). */
export const reactTools: ToolDef[] = [
  {
    name: 'react',
    description: 'React to one of the owner\'s messages with an emoji instead of (or beside) a text reply. React instead of replying when their message only acknowledges (thanks, ok, 👍). Alongside a reply, do it sparingly. Never react to every message. Defaults to the message you are answering; message_id is the id from its <msg> tag.',
    properties: { emoji: { type: 'string', enum: [...REACTION_EMOJI], description: 'The reaction' }, message_id: S('Optional: an earlier owner message id (default: the one this turn answers)') },
    required: ['emoji'],
    parentOnly: true,
    when: (_c, a) => a.kind === 'bot',
    summary: (i) => `React ${i.emoji}`,
    async run(i, c) {
      const emoji = str(i.emoji, 'emoji') as ReactionEmoji
      if (!REACTION_EMOJI.includes(emoji)) throw new Error(`"emoji" must be one of ${REACTION_EMOJI.join(' ')}`)
      const id = typeof i.message_id === 'string' && i.message_id ? i.message_id : c.turn.messageId
      const e = id ? c.ctx.tx.get(id) : undefined
      if (!e || e.body.kind !== 'user_message' || e.agentId !== c.t.agent.id) throw new Error('No such owner message in this chat')
      const cur = e.body.reactions ?? []
      if (!cur.some((r) => r.emoji === emoji && r.by === 'bot')) c.ctx.tx.update(e.entryId, { reactions: [...cur, { emoji, by: 'bot', at: Date.now() }] })
      return 'Reacted.'
    },
  },
  {
    name: 'reply_to',
    description: 'Make the rest of this turn\'s text a reply to an earlier message, not the one you are answering. Use it when the owner sent several things and you are answering an older one. message_id is the id from its <msg> tag.',
    properties: { message_id: S('Entry id of the message to reply to') },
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
